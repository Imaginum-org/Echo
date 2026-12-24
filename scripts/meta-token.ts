/**
 * Turns a short-lived Facebook user token into Page tokens that don't expire, and prints the lines
 * to put in .env (FACEBOOK_PAGE_ID, FACEBOOK_PAGE_TOKEN, INSTAGRAM_USER_ID).
 *
 *   corepack pnpm meta:token <short-lived user token from the Graph API Explorer>
 *
 * Needs META_APP_ID and META_APP_SECRET in .env. Nothing is saved; the output stays in your terminal.
 */
const version = process.env.META_GRAPH_VERSION || "v27.0";
const appId = process.env.META_APP_ID;
const appSecret = process.env.META_APP_SECRET;
const shortToken = process.argv[2];

if (!appId || !appSecret || !shortToken) {
  console.error(`Usage: corepack pnpm meta:token <user token>

1. Set META_APP_ID and META_APP_SECRET in .env (App dashboard → App settings → Basic).
2. Open the Graph API Explorer (developers.facebook.com/tools/explorer), pick your app, and add the
   permissions pages_show_list, pages_manage_posts, pages_read_engagement, and for Instagram also
   instagram_basic, instagram_content_publish and business_management. Generate the token.
3. Run this command with that token.`);
  process.exit(1);
}

async function get<T>(path: string, query: Record<string, string>): Promise<T> {
  const u = new URL(`https://graph.facebook.com/${version}/${path}`);
  for (const [k, v] of Object.entries(query)) u.searchParams.set(k, v);
  const res = await fetch(u);
  const body = (await res.json()) as T & { error?: { message: string } };
  if (!res.ok || body.error) throw new Error(body.error?.message ?? `HTTP ${res.status}`);
  return body;
}

const long = await get<{ access_token: string }>("oauth/access_token", {
  grant_type: "fb_exchange_token",
  client_id: appId,
  client_secret: appSecret,
  fb_exchange_token: shortToken,
});

const pages = await get<{
  data: { id: string; name: string; access_token: string; instagram_business_account?: { id: string; username?: string } }[];
}>("me/accounts", {
  fields: "id,name,access_token,instagram_business_account{id,username}",
  access_token: long.access_token,
});

if (!pages.data.length) {
  console.error("No Pages found. Check that the token has pages_show_list and that you manage a Facebook Page.");
  process.exit(1);
}

for (const page of pages.data) {
  const debug = await get<{ data: { expires_at?: number } }>("debug_token", {
    input_token: page.access_token,
    access_token: `${appId}|${appSecret}`,
  }).catch(() => ({ data: {} as { expires_at?: number } }));
  const expires = debug.data.expires_at ? new Date(debug.data.expires_at * 1000).toDateString() : "never";
  console.log(`\n# ${page.name} (token expires: ${expires})`);
  console.log(`FACEBOOK_PAGE_ID=${page.id}`);
  console.log(`FACEBOOK_PAGE_TOKEN=${page.access_token}`);
  if (page.instagram_business_account) {
    const ig = page.instagram_business_account;
    console.log(`INSTAGRAM_USER_ID=${ig.id}${ig.username ? `   # @${ig.username}` : ""}`);
  } else {
    console.log("# No Instagram professional account is linked to this Page.");
  }
}
console.log("\nCopy the lines for your Page into .env, then restart the worker. Keep these tokens private.");

export {};
