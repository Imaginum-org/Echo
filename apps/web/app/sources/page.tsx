import { listSources } from "@mkt/db";
import { addTextAction, addUrlAction, deleteSourceAction } from "../actions";
import { ErrorBox } from "../error-box";
import { Flash } from "../flash";
import { db, load } from "@/lib/server";

export const dynamic = "force-dynamic";

export default async function SourcesPage({ searchParams }: { searchParams: Promise<{ saved?: string; error?: string }> }) {
  const { saved, error } = await searchParams;
  const res = await load(() => listSources(db()));
  if (res.error !== null) return <ErrorBox message={res.error} />;
  return (
    <>
      <h1>Brand brain</h1>
      <p className="lead">Everything the writer may draw on. Posts only state facts found here or in your brand description.</p>
      <Flash saved={saved} error={error} />
      <div className="grid2" style={{ marginTop: 16 }}>
        <form action={addUrlAction} className="panel stack">
          <h2 style={{ marginTop: 0 }}>Read a web page</h2>
          <label>
            Address
            <input id="url" name="url" type="url" required placeholder="https://example.com/blog" />
          </label>
          <label>
            Pages to read on that site (1–25)
            <input id="maxPages" name="maxPages" type="number" min={1} max={25} defaultValue={5} />
          </label>
          <div>
            <button className="primary">Read and add</button>
          </div>
          <span className="muted">Needs Ollama running with nomic-embed-text.</span>
        </form>
        <form action={addTextAction} className="panel stack">
          <h2 style={{ marginTop: 0 }}>Add notes</h2>
          <label>
            Title
            <input id="title" name="title" placeholder="Product FAQ" />
          </label>
          <label>
            Text
            <textarea id="content" name="content" rows={6} required placeholder="Paste notes, FAQs, past posts, a product description…" />
          </label>
          <div>
            <button className="primary">Add</button>
          </div>
        </form>
      </div>
      <h2>Saved material</h2>
      {res.data.length === 0 ? (
        <p className="muted">Nothing yet.</p>
      ) : (
        <div className="panel" style={{ overflowX: "auto" }}>
          <table>
            <thead>
              <tr>
                <th>Title</th>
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
                      s.title
                    )}
                  </td>
                  <td>{s.chunks}</td>
                  <td>{new Date(s.created_at).toLocaleDateString()}</td>
                  <td>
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
