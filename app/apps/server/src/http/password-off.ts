import type { Hono } from "hono";
import { config } from "../config.js";

/** What DISABLE_PASSWORD_AUTH closes: every route that takes, sets or resets a password. */
export const PASSWORD_ROUTES = [
  "/api/auth/sign-in/email",
  "/api/auth/sign-up/email",
  "/api/auth/request-password-reset",
  "/api/auth/reset-password",
  "/api/auth/reset-password/:token",
  "/api/auth/change-password",
  "/api/auth/verify-password",
  "/api/password-reset/request",
  "/api/me/password",
];

/**
 * DISABLE_PASSWORD_AUTH: refuse the password routes. Call before Better Auth
 * and the `/api` routes are mounted, so nothing behind them is reached.
 */
export function refusePasswordRoutes(app: Hono): void {
  if (!config.disablePasswordAuth) return;
  for (const path of PASSWORD_ROUTES) {
    app.all(path, (c) => c.json({ error: "Password sign-in is off on this server", code: "password_auth_disabled" }, 403));
  }
}
