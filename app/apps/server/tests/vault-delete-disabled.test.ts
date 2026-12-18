import { describe, expect, it } from "vitest";

// No database: every route below is refused before any handler runs.
process.env.VAULT_DELETE_DISABLED = "true";
const { createApp } = await import("../src/http/app.js");
const { VAULT_DELETE_ROUTES } = await import("../src/http/vault-lock.js");
const { testAppDeps } = await import("./helpers/app.js");
const app = createApp(testAppDeps());

describe("VAULT_DELETE_DISABLED", () => {
  for (const { method, path } of VAULT_DELETE_ROUTES) {
    it(`refuses ${method} ${path}`, async () => {
      const res = await app.request(path.replace(":orgId", "org-1"), {
        method,
        headers: { "content-type": "application/json" },
        ...(method === "GET" ? {} : { body: JSON.stringify({ confirm: "x", email: "a@example.com" }) }),
      });
      expect(res.status).toBe(403);
      expect(((await res.json()) as { code: string }).code).toBe("vault_delete_disabled");
    });
  }

  it("leaves removing a member alone", async () => {
    const res = await app.request("/api/orgs/org-1/members/user-2", { method: "DELETE" });
    expect(res.status).not.toBe(403);
  });

  it("stops offering account deletion", async () => {
    const res = await app.request("/health");
    const body = (await res.json()) as { features?: string[] };
    expect(body.features ?? []).not.toContain("delete-account");
  });
});
