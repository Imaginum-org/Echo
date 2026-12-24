import { NextResponse, type NextRequest } from "next/server";
import { linkedinExchangeCode } from "@mkt/connectors";
import { setSecret } from "@mkt/db";
import { linkedinRedirectUri } from "@/lib/linkedin";
import { db } from "@/lib/server";

export async function GET(req: NextRequest) {
  const back = (params: Record<string, string>) => {
    const res = NextResponse.redirect(new URL(`/connections?${new URLSearchParams(params)}`, req.url));
    res.cookies.delete("li_state");
    return res;
  };
  const q = req.nextUrl.searchParams;
  if (q.get("error")) return back({ error: `LinkedIn said: ${q.get("error_description") ?? q.get("error")}` });
  const code = q.get("code");
  const state = q.get("state");
  if (!code || !state || state !== req.cookies.get("li_state")?.value) {
    return back({ error: "LinkedIn sign-in expired or didn't match. Try Connect LinkedIn again." });
  }
  try {
    const token = await linkedinExchangeCode(code, {
      clientId: process.env.LINKEDIN_CLIENT_ID ?? "",
      clientSecret: process.env.LINKEDIN_CLIENT_SECRET ?? "",
      redirectUri: linkedinRedirectUri(),
    });
    await setSecret(db(), "linkedin", token);
    return back({ saved: `LinkedIn connected until ${new Date(token.expiresAt).toLocaleDateString()}.` });
  } catch (err) {
    return back({ error: err instanceof Error ? err.message : String(err) });
  }
}
