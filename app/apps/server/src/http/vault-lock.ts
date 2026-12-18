import type { Hono } from "hono";
import { config } from "../config.js";

/**
 * What VAULT_DELETE_DISABLED closes: every route that destroys a vault on the
 * server, takes someone out of one by their own hand, or deletes an account
 * (which deletes the vaults it owns alone). Removing a member stays with admins.
 */
export const VAULT_DELETE_ROUTES: ReadonlyArray<{ method: "DELETE" | "POST" | "GET"; path: string }> = [
  { method: "DELETE", path: "/api/orgs/:orgId" },
  { method: "GET", path: "/api/orgs/:orgId/unsync-preview" },
  { method: "POST", path: "/api/orgs/:orgId/unsync" },
  { method: "POST", path: "/api/orgs/:orgId/leave" },
  { method: "GET", path: "/api/me/delete-account" },
  { method: "POST", path: "/api/me/delete-account" },
  // Better Auth's own versions, in case they are ever switched on.
  { method: "POST", path: "/api/auth/organization/delete" },
  { method: "POST", path: "/api/auth/organization/leave" },
  { method: "POST", path: "/api/auth/delete-user" },
];

/**
 * VAULT_DELETE_DISABLED: refuse the routes above. Call before Better Auth and
 * the `/api` routes are mounted, so nothing behind them is reached.
 */
export function refuseVaultDeleteRoutes(app: Hono): void {
  if (!config.vaultDeleteDisabled) return;
  for (const { method, path } of VAULT_DELETE_ROUTES) {
    app.on(method, path, (c) =>
      c.json({ error: "Vaults can't be deleted or left on this server", code: "vault_delete_disabled" }, 403),
    );
  }
}
