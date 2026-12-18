// A private update feed for a self-built desktop app.
//
//   GET /api/desktop-updates/latest.json      Tauri updater manifest (signed-in only)
//   GET /api/desktop-updates/files/:ch/:file  the update archive it names (signed-in only)
//
// For an organisation that builds its own copy of the desktop app and signs it
// with its own updater key: the app's updater asks here, with the person's own
// session token, instead of a public GitHub release. The feed only has to be
// AVAILABLE, not trusted: every archive is checked by the app against the
// public key built into it, so whoever can change these files still cannot
// make the app install anything.
//
// Off unless configured. Where the files live is server configuration, never
// code: DESKTOP_UPDATES_BUCKET (a Google Cloud Storage bucket, read with the
// machine's own service account) or DESKTOP_UPDATES_DIR (a local folder).
// Each channel is a folder holding `latest.json` and the archives it names:
//
//   stable/latest.json   stable/<archive>.tar.gz
//   canary/latest.json   canary/<archive>.tar.gz
//
// `latest.json` is the standard Tauri manifest, with each platform's `url`
// given as a bare file name; this route turns it into a link back here.
// DESKTOP_UPDATES_CANARY_EMAILS lists the accounts served the canary channel.

import { Hono, type Context } from "hono";
import { promises as fs } from "node:fs";
import path from "node:path";
import { config } from "../../config.js";
import { getSession, type SessionInfo } from "../session.js";

export const DESKTOP_UPDATE_CHANNELS = ["stable", "canary"] as const;
export type DesktopUpdateChannel = (typeof DESKTOP_UPDATE_CHANNELS)[number];

/** One stored object: its bytes as a stream, and its length when known. */
export interface UpdateObject {
  body: ReadableStream<Uint8Array>;
  size: number | null;
}

/** Where the feed's files are read from. `null` = no such object. */
export interface UpdateStore {
  get(key: string): Promise<UpdateObject | null>;
}

const SAFE_FILE = /^[A-Za-z0-9][A-Za-z0-9._ -]{0,200}$/;

export function channelFor(email: string, canaryEmails: readonly string[]): DesktopUpdateChannel {
  return canaryEmails.includes(email.trim().toLowerCase()) ? "canary" : "stable";
}

/**
 * Rewrite each platform's bare file name into a link to this server. A `url`
 * that is not a plain file name (a full address, a path) is refused, so a
 * manifest can never send the app somewhere else to download from.
 */
export function rewriteManifest(
  manifest: unknown,
  baseUrl: string,
  channel: DesktopUpdateChannel,
): Record<string, unknown> | null {
  if (!manifest || typeof manifest !== "object") return null;
  const m = manifest as { platforms?: Record<string, { url?: unknown; signature?: unknown }> };
  if (!m.platforms || typeof m.platforms !== "object") return null;
  const platforms: Record<string, { url: string; signature: unknown }> = {};
  for (const [key, p] of Object.entries(m.platforms)) {
    if (!p || typeof p.url !== "string" || !SAFE_FILE.test(p.url)) return null;
    platforms[key] = {
      ...p,
      url: `${baseUrl.replace(/\/$/, "")}/api/desktop-updates/files/${channel}/${encodeURIComponent(p.url)}`,
      signature: p.signature,
    };
  }
  return { ...(manifest as Record<string, unknown>), platforms };
}

export function dirStore(root: string): UpdateStore {
  return {
    async get(key) {
      const file = path.resolve(root, key);
      if (!file.startsWith(path.resolve(root) + path.sep)) return null;
      try {
        const stat = await fs.stat(file);
        if (!stat.isFile()) return null;
        const handle = await fs.open(file, "r");
        return { body: handle.readableWebStream() as ReadableStream<Uint8Array>, size: stat.size };
      } catch {
        return null;
      }
    },
  };
}

/**
 * Google Cloud Storage, read with the VM's own service account through the
 * metadata server, so no key is stored anywhere. Needs read access to the
 * bucket (Storage Object Viewer) and nothing more.
 */
