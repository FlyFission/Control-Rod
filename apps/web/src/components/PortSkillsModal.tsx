import { useRef, useState, type ChangeEvent, type DragEvent, type FormEvent } from "react";
import {
  normalizeRepoInput,
  parseSkillMarkdown,
  slugifySkillName,
  type ParsedSkillDraft,
} from "../lib/skillPorting.js";
import {
  workflowApi,
  type RepoInspectPreview,
  type RepoInspectSkillPreview,
} from "../lib/workflowApi.js";
import type { WorkflowStageSpec } from "../lib/workflowSpec.js";

export type PortSkillsTab = "github" | "local" | "write";

export interface PortSkillsModalProps {
  stages: readonly WorkflowStageSpec[];
  onClose: () => void;
  onImportRepoUrl: (repoUrl: string, name?: string) => Promise<void> | void;
  onImportLocalSkills: (opts: {
    packName: string;
    skills: ParsedSkillDraft[];
    attachToStages: boolean;
  }) => void;
}

export function PortSkillsModal({
  stages,
  onClose,
  onImportRepoUrl,
  onImportLocalSkills,
}: PortSkillsModalProps) {
  const [tab, setTab] = useState<PortSkillsTab>("github");
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  // GitHub repo tab
  const [repoInput, setRepoInput] = useState("");
  const [repoDisplayName, setRepoDisplayName] = useState("");
  const [inspecting, setInspecting] = useState(false);
  const [repoPreview, setRepoPreview] = useState<RepoInspectPreview | null>(null);
  const [repoSkills, setRepoSkills] = useState<Array<RepoInspectSkillPreview & { selected: boolean }>>([]);
  const [attachRepoToStages, setAttachRepoToStages] = useState(true);

  // Local .md drop tab
  const [localPackName, setLocalPackName] = useState("Imported Skills");
  const [drafts, setDrafts] = useState<Array<ParsedSkillDraft & { selected: boolean }>>([]);
  const [attachLocalToStages, setAttachLocalToStages] = useState(true);
  const [dragActive, setDragActive] = useState(false);
  const fileInputRef = useRef<HTMLInputElement>(null);

  // Write custom skill tab
  const [customName, setCustomName] = useState("");
  const [customStage, setCustomStage] = useState<string>(
    stages.find((s) => s.role === "author")?.id ?? stages[0]?.id ?? "author",
  );
  const [customDesc, setCustomDesc] = useState("");
  const [customBody, setCustomBody] = useState("");

  const stageChoices = stages.filter((s) => s.role !== "review" && s.role !== "ship");
  const fallbackStageId = stages.find((s) => s.role === "author")?.id ?? stageChoices[0]?.id ?? "author";

  const handleGitHubSubmit = async (e: FormEvent) => {
    e.preventDefault();
    const normalized = normalizeRepoInput(repoInput);
    if (!normalized) {
      setError("Enter a GitHub repository (e.g. obra/superpowers or https://github.com/org/skills).");
      return;
    }
    setBusy(true);
    setError(null);
    try {
      await onImportRepoUrl(normalized, repoDisplayName.trim() || undefined);
      onClose();
    } catch (err) {
      setError(err instanceof Error ? err.message : "Could not import skills from repository.");
    } finally {
      setBusy(false);
    }
  };

  const handleInspectRepo = async () => {
    const normalized = normalizeRepoInput(repoInput);
    if (!normalized) {
      setError("Enter a GitHub repository (e.g. obra/superpowers or https://github.com/org/skills).");
      return;
    }
    setInspecting(true);
    setError(null);
    try {
      const res = await workflowApi.inspectRepoLane(normalized);
      if (!res.ok || !res.preview) {
        setRepoPreview(null);
        setRepoSkills([]);
        setError("Could not inspect repository skills right now. You can still import the repository directly.");
        return;
      }
      if (res.preview.skills.length === 0) {
        setRepoPreview(res.preview);
        setRepoSkills([]);
        setError("No SKILL.md files were discovered in this repository.");
        return;
      }
      const validStageIds = new Set(stageChoices.map((s) => s.id));
      setRepoPreview(res.preview);
      setRepoSkills(
        res.preview.skills.map((s) => ({
          ...s,
          defaultStage: validStageIds.has(s.defaultStage) ? s.defaultStage : fallbackStageId,
          selected: true,
        })),
      );
      if (!repoDisplayName.trim() && res.preview.name) {
        setRepoDisplayName(res.preview.name);
      }
    } finally {
      setInspecting(false);
    }
  };

  const handleImportCherryPicked = () => {
    if (!repoPreview) return;
    const chosen = repoSkills.filter((s) => s.selected);
    if (chosen.length === 0) {
      setError("Select at least one skill to import.");
      return;
    }
    const draftsToImport: ParsedSkillDraft[] = chosen.map((s) => ({
      skill: s.skill,
      label: s.label,
      description: s.description ?? s.label,
      defaultStage: s.defaultStage,
      ...(s.license ?? repoPreview.license ? { license: s.license ?? repoPreview.license } : {}),
      bodyMarkdown: "",
      digest: s.digest,
    }));
    onImportLocalSkills({
      packName: repoDisplayName.trim() || repoPreview.name,
      skills: draftsToImport,
      attachToStages: attachRepoToStages,
    });
    onClose();
  };

  const ingestFiles = async (fileList: FileList | File[]) => {
    const files = Array.from(fileList).filter((f) => /\.md$/i.test(f.name));
    if (files.length === 0) {
      setError("Drop one or more Markdown (.md / SKILL.md) files.");
      return;
    }
    setError(null);
    const parsed: Array<ParsedSkillDraft & { selected: boolean }> = [];
    for (const file of files) {
      const text = await file.text();
      const draft = parseSkillMarkdown(text, file.name);
      parsed.push({ ...draft, selected: true });
    }
    setDrafts((prev) => [...prev, ...parsed]);
  };

  const handleFileChange = (e: ChangeEvent<HTMLInputElement>) => {
    if (e.target.files && e.target.files.length > 0) {
      void ingestFiles(e.target.files);
    }
  };

  const handleDrop = (e: DragEvent<HTMLDivElement>) => {
    e.preventDefault();
    setDragActive(false);
    if (e.dataTransfer.files && e.dataTransfer.files.length > 0) {
      void ingestFiles(e.dataTransfer.files);
    }
  };

  const handleLocalImport = (e: FormEvent) => {
    e.preventDefault();
    const chosen = drafts.filter((d) => d.selected);
    if (chosen.length === 0) {
      setError("Select at least one skill to import.");
      return;
    }
    onImportLocalSkills({
      packName: localPackName.trim() || "Imported Skills",
      skills: chosen,
      attachToStages: attachLocalToStages,
    });
    onClose();
  };

  const handleWriteSubmit = (e: FormEvent) => {
    e.preventDefault();
    const title = customName.trim();
    if (!title) {
      setError("Enter a name for your skill.");
      return;
    }
    const markdown = [
      "---",
      `name: ${slugifySkillName(title)}`,
      `title: "${title.replace(/"/g, "'")}"`,
      `description: "${(customDesc.trim() || title).replace(/"/g, "'")}"`,
      `stage: ${customStage}`,
      "---",
      "",
      `# ${title}`,
      "",
      customBody.trim() || `Follow ${title} instructions carefully and verify all acceptance criteria.`,
    ].join("\n");

    const draft = parseSkillMarkdown(markdown, `${slugifySkillName(title)}.md`);
    draft.defaultStage = customStage;

    onImportLocalSkills({
      packName: "Custom Skills",
      skills: [draft],
      attachToStages: true,
    });
    onClose();
  };

  return (
    <div className="wfs-modal-backdrop" role="presentation" onClick={onClose}>
      <div
        className="wfs-modal"
        role="dialog"
        aria-modal="true"
        aria-labelledby="wfs-port-title"
        onClick={(e) => e.stopPropagation()}
      >
        <div className="wfs-modal-head">
          <div>
            <h2 id="wfs-port-title" className="wfs-modal-title">Port skills into your workflow</h2>
            <p className="muted small">
              Import SKILL.md packs from GitHub, drop local Markdown files, or author a custom skill directly.
            </p>
          </div>
          <button type="button" className="wfe-icon-btn" onClick={onClose} aria-label="Close port skills dialog">
            ×
          </button>
        </div>

        <div className="seg wfs-modal-tabs" role="tablist" aria-label="Import method">
          <button
            type="button"
            role="tab"
            aria-selected={tab === "github"}
            className={tab === "github" ? "active" : ""}
            onClick={() => { setError(null); setTab("github"); }}
          >
            GitHub repo
          </button>
          <button
            type="button"
            role="tab"
            aria-selected={tab === "local"}
            className={tab === "local" ? "active" : ""}
            onClick={() => { setError(null); setTab("local"); }}
          >
            Local .md files
          </button>
          <button
            type="button"
            role="tab"
            aria-selected={tab === "write"}
            className={tab === "write" ? "active" : ""}
            onClick={() => { setError(null); setTab("write"); }}
          >
            Write custom skill
          </button>
        </div>

        {error && (
          <p className="wfe-banner wfe-banner-error" role="alert">
            {error}
          </p>
        )}

        {tab === "github" && (
          <form className="wfs-modal-body" onSubmit={handleGitHubSubmit}>
            <div className="wfe-tool-row">
              <label htmlFor="wfs-gh-url">GitHub repository or manifest URL</label>
              <input
                id="wfs-gh-url"
                type="text"
                className="wfe-input"
                placeholder="owner/repo or https://github.com/org/skills-repo"
                value={repoInput}
                onChange={(e) => {
                  setRepoInput(e.target.value);
                  if (repoPreview) {
                    setRepoPreview(null);
                    setRepoSkills([]);
                  }
                }}
                autoFocus
              />
            </div>
            <div className="wfe-tool-row">
              <label htmlFor="wfs-gh-name">Display name (optional)</label>
              <input
                id="wfs-gh-name"
                type="text"
                className="wfe-input"
                placeholder="e.g. Universal Skills"
                value={repoDisplayName}
                onChange={(e) => setRepoDisplayName(e.target.value)}
              />
            </div>
            <div className="wfs-quick-picks">
              <span className="muted small">Quick fill:</span>
              <button
                type="button"
                className="wfe-pill wfs-quick-pill"
                onClick={() => {
                  setRepoInput("FlyFission/universal-skills");
                  setRepoDisplayName("Universal Skills");
                  setRepoPreview(null);
                  setRepoSkills([]);
                }}
              >
                FlyFission/universal-skills
              </button>
              <button
                type="button"
                className="wfe-pill wfs-quick-pill"
                onClick={() => {
                  setRepoInput("obra/superpowers");
                  setRepoDisplayName("Superpowers");
                  setRepoPreview(null);
                  setRepoSkills([]);
                }}
              >
                obra/superpowers
              </button>
            </div>

            {repoPreview && repoSkills.length > 0 && (
              <div className="wfs-repo-preview" role="region" aria-label="Inspected repository skills">
                <div className="wfs-repo-preview-head">
                  <div className="wfs-repo-preview-meta">
                    <strong>{repoPreview.name}</strong>
                    {repoPreview.license && <span className="wfe-pill">{repoPreview.license}</span>}
                    <span className="muted small mono">{repoPreview.commit.slice(0, 8)}</span>
                  </div>
                  <span className="muted small">
                    {repoSkills.filter((s) => s.selected).length} of {repoSkills.length} selected
                  </span>
                </div>

                <ul className="wfs-draft-list" aria-label="Discovered repository skills">
                  {repoSkills.map((s, idx) => (
                    <li key={`${s.skill}-${idx}`} className="wfs-draft-row">
                      <label className="wfs-draft-check">
                        <input
                          type="checkbox"
                          checked={s.selected}
                          onChange={(e) =>
                            setRepoSkills((prev) =>
                              prev.map((item, i) => (i === idx ? { ...item, selected: e.target.checked } : item)),
                            )
                          }
                        />
                        <span>
                          <strong>{s.label}</strong>
                          {(s.license || repoPreview.license) && (
                            <span className="wfe-pill wfs-license-pill">{s.license ?? repoPreview.license}</span>
                          )}
                          {s.description && <span className="muted small"> — {s.description}</span>}
                        </span>
                      </label>
                      <select
                        aria-label={`Target stage for ${s.label}`}
                        className="wfe-select wfs-select-sm"
                        value={s.defaultStage}
                        onChange={(e) =>
                          setRepoSkills((prev) =>
                            prev.map((item, i) => (i === idx ? { ...item, defaultStage: e.target.value } : item)),
                          )
                        }
                      >
                        {stageChoices.map((st) => (
                          <option key={st.id} value={st.id}>
                            Stage: {st.label}
                          </option>
                        ))}
                      </select>
                    </li>
                  ))}
                </ul>

                <label className="wfs-checkbox-line">
                  <input
                    type="checkbox"
                    checked={attachRepoToStages}
                    onChange={(e) => setAttachRepoToStages(e.target.checked)}
                  />
                  <span>Also place selected skills directly onto their target stages in the workflow</span>
                </label>
              </div>
            )}

            <div className="wfs-modal-actions">
              <button type="button" className="wfe-btn wfe-btn-ghost" onClick={onClose}>
                Cancel
              </button>
              <button
                type="button"
                className="wfe-btn"
                disabled={busy || inspecting}
                onClick={() => void handleInspectRepo()}
              >
                {inspecting ? "Inspecting…" : "Inspect & cherry-pick"}
              </button>
              {repoPreview && repoSkills.length > 0 ? (
                <button
                  type="button"
                  className="wfe-btn wfe-btn-primary"
                  disabled={busy || repoSkills.filter((s) => s.selected).length === 0}
                  onClick={handleImportCherryPicked}
                >
                  Import {repoSkills.filter((s) => s.selected).length} selected skill
                  {repoSkills.filter((s) => s.selected).length === 1 ? "" : "s"}
                </button>
              ) : (
                <button type="submit" className="wfe-btn wfe-btn-primary" disabled={busy || inspecting}>
                  {busy ? "Importing…" : "Import repository skills"}
                </button>
              )}
            </div>
          </form>
        )}

        {tab === "local" && (
          <form className="wfs-modal-body" onSubmit={handleLocalImport}>
            <div
              className={`wfs-dropzone${dragActive ? " is-active" : ""}`}
              onDragOver={(e) => { e.preventDefault(); setDragActive(true); }}
              onDragLeave={() => setDragActive(false)}
              onDrop={handleDrop}
              onClick={() => fileInputRef.current?.click()}
            >
              <input
                ref={fileInputRef}
                type="file"
                accept=".md,text/markdown"
                multiple
                className="sr-only"
                onChange={handleFileChange}
              />
              <strong>Drop SKILL.md files here</strong>
              <span className="muted small">or click to browse · YAML frontmatter &amp; SHA-256 digests parsed automatically</span>
            </div>

            {drafts.length > 0 && (
              <>
                <div className="wfe-tool-row">
                  <label htmlFor="wfs-local-pack">Pack name</label>
                  <input
                    id="wfs-local-pack"
                    type="text"
                    className="wfe-input"
                    value={localPackName}
                    onChange={(e) => setLocalPackName(e.target.value)}
                  />
                </div>
                <ul className="wfs-draft-list" aria-label="Parsed skills">
                  {drafts.map((d, idx) => (
                    <li key={`${d.skill}-${idx}`} className="wfs-draft-row">
                      <label className="wfs-draft-check">
                        <input
                          type="checkbox"
                          checked={d.selected}
                          onChange={(e) =>
                            setDrafts((prev) =>
                              prev.map((item, i) => (i === idx ? { ...item, selected: e.target.checked } : item)),
                            )
                          }
                        />
                        <span>
                          <strong>{d.label}</strong>
                          <span className="muted small"> — {d.description}</span>
                        </span>
                      </label>
                      <select
                        aria-label={`Target stage for ${d.label}`}
                        className="wfe-select wfs-select-sm"
                        value={d.defaultStage}
                        onChange={(e) =>
                          setDrafts((prev) =>
                            prev.map((item, i) => (i === idx ? { ...item, defaultStage: e.target.value } : item)),
                          )
                        }
                      >
                        {stageChoices.map((st) => (
                          <option key={st.id} value={st.id}>
                            Stage: {st.label}
                          </option>
                        ))}
                      </select>
                    </li>
                  ))}
                </ul>
                <label className="wfs-checkbox-line">
                  <input
                    type="checkbox"
                    checked={attachLocalToStages}
                    onChange={(e) => setAttachLocalToStages(e.target.checked)}
                  />
                  <span>Also place imported skills directly onto their target stages in the workflow</span>
                </label>
              </>
            )}

            <div className="wfs-modal-actions">
              <button type="button" className="wfe-btn wfe-btn-ghost" onClick={onClose}>
                Cancel
              </button>
              <button type="submit" className="wfe-btn wfe-btn-primary" disabled={drafts.filter((d) => d.selected).length === 0}>
                Add {drafts.filter((d) => d.selected).length || ""} skill{drafts.filter((d) => d.selected).length === 1 ? "" : "s"}
              </button>
            </div>
          </form>
        )}

        {tab === "write" && (
          <form className="wfs-modal-body" onSubmit={handleWriteSubmit}>
            <div className="wfs-two-col">
              <div className="wfe-tool-row">
                <label htmlFor="wfs-write-name">Skill name</label>
                <input
                  id="wfs-write-name"
                  type="text"
                  className="wfe-input"
                  placeholder="e.g. Security Threat Check"
                  value={customName}
                  onChange={(e) => setCustomName(e.target.value)}
                  autoFocus
                />
              </div>
              <div className="wfe-tool-row">
                <label htmlFor="wfs-write-stage">Attach to stage</label>
                <select
                  id="wfs-write-stage"
                  className="wfe-select"
                  value={customStage}
                  onChange={(e) => setCustomStage(e.target.value)}
                >
                  {stageChoices.map((st) => (
                    <option key={st.id} value={st.id}>
                      {st.label}
                    </option>
                  ))}
                </select>
              </div>
            </div>
            <div className="wfe-tool-row">
              <label htmlFor="wfs-write-desc">Short description</label>
              <input
                id="wfs-write-desc"
                type="text"
                className="wfe-input"
                placeholder="One-line summary of what this skill enforces"
                value={customDesc}
                onChange={(e) => setCustomDesc(e.target.value)}
              />
            </div>
            <div className="wfe-tool-row">
              <label htmlFor="wfs-write-body">Instructions (Markdown)</label>
              <textarea
                id="wfs-write-body"
                className="wfe-textarea"
                rows={5}
                placeholder="Write the exact instructions, checklist, or constraints the agent should follow..."
                value={customBody}
                onChange={(e) => setCustomBody(e.target.value)}
              />
            </div>
            <div className="wfs-modal-actions">
              <button type="button" className="wfe-btn wfe-btn-ghost" onClick={onClose}>
                Cancel
              </button>
              <button type="submit" className="wfe-btn wfe-btn-primary">
                Create &amp; attach skill
              </button>
            </div>
          </form>
        )}
      </div>
    </div>
  );
}
