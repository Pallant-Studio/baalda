import { describe, expect, it } from "vitest";
import {
  channelFor,
  createDesktopUpdateRoutes,
  rewriteManifest,
  type UpdateStore,
} from "../src/http/routes/desktop-updates.js";

const manifest = {
  version: "1.0.1",
  notes: "Fixes",
  pub_date: "2026-12-18T10:00:00Z",
  platforms: { "darwin-aarch64": { url: "Pallant SOT.app.tar.gz", signature: "sig" } },
};

function memStore(files: Record<string, string>): UpdateStore {
  return {
    async get(key) {
      if (!(key in files)) return null;
      return { body: new Response(files[key]).body!, size: files[key].length };
    },
  };
}

function app(email: string | null, files: Record<string, string>) {
  return createDesktopUpdateRoutes({
    store: memStore(files),
    session: async () => (email ? { userId: "u1", email, activeOrganizationId: null } : null),
    canaryEmails: ["simon@example.com"],
    baseUrl: "https://sot.example.com/",
  });
}

describe("desktop update feed", () => {
  it("refuses anyone not signed in", async () => {
    const a = app(null, { "stable/latest.json": JSON.stringify(manifest) });
    expect((await a.request("/desktop-updates/latest.json")).status).toBe(401);
    expect((await a.request("/desktop-updates/files/stable/x.tar.gz")).status).toBe(401);
  });

  it("serves the stable manifest with links back to itself", async () => {
    const a = app("ben@example.com", { "stable/latest.json": JSON.stringify(manifest) });
    const res = await a.request("/desktop-updates/latest.json");
    expect(res.status).toBe(200);
    expect(res.headers.get("cache-control")).toContain("no-store");
    const body = (await res.json()) as typeof manifest;
    expect(body.version).toBe("1.0.1");
    expect(body.platforms["darwin-aarch64"].url).toBe(
      "https://sot.example.com/api/desktop-updates/files/stable/Pallant%20SOT.app.tar.gz",
    );
    expect(body.platforms["darwin-aarch64"].signature).toBe("sig");
  });

  it("gives canary accounts the canary channel", async () => {
    expect(channelFor("Simon@Example.com ", ["simon@example.com"])).toBe("canary");
    const a = app("simon@example.com", {
      "stable/latest.json": JSON.stringify(manifest),
      "canary/latest.json": JSON.stringify({ ...manifest, version: "1.0.2" }),
    });
    const body = (await (await a.request("/desktop-updates/latest.json")).json()) as typeof manifest;
    expect(body.version).toBe("1.0.2");
  });

  it("says 'no update' when a channel has no manifest yet", async () => {
    expect((await app("ben@example.com", {}).request("/desktop-updates/latest.json")).status).toBe(204);
  });

  it("refuses a manifest that points anywhere else", () => {
    const bad = { ...manifest, platforms: { "darwin-aarch64": { url: "https://evil.example/x", signature: "s" } } };
    expect(rewriteManifest(bad, "https://sot.example.com", "stable")).toBeNull();
  });

  it("serves archives only from the person's own channel, by plain file name", async () => {
    const a = app("ben@example.com", { "stable/a.tar.gz": "bytes", "canary/a.tar.gz": "beta" });
    const ok = await a.request("/desktop-updates/files/stable/a.tar.gz");
    expect(ok.status).toBe(200);
    expect(await ok.text()).toBe("bytes");
    expect((await a.request("/desktop-updates/files/canary/a.tar.gz")).status).toBe(404);
    expect((await a.request("/desktop-updates/files/stable/..%2Fcanary%2Fa.tar.gz")).status).toBe(404);
    expect((await a.request("/desktop-updates/files/stable/missing.tar.gz")).status).toBe(404);
  });

  it("is off when no store is configured", async () => {
    const a = createDesktopUpdateRoutes({ store: null, session: async () => null });
    expect((await a.request("/desktop-updates/latest.json")).status).toBe(404);
  });
});