export function gcsStore(bucket: string, fetchImpl: typeof fetch = fetch): UpdateStore {
  let token: { value: string; until: number } | null = null;
  const accessToken = async (): Promise<string> => {
    if (token && token.until > Date.now() + 60_000) return token.value;
    const res = await fetchImpl(
      "http://metadata.google.internal/computeMetadata/v1/instance/service-accounts/default/token",
      { headers: { "Metadata-Flavor": "Google" } },
    );
    if (!res.ok) throw new Error(`metadata token: ${res.status}`);
    const body = (await res.json()) as { access_token: string; expires_in: number };
    token = { value: body.access_token, until: Date.now() + body.expires_in * 1000 };
    return token.value;
  };
  return {
    async get(key) {
      const url = `https://storage.googleapis.com/storage/v1/b/${encodeURIComponent(bucket)}/o/${encodeURIComponent(key)}?alt=media`;
      const res = await fetchImpl(url, { headers: { Authorization: `Bearer ${await accessToken()}` } });
      if (res.status === 404) return null;
      if (!res.ok || !res.body) throw new Error(`update store: ${res.status}`);
      const len = Number(res.headers.get("content-length"));
      return { body: res.body, size: Number.isFinite(len) && len > 0 ? len : null };
    },
  };
}

export function configuredUpdateStore(): UpdateStore | null {
  if (config.desktopUpdatesBucket) return gcsStore(config.desktopUpdatesBucket);
  if (config.desktopUpdatesDir) return dirStore(config.desktopUpdatesDir);
  return null;
}

export function createDesktopUpdateRoutes(
  deps: {
    store?: UpdateStore | null;
    session?: (c: Context) => Promise<SessionInfo | null>;
    canaryEmails?: readonly string[];
    baseUrl?: string;
  } = {},
): Hono {
  const store = deps.store === undefined ? configuredUpdateStore() : deps.store;
  const session = deps.session ?? getSession;
  const canary = (deps.canaryEmails ?? config.desktopUpdatesCanaryEmails).map((e) => e.toLowerCase());
  const baseUrl = deps.baseUrl ?? config.betterAuthUrl;
  const routes = new Hono();
  const noStore = { "Cache-Control": "private, no-store" };

  routes.get("/desktop-updates/latest.json", async (c) => {
    if (!store) return c.json({ error: "not_found" }, 404);
    const s = await session(c);
    if (!s) return c.json({ error: "unauthorized" }, 401);
    const channel = channelFor(s.email, canary);
    const obj = await store.get(`${channel}/latest.json`);
    if (!obj) return c.body(null, 204, noStore);
    const text = await new Response(obj.body).text();
    let parsed: unknown;
    try {
      parsed = JSON.parse(text);
    } catch {
      console.error(`[desktop-updates] ${channel}/latest.json is not JSON`);
      return c.json({ error: "bad_manifest" }, 502);
    }
    const out = rewriteManifest(parsed, baseUrl, channel);
    if (!out) {
      console.error(`[desktop-updates] ${channel}/latest.json refused: a platform url is not a plain file name`);
      return c.json({ error: "bad_manifest" }, 502);
    }
    return c.json(out, 200, noStore);
  });

  routes.get("/desktop-updates/files/:channel/:file", async (c) => {
    if (!store) return c.json({ error: "not_found" }, 404);
    const s = await session(c);
    if (!s) return c.json({ error: "unauthorized" }, 401);
    const channel = c.req.param("channel");
    const file = c.req.param("file");
    // Only the channel this person is served, and only a plain file name.
    if (channel !== channelFor(s.email, canary) || !SAFE_FILE.test(file) || file === "latest.json") {
      return c.json({ error: "not_found" }, 404);
    }
    const obj = await store.get(`${channel}/${file}`);
    if (!obj) return c.json({ error: "not_found" }, 404);
    const headers: Record<string, string> = { ...noStore, "Content-Type": "application/octet-stream" };
    if (obj.size != null) headers["Content-Length"] = String(obj.size);
    return new Response(obj.body, { status: 200, headers });
  });

  return routes;
}
