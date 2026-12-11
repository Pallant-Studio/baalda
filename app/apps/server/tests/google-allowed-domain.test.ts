import { describe, expect, it } from "vitest";
import { google } from "better-auth/social-providers";
import { buildSocialProviders } from "../src/auth/auth.js";

// No database: this only checks how the provider is configured and that Better
// Auth's own `hd` check refuses the wrong domain.
const base = {
  googleClientId: "id",
  googleClientSecret: "secret",
  microsoftClientId: undefined,
  microsoftClientSecret: undefined,
  microsoftTenantId: "common",
};

/** An unsigned JWT: `getUserInfo` only decodes the ID token it was handed by Google's token endpoint. */
function idToken(claims: Record<string, unknown>): string {
  const b64 = (v: unknown) => Buffer.from(JSON.stringify(v)).toString("base64url");
  return `${b64({ alg: "none" })}.${b64({ sub: "1", email_verified: true, ...claims })}.`;
}

describe("GOOGLE_ALLOWED_DOMAIN", () => {
  it("is not set on the provider by default", () => {
    expect(buildSocialProviders(base).google).toEqual({ clientId: "id", clientSecret: "secret" });
  });

  it("sets the hosted domain on the provider", () => {
    expect(buildSocialProviders({ ...base, googleAllowedDomain: "example.com" }).google?.hd).toBe("example.com");
  });

  it("refuses other domains and personal accounts, and accepts the allowed one", async () => {
    const provider = google(buildSocialProviders({ ...base, googleAllowedDomain: "example.com" }).google!);
    const ok = await provider.getUserInfo({ idToken: idToken({ email: "a@example.com", hd: "example.com" }) });
    expect(ok?.user.email).toBe("a@example.com");
    expect(await provider.getUserInfo({ idToken: idToken({ email: "a@other.com", hd: "other.com" }) })).toBeNull();
    expect(await provider.getUserInfo({ idToken: idToken({ email: "a@gmail.com" }) })).toBeNull();
  });
});
