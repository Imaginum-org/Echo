import { getSettings } from "@mkt/db";
import { saveSettingsAction } from "../actions";
import { ErrorBox } from "../error-box";
import { Flash } from "../flash";
import { formatSchedule } from "@/lib/schedule";
import { db, load } from "@/lib/server";

export const dynamic = "force-dynamic";

export default async function BrandPage({ searchParams }: { searchParams: Promise<{ saved?: string; error?: string }> }) {
  const { saved, error } = await searchParams;
  const res = await load(() => getSettings(db()));
  if (res.error !== null) return <ErrorBox message={res.error} />;
  const s = res.data;
  return (
    <>
      <h1>Brand and schedule</h1>
      <p className="lead">The writer follows this description, and the planner fills these slots.</p>
      <Flash saved={saved} error={error} />
      <form action={saveSettingsAction} className="stack" style={{ marginTop: 16 }}>
        <div className="panel stack">
          <h2 style={{ marginTop: 0 }}>Brand</h2>
          <div className="grid2">
            <label>
              Name
              <input id="name" name="name" defaultValue={s.brand.name} />
            </label>
            <label>
              Audience
              <input id="audience" name="audience" defaultValue={s.brand.audience} placeholder="Who you're talking to" />
            </label>
          </div>
          <label>
            About
            <textarea id="about" name="about" defaultValue={s.brand.about} placeholder="What you do, in a few sentences" />
          </label>
          <label>
            Offers
            <textarea id="offers" name="offers" defaultValue={s.brand.offers} placeholder="Products, services, links people can act on" />
          </label>
          <label>
            Voice
            <input id="voice" name="voice" defaultValue={s.brand.voice} />
          </label>
          <div className="grid2">
            <label>
              Banned words (comma-separated)
              <input id="bannedWords" name="bannedWords" defaultValue={s.brand.bannedWords.join(", ")} />
            </label>
            <label>
              Most hashtags per post
              <input id="maxHashtags" name="maxHashtags" type="number" min={0} max={10} defaultValue={s.brand.maxHashtags} />
            </label>
          </div>
          <label style={{ maxWidth: 320 }}>
            Image card colour (Instagram)
            <input id="color" name="color" type="color" defaultValue={s.brand.color} style={{ height: 40, padding: 4 }} />
          </label>
        </div>

        <div className="panel stack">
          <h2 style={{ marginTop: 0 }}>Themes</h2>
          <label>
            One per line: name | weight 1–10 | notes
            <textarea
              id="themes"
              name="themes"
              rows={5}
              defaultValue={s.themes.map((t) => `${t.name} | ${t.weight} | ${t.notes}`).join("\n")}
              placeholder={"Tips from our guides | 3 | one practical tip per post\nBehind the scenes | 1 | what we're building this week"}
            />
          </label>
        </div>

        <div className="panel stack">
          <h2 style={{ marginTop: 0 }}>Schedule and autopilot</h2>
          <label>
            Posting slots, one per line: platform: days time (days can be daily, weekdays or mon,wed,fri)
            <textarea
              id="schedule"
              name="schedule"
              rows={5}
              defaultValue={formatSchedule(s.schedule)}
              placeholder={"bluesky: weekdays 09:00\nmastodon: mon,wed,fri 09:00\nlinkedin: tue,thu 12:30\ntelegram: daily 18:00\ndiscord: fri 17:00\nthreads: weekdays 13:00\nfacebook: mon,thu 11:00\ninstagram: wed,sat 19:00"}
            />
          </label>
          <div className="grid2">
            <label>
              Time zone
              <input id="timezone" name="timezone" defaultValue={s.timezone} placeholder="Asia/Kolkata" />
            </label>
            <label>
              Plan this many days ahead (your longest review window)
              <input id="horizonDays" name="horizonDays" type="number" min={1} max={14} defaultValue={s.horizonDays} />
            </label>
          </div>
          <label>
            Autopilot
            <select id="autopilot" name="autopilot" defaultValue={s.autopilot}>
              <option value="manual">Manual approval: publish only what I approve</option>
              <option value="review_window">Review window: publish unless I reject (recommended)</option>
              <option value="full_auto">Full auto: publish whatever passes the brand check</option>
            </select>
          </label>
        </div>

        <div className="panel stack">
          <h2 style={{ marginTop: 0 }}>Replies</h2>
          <p className="muted" style={{ margin: 0 }}>
            Mentions, DMs and questions to your community bots get a suggested reply from your brand brain. Replies
            follow the autopilot level above: manual waits for you, the review window sends after the minutes below
            unless you choose Don&apos;t reply, and full auto sends whatever passes the checks. A reply the checks flag
            is never sent without you.
          </p>
          <label className="row" style={{ display: "flex", color: "var(--ink)", fontSize: 15 }}>
            <input id="engageEnabled" name="engageEnabled" type="checkbox" defaultChecked={s.engage.enabled} style={{ width: "auto" }} />
            Suggest replies (when off, messages still reach the inbox)
          </label>
          <div className="grid2">
            <label>
              Review window for replies, in minutes
              <input id="replyWindowMinutes" name="replyWindowMinutes" type="number" min={0} max={1440} defaultValue={s.engage.replyWindowMinutes} />
            </label>
            <label>
              Most messages answered per person per hour
              <input id="maxPerAuthorPerHour" name="maxPerAuthorPerHour" type="number" min={1} max={50} defaultValue={s.engage.maxPerAuthorPerHour} />
            </label>
          </div>
        </div>
        <div>
          <button className="primary">Save</button>
        </div>
      </form>
    </>
  );
}
