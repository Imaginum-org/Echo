import { Flash } from "../flash";
import { CardHead, Led, PageHeader } from "../ui";
import { generateSecretAction, saveAiAction, saveSectionAction } from "./actions";
import { loadSchema, ollamaStatus, readConfig } from "./config";
import type { Field } from "./schema";

export const dynamic = "force-dynamic";
export const metadata = { title: "Settings" };

const CLAUDE_MODELS = ["claude-opus-5-5", "claude-opus-5-6", "claude-sonnet-5-6", "claude-haiku-5-5"];
const DEFAULT_OLLAMA = "http://localhost:11434";

const code = (n: number) => String(n).padStart(2, "0");

/** The label text with the setting's name in the .env file beside it, on one line. */
function Name({ field, text }: { field: { key: string; label?: string }; text?: string }) {
  return (
    <span className="row" style={{ gap: 8 }}>
      {text ?? field.label}
      <span className="micro">{field.key}</span>
    </span>
  );
}

function SecretInput({ field, saved }: { field: Field; saved: boolean }) {
  if (!saved) {
    return (
      <label>
        <Name field={field} />
        <input name={field.key} type="password" autoComplete="new-password" spellCheck={false} placeholder="Not set" />
      </label>
    );
  }
  return (
    <div className="stack" style={{ gap: 6 }}>
      <label htmlFor={field.key}>
        <Name field={field} />
      </label>
      <div className="row">
        <span className="pill s-on">Saved</span>
        <span className="muted small">Hidden. It never leaves this computer.</span>
      </div>
      <details>
        <summary>Replace</summary>
        <div className="stack" style={{ gap: 8, marginTop: 8 }}>
          <input id={field.key} name={field.key} type="password" autoComplete="new-password" spellCheck={false} placeholder="Paste the new value" />
          <label className="check small">
            <input type="checkbox" name={`clear:${field.key}`} /> Remove the saved value
          </label>
        </div>
      </details>
    </div>
  );
}

function FieldInput({ field, value, placeholder }: { field: Field; value: string; placeholder?: string }) {
  if (field.secret) return <SecretInput field={field} saved={Boolean(value)} />;
  if (field.kind === "boolean") {
    return (
      <label className="check">
        <input type="checkbox" name={field.key} defaultChecked={(value || field.example) === "true"} />
        <Name field={field} />
      </label>
    );
  }
  const hint = <Name field={field} />;
  if (field.kind === "choice") {
    return (
      <label>
        {hint}
        <select name={field.key} defaultValue={value || field.example}>
          {field.choices!.map((c) => (
            <option key={c} value={c}>
              {c}
            </option>
          ))}
        </select>
      </label>
    );
  }
  return (
    <label>
      {hint}
      <input
        name={field.key}
        defaultValue={value}
        inputMode={field.kind === "number" ? "numeric" : field.kind === "url" ? "url" : undefined}
        spellCheck={false}
        autoComplete="off"
        placeholder={placeholder ?? (field.example || (field.optional ? "Optional" : ""))}
      />
    </label>
  );
}

