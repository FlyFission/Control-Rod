import { useEffect, useRef } from "react";
import { useQuery } from "@tanstack/react-query";
import { api, explain } from "../api/client.js";
import type { PanelScreen } from "./PanelScreen.js";

/**
 * Shows a file from a run's workspace checkout at a given line. The target line is highlighted and
 * scrolled into view. Errors (file not found, path outside workspace, line past end) are shown
 * inline rather than failing silently.
 */
export function WorkspaceFileViewer({
  packageId,
  runId,
  path,
  line,
}: {
  packageId: string;
  runId: string;
  path: string;
  line: number;
}) {
  const result = useQuery({
    queryKey: ["run-workspace-file", packageId, runId, path],
    queryFn: () => api.runWorkspaceFile(packageId, runId, path),
    retry: false,
  });

  const targetRef = useRef<HTMLLIElement>(null);
  useEffect(() => {
    if (result.data) targetRef.current?.scrollIntoView({ block: "center" });
  }, [result.data]);

  if (result.isPending) {
    return <p className="muted small">Loading file…</p>;
  }

  if (result.isError) {
    return (
      <p className="error small" role="alert">
        {explain(result.error, "The file could not be loaded.")}
      </p>
    );
  }

  const { content } = result.data;
  const fileLines = content.split("\n");
  const targetIndex = line - 1;
  const lineOutOfRange = targetIndex < 0 || targetIndex >= fileLines.length;

  return (
    <div className="workspace-file-viewer">
      {lineOutOfRange && (
        <p className="error small" role="alert">
          Line {line} is past the end of this file ({fileLines.length} {fileLines.length === 1 ? "line" : "lines"}).
        </p>
      )}
      <ol className="log-viewer-lines workspace-file-lines">
        {fileLines.map((text, i) => {
          const isTarget = i === targetIndex;
          return (
            <li
              key={i}
              value={i + 1}
              ref={isTarget ? targetRef : undefined}
              {...(isTarget ? { "data-target-line": true } : {})}
            >
              {text}
            </li>
          );
        })}
      </ol>
    </div>
  );
}

/** Returns a PanelScreen that opens the given file at the given line. */
export function workspaceFileScreen(
  packageId: string,
  runId: string,
  path: string,
  line: number,
): PanelScreen {
  return {
    key: `file:${runId}:${path}:${line}`,
    title: `${path}:${line}`,
    mono: true,
    body: (
      <WorkspaceFileViewer
        packageId={packageId}
        runId={runId}
        path={path}
        line={line}
      />
    ),
  };
}
