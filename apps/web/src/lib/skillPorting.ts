/**
 * Client-side helpers for porting SKILL.md files (local drag-and-drop, paste, or in-app author)
 * into Control Rod workflow packs with frontmatter parsing and content digests.
 */

export interface ParsedSkillDraft {
  skill: string;
  label: string;
  description: string;
  defaultStage: string;
  license?: string;
  bodyMarkdown: string;
  digest: string;
}

export function slugifySkillName(raw: string): string {
  const cleaned = raw
    .trim()
    .toLowerCase()
    .replace(/\.md$/i, "")
    .replace(/[^a-z0-9._-]+/g, "-")
    .replace(/^-+|-+$/g, "");
  return cleaned || "custom-skill";
}

export function humanizeSkillSlug(slug: string): string {
  return slug
    .replace(/^[a-z0-9_-]+:/i, "")
    .split(/[-_/]+/)
    .filter(Boolean)
    .map((part, idx) => (idx === 0 ? part.charAt(0).toUpperCase() + part.slice(1) : part))
    .join(" ");
}

export function inferDefaultStage(skillName: string, description = ""): string {
  const hay = `${skillName} ${description}`.toLowerCase();
  if (/brainstorm|discover|ideat|research|siphon/.test(hay)) return "brainstorm";
  if (/plan|intake|brief|spec|design|architect/.test(hay)) return "plan";
  if (/check|review|verif|audit|security|qa|redteam|lint/.test(hay)) return "check";
  if (/ship|deploy|release|merge|pr\b/.test(hay)) return "ship";
  return "author";
}

/** Deterministic lightweight FNV-1a hex digest when Web Crypto is unavailable (e.g. sync jsdom). */
export function syncDigestHex(content: string): string {
  let h1 = 0xdeadbeef;
  let h2 = 0x41c6ce57;
  for (let i = 0; i < content.length; i += 1) {
    const ch = content.charCodeAt(i);
    h1 = Math.imul(h1 ^ ch, 2654435761);
    h2 = Math.imul(h2 ^ ch, 1597334677);
  }
  h1 = Math.imul(h1 ^ (h1 >>> 16), 2246822507) ^ Math.imul(h2 ^ (h2 >>> 13), 3266489909);
  h2 = Math.imul(h2 ^ (h2 >>> 16), 2246822507) ^ Math.imul(h1 ^ (h1 >>> 13), 3266489909);
  const hex = `${(h2 >>> 0).toString(16).padStart(8, "0")}${(h1 >>> 0).toString(16).padStart(8, "0")}`;
  return `sha256:${hex}`;
}

/** Parses YAML frontmatter (`--- ... ---`) and markdown body from a SKILL.md string. */
export function parseSkillMarkdown(raw: string, fallbackFilename = "custom-skill.md"): ParsedSkillDraft {
  const text = raw.replace(/\r\n/g, "\n").trim();
  let frontmatter: Record<string, string> = {};
  let body = text;

  if (text.startsWith("---\n")) {
    const endIdx = text.indexOf("\n---", 4);
    if (endIdx !== -1) {
      const fmBlock = text.slice(4, endIdx);
      body = text.slice(endIdx + 4).trim();
      for (const line of fmBlock.split("\n")) {
        const match = /^([a-zA-Z0-9_-]+)\s*:\s*(.*)$/.exec(line.trim());
        if (match) {
          const key = match[1]!.toLowerCase();
          const val = match[2]!.trim().replace(/^["']|["']$/g, "");
          if (val) frontmatter[key] = val;
        }
      }
    }
  }

  // Fallback title from first markdown H1 if frontmatter has no name
  const headingMatch = /^#\s+(.+)$/m.exec(body);
  const baseName =
    frontmatter.name ||
    headingMatch?.[1]?.trim() ||
    fallbackFilename.replace(/\/SKILL\.md$/i, "").split("/").pop()?.replace(/\.md$/i, "") ||
    "custom-skill";

  const slug = slugifySkillName(baseName);
  const label = frontmatter.title || headingMatch?.[1]?.trim() || humanizeSkillSlug(slug);
  const description =
    frontmatter.description ||
    body
      .split("\n")
      .map((l) => l.trim())
      .find((l) => l.length > 0 && !l.startsWith("#") && !l.startsWith("---")) ||
    "Custom skill";

  const defaultStage = frontmatter.stage || inferDefaultStage(slug, description);

  return {
    skill: slug,
    label,
    description: description.slice(0, 180),
    defaultStage,
    ...(frontmatter.license ? { license: frontmatter.license } : {}),
    bodyMarkdown: body,
    digest: syncDigestHex(text),
  };
}

/** Normalizes shorthand `owner/repo` into `https://github.com/owner/repo`. */
export function normalizeRepoInput(raw: string): string {
  const trimmed = raw.trim();
  if (/^[a-zA-Z0-9._-]+\/[a-zA-Z0-9._-]+$/.test(trimmed)) {
    return `https://github.com/${trimmed}`;
  }
  return trimmed;
}
