import { randomBytes } from "node:crypto";
import { NextResponse } from "next/server";
import { linkedinAuthUrl } from "@mkt/connectors";
import { linkedinRedirectUri } from "@/lib/linkedin";

export async function GET() {
  const clientId = process.env.LINKEDIN_CLIENT_ID;
  if (!clientId) return new Response("LINKEDIN_CLIENT_ID is not set. Add it in Settings.", { status: 400 });
  const state = randomBytes(16).toString("hex");
  const res = NextResponse.redirect(linkedinAuthUrl(clientId, linkedinRedirectUri(), state));
  res.cookies.set("li_state", state, { httpOnly: true, sameSite: "lax", maxAge: 600, path: "/" });
  return res;
}
