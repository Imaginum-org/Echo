import { getSettings } from "@mkt/db";
import { saveSettingsAction } from "../actions";
import { ErrorBox } from "../error-box";
import { Flash } from "../flash";
import { CardHead, PageHeader } from "../ui";
import { formatSchedule } from "@/lib/schedule";
import { db, load } from "@/lib/server";

export const dynamic = "force-dynamic";
export const metadata = { title: "Brand and schedule" };

export default async function BrandPage({ searchParams }: { searchParams: Promise<{ saved?: string; error?: string }> }) {
  const { saved, error } = await searchParams;
  const res = await load(() => getSettings(db()));
  if (res.error !== null) return <ErrorBox message={res.error} />;
  const s = res.data;
  return (
    <>
      <PageHeader title="Brand and schedule" description="Echo writes in the voice you describe here, and fills the posting times you set." />
      <Flash saved={saved} error={error} />
      <form action={saveSettingsAction} className="stack-lg">
        <section className="panel">
          <CardHead title="Brand" code="01">What Echo knows about you before it reads your brand brain.</CardHead>
          <div className="stack">
            <div className="grid2">
              <label>
                Name
                <input id="name" name="name" defaultValue={s.brand.name} placeholder="Your brand or business name" />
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
              <textarea id="offers" name="offers" defaultValue={s.brand.offers} placeholder="Products, services and links people can act on" />
            </label>
            <label>
              Voice
              <input id="voice" name="voice" defaultValue={s.brand.voice} />
            </label>
            <div className="grid2">
              <label>
                Banned words <span className="hint">Comma-separated. Posts with these words are rewritten.</span>
                <input id="bannedWords" name="bannedWords" defaultValue={s.brand.bannedWords.join(", ")} placeholder="cheap, guaranteed" />
              </label>
              <label>
                Most hashtags per post
                <input id="maxHashtags" name="maxHashtags" type="number" min={0} max={10} defaultValue={s.brand.maxHashtags} />
              </label>
            </div>
            <label style={{ maxWidth: 300 }}>
              Brand colour <span className="hint">Background of Instagram image cards and YouTube Shorts.</span>
              <input id="color" name="color" type="color" defaultValue={s.brand.color} />
            </label>
          </div>
        </section>

        <section className="panel">
          <CardHead title="Themes" code="02">Topics Echo rotates through. A higher weight comes up more often.</CardHead>
          <label>
            One per line: name | weight 1–10 | notes
            <textarea
              id="themes"
              name="themes"
              className="mono"
              rows={5}
              defaultValue={s.themes.map((t) => `${t.name} | ${t.weight} | ${t.notes}`).join("\n")}
              placeholder={"Tips from our guides | 3 | one practical tip per post\nBehind the scenes | 1 | what we're building this week"}
            />
          </label>
        </section>

        <section className="panel">
          <CardHead title="Schedule and autopilot" code="03">When posts go out, and how much Echo does without asking you.</CardHead>
          <div className="stack">
            <label>
              Posting times <span className="hint">One per line: platform: days time. Days can be daily, weekdays or mon,wed,fri.</span>
              <textarea
                id="schedule"
                name="schedule"
                className="mono"
                rows={6}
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
                Plan this many days ahead <span className="hint">At least your longest review window.</span>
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
        </section>

        <section className="panel">
          <CardHead title="Replies" code="04">
            Mentions, DMs and questions to your bots get a suggested reply from your brand brain. Replies follow the autopilot level above. A reply the checks flag is never sent without you.
          </CardHead>
          <div className="stack">
            <label className="check">
              <input id="engageEnabled" name="engageEnabled" type="checkbox" defaultChecked={s.engage.enabled} />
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
        </section>

        <div className="form-actions">
          <button className="primary">Save changes</button>
          <span className="muted">The planner picks up new times within 15 minutes.</span>
        </div>
      </form>
    </>
  );
}
