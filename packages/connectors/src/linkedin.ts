import { failIfNotOk, PublishError, type Publisher } from "./types";

const AUTH_URL = "https://www.linkedin.com/oauth/v2/authorization";
const TOKEN_URL = "https://www.linkedin.com/oauth/v2/accessToken";
/** Needs the "Sign In with LinkedIn using OpenID Connect" and "Share on LinkedIn" products on the app. */
export const LINKEDIN_SCOPES = ["openid", "profile", "w_member_social"];

export interface LinkedInToken {
  accessToken: string;
  expiresAt: string;
}

export function linkedinAuthUrl(clientId: string, redirectUri: string, state: string): string {
  const u = new URL(AUTH_URL);
  u.search = new URLSearchParams({
    response_type: "code",
    client_id: clientId,
    redirect_uri: redirectUri,
    state,
    scope: LINKEDIN_SCOPES.join(" "),
  }).toString();
  return u.toString();
}

export async function linkedinExchangeCode(
  code: string,
  cfg: { clientId: string; clientSecret: string; redirectUri: string },
): Promise<LinkedInToken> {
  const res = await fetch(TOKEN_URL, {
    method: "POST",
    headers: { "content-type": "application/x-www-form-urlencoded" },
    body: new URLSearchParams({
      grant_type: "authorization_code",
      code,
      redirect_uri: cfg.redirectUri,
      client_id: cfg.clientId,
      client_secret: cfg.clientSecret,
    }),
  });
  await failIfNotOk("linkedin", res);
  const data = (await res.json()) as { access_token: string; expires_in: number };
  return { accessToken: data.access_token, expiresAt: new Date(Date.now() + data.expires_in * 1000).toISOString() };
}

/** Posts on your own LinkedIn profile through the Share on LinkedIn API (w_member_social). */
export function linkedinProfile(getToken: () => Promise<LinkedInToken | undefined>): Publisher {
  return {
    platform: "linkedin",
    maxChars: 3000,
    configured: async () => {
      const t = await getToken();
      return Boolean(t && new Date(t.expiresAt) > new Date());
    },
    async publish(text) {
      const token = await getToken();
      if (!token) throw new Error("LinkedIn isn't connected. Open Connections in the dashboard.");
      if (new Date(token.expiresAt) <= new Date()) {
        throw new PublishError("linkedin", 401, "Access token expired; reconnect LinkedIn in the dashboard");
      }
      const auth = { authorization: `Bearer ${token.accessToken}` };
      const me = await fetch("https://api.linkedin.com/v2/userinfo", { headers: auth });
      await failIfNotOk("linkedin", me);
      const { sub } = (await me.json()) as { sub: string };
      const res = await fetch("https://api.linkedin.com/v2/ugcPosts", {
        method: "POST",
        headers: { ...auth, "content-type": "application/json", "x-restli-protocol-version": "2.0.0" },
        body: JSON.stringify({
          author: `urn:li:person:${sub}`,
          lifecycleState: "PUBLISHED",
          specificContent: {
            "com.linkedin.ugc.ShareContent": { shareCommentary: { text }, shareMediaCategory: "NONE" },
          },
          visibility: { "com.linkedin.ugc.MemberNetworkVisibility": "PUBLIC" },
        }),
      });
      await failIfNotOk("linkedin", res);
      const id = res.headers.get("x-restli-id") ?? ((await res.json()) as { id?: string }).id;
      return { externalId: id ?? undefined, url: id ? `https://www.linkedin.com/feed/update/${id}/` : undefined };
    },
  };
}
