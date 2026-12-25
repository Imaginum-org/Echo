import { listSources } from "@mkt/db";
import { addTextAction, addUrlAction, deleteSourceAction } from "../actions";
import { ErrorBox } from "../error-box";
import { Flash } from "../flash";
import { BookIcon } from "../icons";
import { CardHead, EmptyState, PageHeader } from "../ui";
import { db, load } from "@/lib/server";

export const dynamic = "force-dynamic";
export const metadata = { title: "Brand brain" };

export default async function SourcesPage({ searchParams }: { searchParams: Promise<{ saved?: string; error?: string }> }) {
  const { saved, error } = await searchParams;
  const res = await load(() => listSources(db()));
  if (res.error !== null) return <ErrorBox message={res.error} />;
  return (
    <>
      <PageHeader title="Brand brain" description="Everything Echo may draw on. Posts and replies only state facts found here or in your brand description." />
      <Flash saved={saved} error={error} />
      <div className="grid2">
        <form action={addUrlAction} className="panel stack">
          <CardHead title="Read a website" code="IN-A">Echo reads the page and nearby pages on the same site.</CardHead>
          <label>
            Address
            <input id="url" name="url" type="url" required placeholder="https://example.com/blog" />
          </label>
          <label>
            Pages to read on that site (1–25)
            <input id="maxPages" name="maxPages" type="number" min={1} max={25} defaultValue={5} />
          </label>
          <div className="row">
            <button className="primary">Read and add</button>
          </div>
        </form>
        <form action={addTextAction} className="panel stack">
          <CardHead title="Add notes" code="IN-B">Paste FAQs, product details, past posts or anything else true about you.</CardHead>
          <label>
            Title
            <input id="title" name="title" placeholder="Product FAQ" />
          </label>
          <label>
            Text
            <textarea id="content" name="content" rows={5} required placeholder="Paste notes, FAQs, past posts, a product description…" />
          </label>
          <div className="row">
            <button className="primary">Add</button>
          </div>
        </form>
      </div>

      <h2>Saved material</h2>
      {res.data.length === 0 ? (
        <EmptyState icon={<BookIcon />} title="Nothing saved yet">
          Add your website or a few notes above. The more Echo knows, the more specific your posts get.
        </EmptyState>
      ) : (
        <div className="panel table-wrap">
          <table>
            <thead>
              <tr>
                <th>Title</th>
                <th>Type</th>
                <th>Chunks</th>
                <th>Added</th>
                <th />
              </tr>
            </thead>
            <tbody>
              {res.data.map((s) => (
                <tr key={s.id}>
                  <td>
                    {s.url ? (
                      <a href={s.url} target="_blank" rel="noreferrer">
                        {s.title}
                      </a>
                    ) : (
                      <strong>{s.title}</strong>
                    )}
                  </td>
                  <td className="muted">{s.kind === "url" ? "Web page" : "Notes"}</td>
                  <td className="num">{s.chunks}</td>
                  <td className="num">{new Date(s.created_at).toLocaleDateString()}</td>
                  <td style={{ textAlign: "right" }}>
                    <form action={deleteSourceAction}>
                      <input type="hidden" name="id" value={s.id} />
                      <button className="danger">Remove</button>
                    </form>
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
    </>
  );
}
