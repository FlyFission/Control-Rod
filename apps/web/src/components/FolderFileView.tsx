import { useQuery } from "@tanstack/react-query";
import { useEffect, useRef, useState } from "react";
import { api, explain } from "../api/client.js";
import { baseName, codeLang } from "../lib/format.js";
import type { PanelScreen } from "./PanelScreen.js";
import { type HighlightToken } from "./viewers/highlighter.js";
import { MAX_HIGHLIGHT_CHARS } from "./viewers/CodeView.js";

/** Past this many lines, only the lines around the one named are drawn. */
export const FILE_WINDOW_LINES = 3000;

/** A file named in a run log (`src/app.ts:42`), opened over the log in the side panel. */
export function folderFileScreen(packageId: string, path: string, line: number): PanelScreen {
  return {
    key: `folder-file:${path}:${line}`,
    title: `${baseName(path)}:${line}`,
    mono: true,
    meta: <span className="mono">{path}</span>,
    body: <FolderFileView packageId={packageId} path={path} line={line} />,
  };
}

/** Colours for the file's lines, line by line, once the highlighter has them; plain until then. */
export function useLineTokens(lines: readonly string[] | undefined, lang: string | undefined, chars: number) {
  const [tokens, setTokens] = useState<HighlightToken[][] | undefined>(undefined);
  useEffect(() => {
    setTokens(undefined);
    if (!lines || !lang || chars > MAX_HIGHLIGHT_CHARS) return;
    let live = true;
    import("./viewers/highlighter.js")
      .then(({ highlightLines }) => highlightLines(lines, lang))
      .then((t) => {
        if (live && t) setTokens(t);
      })
      .catch(() => undefined);
    return () => {
      live = false;
    };
  }, [lines, lang, chars]);
  return tokens;
}

/**
 * The file from the card's own folder, numbered, with the line the log pointed at marked and
 * scrolled into the middle of the view. Read once when opened; it is the file as it is now, which
 * may have changed since the log line was written.
 */
export function FolderFileView({ packageId, path, line }: { packageId: string; path: string; line: number }) {
  const q = useQuery({
    queryKey: ["folder-file", packageId, path],
    queryFn: () => api.folderFile(packageId, path),
    retry: false,
    staleTime: 5_000,
  });
  const [lines, setLines] = useState<string[] | undefined>(undefined);
  useEffect(() => {
    setLines(q.data ? q.data.content.replace(/\n$/, "").split("\n") : undefined);
  }, [q.data]);
  const tokens = useLineTokens(lines, codeLang(path), q.data?.content.length ?? 0);
  const target = useRef<HTMLLIElement>(null);
  useEffect(() => {
    target.current?.scrollIntoView?.({ block: "center" });
  }, [lines, line]);

  if (q.isPending) return <p className="muted small" role="status">Opening {baseName(path)}…</p>;
  if (q.isError) return <p className="small" role="alert">{explain(q.error, "Could not open this file.")}</p>;
  if (!lines) return null;
  const past = line > lines.length;
  const half = FILE_WINDOW_LINES / 2;
  const from = lines.length > FILE_WINDOW_LINES ? Math.max(0, Math.min(line - 1 - half, lines.length - FILE_WINDOW_LINES)) : 0;
  const to = lines.length > FILE_WINDOW_LINES ? from + FILE_WINDOW_LINES : lines.length;
  return (
    <div className="folder-file">
      {(past || q.data.truncated || to - from < lines.length) && (
        <p className="small muted folder-file-note">
          {past ? `The file has ${lines.length} lines now, so line ${line} is no longer there. It may have changed since the log was written.` : null}
          {past && q.data.truncated ? " " : null}
          {q.data.truncated ? "This file is large: only its first part is shown." : null}
          {to - from < lines.length ? ` Lines ${from + 1} to ${to} of ${lines.length} are shown.` : null}
        </p>
      )}
      <ol className="folder-file-lines mono" aria-label={`${path}, line ${line} marked`}>
        {lines.slice(from, to).map((text, k) => {
          const i = from + k;
          const n = i + 1;
          const here = n === line;
          const row = tokens?.[i];
          return (
            <li key={n} value={n} ref={here ? target : undefined} data-target={here || undefined} aria-current={here ? "location" : undefined}>
              {row
                ? row.map((t, j) => (
                    <span key={j} style={{ color: t.color, fontStyle: t.fontStyle !== undefined && t.fontStyle & 1 ? "italic" : undefined }}>
                      {t.content}
                    </span>
                  ))
                : text || " "}
            </li>
          );
        })}
      </ol>
    </div>
  );
}
