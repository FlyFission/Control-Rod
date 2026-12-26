import { useEffect, useId, useRef, useState } from "react";
import { CodeView } from "./CodeView.js";

/** Past this, a diagram is shown as its source: laying out a huge one would stall the page. */
export const MAX_DIAGRAM_CHARS = 50_000;

/** A CSS custom property as the page draws it now, or the fallback when it is not set. */
function token(el: Element, name: string, fallback: string): string {
  return getComputedStyle(el).getPropertyValue(name).trim() || fallback;
}

let queue: Promise<unknown> = Promise.resolve();

/**
 * Draws one diagram. Mermaid (MIT) loads only when a document has a diagram in it. It keeps one
 * global configuration, so drawings take turns. `securityLevel: "strict"` sanitises the SVG (no
 * scripts, no click handlers, labels as text), and the colours come from the app's own tokens so a
 * diagram matches the theme around it.
 */
export async function renderDiagram(id: string, source: string, host: Element): Promise<string> {
  const run = queue.then(async () => {
    const { default: mermaid } = await import("mermaid");
    mermaid.initialize({
      startOnLoad: false,
      securityLevel: "strict",
      theme: "base",
      fontFamily: token(host, "--sans", "system-ui, sans-serif"),
      themeVariables: {
        background: token(host, "--surface", "#ffffff"),
        primaryColor: token(host, "--panel", "#f4f4f5"),
        primaryTextColor: token(host, "--text", "#111111"),
        primaryBorderColor: token(host, "--line-2", "#888888"),
        secondaryColor: token(host, "--surface", "#ffffff"),
        tertiaryColor: token(host, "--ground", "#fafafa"),
        lineColor: token(host, "--text-2", "#444444"),
        textColor: token(host, "--text", "#111111"),
        noteBkgColor: token(host, "--panel", "#f4f4f5"),
        noteTextColor: token(host, "--text", "#111111"),
      },
    });
    const { svg } = await mermaid.render(id, source);
    return svg;
  });
  queue = run.catch(() => undefined);
  return run;
}

/**
 * A ```mermaid block drawn as a diagram, with its source one click away. A diagram that does not
 * parse shows its source and one plain line saying so, never Mermaid's own error graphic.
 */
export function MermaidBlock({ source }: { source: string }) {
  const host = useRef<HTMLDivElement>(null);
  const id = `mermaid-${useId().replace(/[^A-Za-z0-9_-]/g, "")}`;
  const [svg, setSvg] = useState<string | undefined>(undefined);
  const [failed, setFailed] = useState(false);
  const tooBig = source.length > MAX_DIAGRAM_CHARS;

  useEffect(() => {
    setSvg(undefined);
    setFailed(false);
    if (tooBig || !host.current) return;
    let live = true;
    renderDiagram(id, source, host.current)
      .then((out) => {
        if (live) setSvg(out);
      })
      .catch(() => {
        // Mermaid leaves its error drawing in the page under the id: take it away.
        document.getElementById(`d${id}`)?.remove();
        if (live) setFailed(true);
      });
    return () => {
      live = false;
    };
  }, [id, source, tooBig]);

  if (tooBig || failed) {
    return (
      <figure className="md-diagram md-diagram-failed">
        <figcaption className="small muted">
          {tooBig ? "This diagram is too large to draw here. Its source:" : "This diagram could not be drawn. Its source:"}
        </figcaption>
        <CodeView code={source} lang="mermaid" numbered={false} />
      </figure>
    );
  }
  return (
    <figure className="md-diagram" ref={host}>
      {svg ? (
        // Mermaid's strict mode sanitises this SVG (DOMPurify): no scripts or event handlers survive.
        <div className="md-diagram-svg" role="img" aria-label="Diagram" dangerouslySetInnerHTML={{ __html: svg }} />
      ) : (
        <p className="small muted" role="status">
          Drawing the diagram…
        </p>
      )}
      <details className="md-diagram-source small">
        <summary>Diagram source</summary>
        <pre dir="ltr">{source}</pre>
      </details>
    </figure>
  );
}
