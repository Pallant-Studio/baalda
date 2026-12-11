import { describe, expect, it } from "vitest";

// No database: every route below is refused before any handler runs.
process.env.DISABLE_PASSWORD_AUTH = "true";
const { createApp } = await import("../src/http/app.js");
const { PASSWORD_ROUTES } = await import("../src/http/password-off.js");
const { testAppDeps } = await import("./helpers/app.js");
const app = createApp(testAppDeps());

describe("DISABLE_PASSWORD_AUTH", () => {
  for (const route of PASSWORD_ROUTES) {
    const path = route.replace(":token", "abc");
    it(`refuses ${route}`, async () => {
      for (const method of ["POST", "GET"]) {
        const res = await app.request(path, {
          method,
          headers: { "content-type": "application/json" },
          ...(method === "POST" ? { body: JSON.stringify({ email: "a@example.com", password: "pw", newPassword: "pw" }) } : {}),
        });
        expect(res.status).toBe(403);
        expect(((await res.json()) as { code: string }).code).toBe("password_auth_disabled");
      }
    });
  }

  it("tells the desktop that passwords are off", async () => {
    const res = await app.request("/api/auth-methods");
    const body = (await res.json()) as { emailPassword: boolean; passwordSignUp: boolean };
    expect(body.emailPassword).toBe(false);
    expect(body.passwordSignUp).toBe(false);
  });
});