export default async function SettingsPage({ searchParams }: { searchParams: Promise<{ saved?: string; error?: string }> }) {
  const { saved, error } = await searchParams;
  const [config, sections] = await Promise.all([readConfig(), loadSchema()]);
  const v = config.values;
  const desktop = config.mode === "desktop";

  const usingClaude = (v.AI_BASE_URL ?? "").includes("anthropic.com");
  const ollamaUrl = usingClaude ? DEFAULT_OLLAMA : v.AI_BASE_URL || DEFAULT_OLLAMA;
  const embedUrl = v.EMBED_BASE_URL || DEFAULT_OLLAMA;
  const [ollama, embed] = await Promise.all([ollamaStatus(ollamaUrl), embedUrl === ollamaUrl ? null : ollamaStatus(embedUrl)]);
  const embedStatus = embed ?? ollama;
  const embedModel = v.EMBED_MODEL || "nomic-embed-text";
  const hasModel = (list: string[], name: string) => list.some((m) => m === name || m === `${name}:latest` || m.split(":")[0] === name);
  const ollamaModel = usingClaude ? "qwen3:8b" : v.AI_MODEL || "qwen3:8b";
  const ollamaOptions = [...new Set([...ollama.models, ollamaModel])];
  const claudeModel = usingClaude ? v.AI_MODEL || "claude-opus-5-5" : "claude-opus-5-5";
  const claudeKeySaved = usingClaude && Boolean(v.AI_API_KEY);
  const dashboardUrl = process.env.ECHO_DASHBOARD_URL;

  return (
    <>
      <PageHeader
        title="Settings"
        description={
          desktop
            ? "Echo's AI model and platform accounts. Saving restarts the worker, bots and dashboard so the change applies at once."
            : "Echo's AI model and platform accounts, saved in the .env file at the repository root. Restart Echo after saving."
        }
      />
      <Flash saved={saved} error={error} />

      <div className="stack-lg">
        <section className="panel" id="top">
          <CardHead code="00" title="Where settings are saved">
            {desktop
              ? "In echo.env in Echo's data folder, next to the database, image cards and logs. Secrets stay on this computer."
              : "In the repository's .env file. Comments and lines this page doesn't know about are kept as they are."}
          </CardHead>
          <dl className="kv">
            <div>
              <dt>Settings file</dt>
              <dd>{config.file}</dd>
            </div>
            {desktop && process.env.ECHO_DATA_DIR && (
              <div>
                <dt>Data folder</dt>
                <dd>{process.env.ECHO_DATA_DIR}</dd>
              </div>
            )}
            {desktop && process.env.ECHO_LOG_DIR && (
              <div>
                <dt>Logs</dt>
                <dd>{process.env.ECHO_LOG_DIR}</dd>
              </div>
            )}
            <div>
              <dt>Running as</dt>
              <dd>{desktop ? `Echo for Windows ${process.env.ECHO_VERSION ?? ""}`.trim() : "From source (corepack pnpm dev)"}</dd>
            </div>
          </dl>
          {!config.exists && <p className="muted small">The file doesn&apos;t exist yet. Saving any section creates it.</p>}
        </section>

        <form action={saveAiAction} className="panel stack" id="ai">
          <CardHead
            code="01"
            title="AI model"
            aside={
              usingClaude ? (
                <span className="pill s-on">Claude</span>
              ) : (
                <span className={`pill ${ollama.running ? "s-on" : "s-failed"}`}>{ollama.running ? "Ollama running" : "Ollama not found"}</span>
              )
            }
          >
            Writes posts and replies, and checks them against your brand. Ollama is free and runs on this computer; Claude is optional and paid.
          </CardHead>

          <div className="grid2" style={{ alignItems: "start" }}>
            <div className="stack">
              <label className="check">
                <input type="radio" name="provider" value="ollama" defaultChecked={!usingClaude} />
                Ollama on this computer (free)
              </label>
              <p className="muted small" style={{ margin: 0 }}>
                <Led tone={ollama.running ? "ok" : "bad"} />{" "}
                {ollama.running
                  ? `Running at ${ollama.url} with ${ollama.models.length} model${ollama.models.length === 1 ? "" : "s"} installed.`
                  : `Not answering at ${ollama.url}. Install it from ollama.com/download and start it, then reload this page.`}
              </p>
              <label>
                <Name field={{ key: "AI_BASE_URL" }} text="Ollama address" />
                <input name="ollamaUrl" defaultValue={ollamaUrl} spellCheck={false} placeholder={DEFAULT_OLLAMA} />
              </label>
              <label>
                Model <span className="hint">qwen3:8b for 16 GB of RAM or more, qwen3:4b for less.</span>
                {ollama.running && ollama.models.length ? (
                  <select name="ollamaModel" defaultValue={ollamaModel}>
                    {ollamaOptions.map((m) => (
                      <option key={m} value={m}>
                        {m}
                        {ollama.models.includes(m) ? "" : " (not installed)"}
                      </option>
                    ))}
                  </select>
                ) : (
                  <input name="ollamaModel" defaultValue={ollamaModel} spellCheck={false} />
                )}
              </label>
              {ollama.running && !hasModel(ollama.models, ollamaModel) && (
                <p className="muted small" style={{ margin: 0 }}>
                  Download it with <code>ollama pull {ollamaModel}</code>
                </p>
              )}
              <label className="check small">
                <input type="checkbox" name="think" defaultChecked={v.AI_NO_THINK === "false"} />
                Let Qwen3 think before answering (better, much slower on a CPU)
              </label>
            </div>

            <div className="stack">
              <label className="check">
                <input type="radio" name="provider" value="claude" defaultChecked={usingClaude} />
                Claude API (optional, paid)
              </label>
              <p className="muted small" style={{ margin: 0 }}>
                Posts and replies are written by Claude through api.anthropic.com. You pay Anthropic for what you use; Echo itself stays free.
              </p>
              {claudeKeySaved ? (
                <div className="stack" style={{ gap: 6 }}>
                  <label htmlFor="apiKey">
                    <Name field={{ key: "AI_API_KEY" }} text="Claude API key" />
                  </label>
                  <div className="row">
                    <span className="pill s-on">Saved</span>
                    <span className="muted small">Hidden. Choosing Ollama removes it.</span>
                  </div>
                  <details>
                    <summary>Replace</summary>
                    <input id="apiKey" name="apiKey" type="password" autoComplete="new-password" spellCheck={false} placeholder="sk-ant-…" style={{ marginTop: 8 }} />
                  </details>
                </div>
              ) : (
                <label>
                  Claude API key <span className="hint">From console.anthropic.com, under API keys.</span>
                  <input name="apiKey" type="password" autoComplete="new-password" spellCheck={false} placeholder="sk-ant-…" />
                </label>
              )}
              <label>
                <Name field={{ key: "AI_MODEL" }} text="Model" />
                <input name="claudeModel" defaultValue={claudeModel} list="claude-models" spellCheck={false} />
                <datalist id="claude-models">
                  {CLAUDE_MODELS.map((m) => (
                    <option key={m} value={m} />
                  ))}
                </datalist>
              </label>
            </div>
          </div>

          <hr className="rule" style={{ margin: "4px 0" }} />

          <div className="stack">
            <div>
              <strong>Brand brain embeddings</strong>
              <p className="muted small" style={{ margin: "4px 0 0" }}>
                The brand brain always needs Ollama&apos;s {embedModel} to search your material, even when Claude writes the posts.{" "}
                {embedStatus.running
                  ? hasModel(embedStatus.models, embedModel)
                    ? `${embedModel} is installed.`
                    : `It isn't downloaded yet: run ollama pull ${embedModel}.`
                  : `Ollama isn't answering at ${embedStatus.url}.`}
              </p>
            </div>
            <div className="grid2">
              <label>
                <Name field={{ key: "EMBED_BASE_URL" }} text="Embeddings address" />
                <input name="embedUrl" defaultValue={embedUrl} spellCheck={false} placeholder={DEFAULT_OLLAMA} />
              </label>
              <label>
                <Name field={{ key: "EMBED_MODEL" }} text="Embedding model" />
                <input name="embedModel" defaultValue={embedModel} spellCheck={false} placeholder="nomic-embed-text" />
              </label>
            </div>
          </div>

          <div className="row">
            <button className="primary">Save AI settings</button>
          </div>
        </form>

        {sections.length === 0 && (
          <div className="alert alert-bad" role="alert">
            <div>
              <strong>Platform settings can&apos;t be listed.</strong>
              <p>Echo couldn&apos;t find .env.example, which describes them. Reinstall Echo, or restore the file in the repository.</p>
            </div>
          </div>
        )}

        {sections.map((s, i) => {
          const fields = s.groups.flatMap((g) => g.fields);
          const required = fields.filter((f) => !f.optional && f.kind !== "boolean" && f.kind !== "number" && f.kind !== "choice");
          const set = required.filter((f) => v[f.key]).length;
          return (
            <form key={s.id} action={saveSectionAction} className="panel stack" id={s.id}>
              <input type="hidden" name="section" value={s.id} />
              <CardHead
                code={code(i + 2)}
                title={s.title}
                aside={
                  required.length ? (
                    <span className={`pill ${set ? "s-on" : "s-off"}`}>{set ? `${set} of ${required.length} set` : "Not set up"}</span>
                  ) : undefined
                }
              />
              {s.groups.map((g) => (
                <div key={g.fields.map((f) => f.key).join()} className="stack">
                  {g.hint.length > 0 && (
                    <p className="muted small" style={{ margin: 0 }}>
                      {g.hint.join(" ")}
                    </p>
                  )}
                  <div className="grid2" style={{ alignItems: "start" }}>
                    {g.fields.map((f) => (
                      <FieldInput
                        key={f.key}
                        field={f}
                        value={v[f.key] ?? ""}
                        placeholder={f.key === "LINKEDIN_REDIRECT_URI" && dashboardUrl ? `${dashboardUrl}/api/linkedin/callback` : undefined}
                      />
                    ))}
                  </div>
                </div>
              ))}
              <div className="row">
                <button>Save</button>
                {desktop ? (
                  <span className="muted small">Saving restarts Echo&apos;s services.</span>
                ) : (
                  <span className="muted small">Restart Echo after saving.</span>
                )}
              </div>
            </form>
          );
        })}

        <section className="panel" id="security">
          <CardHead code={code(sections.length + 2)} title="Encryption key">
            APP_SECRET encrypts the tokens Echo saves in its database, such as LinkedIn&apos;s. It can&apos;t be changed later without losing them.
          </CardHead>
          {v.APP_SECRET ? (
            <p className="row" style={{ margin: 0 }}>
              <span className="pill s-on">Set</span>
              <span className="muted small">{desktop ? "Made for you on first launch." : "Keep a copy of your .env somewhere safe."}</span>
            </p>
          ) : desktop ? (
            <p className="muted">Missing. Restart Echo to create one.</p>
          ) : (
            <form action={generateSecretAction} className="row">
              <span className="pill s-failed">Missing</span>
              <button>Generate APP_SECRET</button>
            </form>
          )}
        </section>
      </div>
    </>
  );
}
