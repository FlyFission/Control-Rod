import type { HighlighterCore } from "shiki/core";

const THEME = "github-dark-default";
let core: Promise<HighlighterCore> | undefined;
const pendingLangs = new Map<string, Promise<void>>();

/** A single syntax-highlighted token rendered as a safe React span (no HTML injection). */
export interface HighlightToken {
  content: string;
  color?: string | undefined;
  fontStyle?: number | undefined;
}

/**
 * One Shiki highlighter for the app, on Shiki's JavaScript regex engine (no WebAssembly download),
 * with each language's grammar fetched the first time a file needs it.
 */
async function highlighter(): Promise<HighlighterCore> {
  core ??= (async () => {
    const [{ createHighlighterCore }, { createJavaScriptRegexEngine }, theme] = await Promise.all([
      import("shiki/core"),
      import("shiki/engine/javascript"),
      import("shiki/themes/github-dark-default.mjs"),
    ]);
    return createHighlighterCore({ themes: [theme.default], langs: [], engine: createJavaScriptRegexEngine() });
  })();
  return core;
}

async function resolveLanguage(lang: string): Promise<{ hl: HighlighterCore; id: string } | undefined> {
  const [hl, { bundledLanguages }] = await Promise.all([highlighter(), import("shiki/langs")]);
  const id = lang.toLowerCase();
  const loader = (bundledLanguages as Record<string, (typeof bundledLanguages)[keyof typeof bundledLanguages] | undefined>)[id];
  if (!loader) return undefined;
  if (!hl.getLoadedLanguages().includes(id)) {
    let inflight = pendingLangs.get(id);
    if (!inflight) {
      inflight = hl.loadLanguage(loader).finally(() => {
        pendingLangs.delete(id);
      });
      pendingLangs.set(id, inflight);
    }
    await inflight;
  }
  return { hl, id };
}

/** Highlighted HTML (Shiki escapes the source), or undefined for a language it does not know. */
export async function highlight(code: string, lang: string): Promise<string | undefined> {
  const resolved = await resolveLanguage(lang);
  if (!resolved) return undefined;
  return resolved.hl.codeToHtml(code, { lang: resolved.id, theme: THEME });
}

/**
 * Line-aligned syntax tokens via Shiki `codeToTokens`, or `undefined` when the language is unknown
 * or grammar loading fails. Callers render tokens as plain React `<span>` elements.
 */
export async function highlightLines(lines: readonly string[], lang: string): Promise<HighlightToken[][] | undefined> {
  if (lines.length === 0) return [];
  try {
    const resolved = await resolveLanguage(lang);
    if (!resolved) return undefined;
    const { tokens } = resolved.hl.codeToTokens(lines.join("\n"), { lang: resolved.id, theme: THEME });
    return tokens.map((line) =>
      line.map((t) => ({
        content: t.content,
        color: t.color,
        fontStyle: t.fontStyle,
      })),
    );
  } catch {
    return undefined;
  }
}
