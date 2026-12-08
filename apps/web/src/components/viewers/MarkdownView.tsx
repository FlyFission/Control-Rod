import Markdown, { type Components } from "react-markdown";
import remarkGfm from "remark-gfm";
import { useEffect, useState, type MouseEvent, type ReactNode } from "react";
import type { Options } from "react-markdown";
import { CodeView } from "./CodeView.js";
import { MermaidBlock } from "./MermaidBlock.js";
import { useBrowserPanel } from "../BrowserPanel.js";
import { opensInPanel } from "../../lib/webAddress.js";

/** Only web, mail, and in-page fragment links open; anything else (javascript:, data:) is dropped. */
export function safeHref(href: string | undefined): string | undefined {
  if (!href) return undefined;
  const trimmed = href.trim();
  if (!trimmed) return undefined;
  if (trimmed.startsWith("#")) return trimmed;
  if (!/^(?:https?:|mailto:)/i.test(trimmed)) return undefined;
  try {
    const u = new URL(trimmed, "https://x.invalid/");
    return ["http:", "https:", "mailto:"].includes(u.protocol) && u.host !== "x.invalid" ? trimmed : undefined;
  } catch {
    return undefined;
  }
}

/** Remote http:/https: and protocol-relative images (including WHATWG backslash/tab/newline variants) are blocked to preserve offline/zero-egress posture. */
export function isRemoteImageSrc(src: string | undefined): boolean {
  if (!src) return false;
  const trimmed = src.trim();
  if (!trimmed) return false;
  try {
    const u = new URL(trimmed, "https://x.invalid/");
    return (u.protocol === "http:" || u.protocol === "https:") && u.origin !== "https://x.invalid";
  } catch {
    return false;
  }
}

/**
 * A web link. Inside the app it opens the page in the side panel's browser, beside the work; a
 * modified click (Cmd, Ctrl, Shift, middle) still makes a new tab, and sites known to refuse frames
 * (github.com) go straight to one.
 */
function WebLink({ href, children }: { href: string; children: ReactNode }) {
  const openWeb = useBrowserPanel();
  const onClick = (e: MouseEvent<HTMLAnchorElement>) => {
    if (!openWeb || e.defaultPrevented || e.button !== 0 || e.metaKey || e.ctrlKey || e.shiftKey || e.altKey) return;
    if (!opensInPanel(href)) return;
    e.preventDefault();
    openWeb(href);
  };
  return (
    <a href={href} target="_blank" rel="noreferrer noopener" onClick={onClick}>
      {children}
    </a>
  );
}

type HastNode = { type: string; value?: string; children?: HastNode[] };

/** The plain text under a hast node: what the block shows, without the colouring. */
function hastText(node: HastNode | undefined): string {
  if (!node) return "";
  if (node.type === "text") return node.value ?? "";
  return (node.children ?? []).map(hastText).join("");
}

/** Copies a code block's text; says "Copied" for a moment so the press is seen to work. */
function CopyButton({ text }: { text: string }) {
  const [copied, setCopied] = useState(false);
  useEffect(() => {
    if (!copied) return;
    const t = setTimeout(() => setCopied(false), 1500);
    return () => clearTimeout(t);
  }, [copied]);
  const copy = () => {
    const done = navigator.clipboard?.writeText(text);
    if (done) void done.then(() => setCopied(true), () => {});
  };
  return (
    <button type="button" className="btn small md-copy" aria-label={copied ? "Copied" : "Copy code"} onClick={copy}>
      {copied ? "Copied" : "Copy"}
    </button>
  );
}

/** Alert marker: [!TYPE] must occupy the entire first line of the blockquote. */
const ALERT_RE = /^\[!(note|tip|warning|caution)\][ \t]*(\n|$)/i;
const ALERT_TITLES: Record<string, string> = {
  note: "Note",
  tip: "Tip",
  warning: "Warning",
  caution: "Caution",
};

type AlertNode = { type: string; children?: AlertNode[]; value?: string; data?: Record<string, unknown> };

function walkAlerts(node: AlertNode): void {
  if (!node.children) return;
  for (const child of node.children) {
    if (child.type === "blockquote") applyAlert(child);
    walkAlerts(child);
  }
}

function applyAlert(bq: AlertNode): void {
  const kids = bq.children;
  if (!kids?.length) return;

  const firstP = kids[0];
  if (!firstP || firstP.type !== "paragraph") return;

  const pKids = firstP.children;
  if (!pKids?.length) return;

  const firstTxt = pKids[0];
  if (!firstTxt || firstTxt.type !== "text" || typeof firstTxt.value !== "string") return;

  const m = ALERT_RE.exec(firstTxt.value);
  if (!m) return;

  const type = m[1]!.toLowerCase();

  const existingData: Record<string, unknown> = bq.data ?? {};
  bq.data = { ...existingData, hProperties: { className: ["md-alert", `md-alert-${type}`] } };

  // Strip the marker (and its trailing newline) from the content.
  const remaining = firstTxt.value.slice(m[0].length);

  if (!remaining) {
    if (pKids.length === 1) {
      // Whole first paragraph was just the marker — drop it.
      kids.shift();
    } else {
      pKids.shift();
      // Drop a trailing hard-break that was left dangling.
      if (pKids[0]?.type === "break") pKids.shift();
    }
  } else {
    firstTxt.value = remaining;
  }
}

/** A remark plugin that transforms GitHub-style alert blockquotes into styled callouts. */
function remarkGitHubAlerts() {
  return (tree: unknown) => walkAlerts(tree as AlertNode);
}

const components: Components = {
  a: ({ href, children }) => {
    const safe = safeHref(href);
    if (!safe) return <span>{children}</span>;
    return safe.startsWith("#") ? <a href={safe}>{children}</a> : <WebLink href={safe}>{children}</WebLink>;
  },
  img: ({ src, alt }) => {
    if (isRemoteImageSrc(src)) {
      return (
        <span className="markdown-blocked-image" data-blocked-image="remote">
          {alt ? `[Remote image blocked: ${alt}]` : "[Remote image blocked]"}
        </span>
      );
    }
    if (!src?.trim()) {
      return (
        <span className="markdown-blocked-image" data-blocked-image="invalid">
          {alt ? `[Image unavailable: ${alt}]` : "[Image unavailable]"}
        </span>
      );
    }
    return <img src={src} alt={alt ?? ""} />;
  },
  // Fenced blocks with a language get colours; inline code stays plain.
  code: ({ className, children }) => {
    const lang = /language-([\w+-]+)/.exec(className ?? "")?.[1];
    const text = String(children ?? "").replace(/\n$/, "");
    if (!lang) return <code className={className} dir="ltr">{children}</code>;
    if (lang === "mermaid") return <MermaidBlock source={text} />;
    return <CodeView code={text} lang={lang} numbered={false} />;
  },
  // Blocks drawn by CodeView bring their own <pre>; a block with no language keeps a plain one, so
  // its newlines and indentation survive. Every code block gets a Copy button: agents put commands,
  // paths and values to paste in their own block (FOCUS_WRITING rule 11), so taking one is one press.
  pre: ({ node, children }) => {
    const first = node?.children[0];
    const cls = first?.type === "element" ? first.properties?.className : undefined;
    const langs = Array.isArray(cls) ? cls.map(String).filter((c) => c.startsWith("language-")) : [];
    const block = langs.length > 0 ? <div dir="ltr">{children}</div> : <pre dir="ltr">{children}</pre>;
    // A diagram or formula is drawn, not copied.
    if (langs.some((c) => c === "language-mermaid" || c === "language-math")) return block;
    return (
      <div className="md-code">
        {block}
        <CopyButton text={hastText(first).replace(/\n$/, "")} />
      </div>
    );
  },
  blockquote: ({ node, children }) => {
    const cls = node?.properties?.className;
    const alertType = Array.isArray(cls)
      ? cls.map(String).find((c) => c.startsWith("md-alert-") && c !== "md-alert")?.slice("md-alert-".length)
      : undefined;
    if (alertType) {
      return (
        <div className={`md-alert md-alert-${alertType}`} data-alert={alertType}>
          <p className="md-alert-title">{ALERT_TITLES[alertType] ?? alertType}</p>
          {children}
        </div>
      );
    }
    return <blockquote>{children}</blockquote>;
  },
};

/** Text that may hold math: a `$` (inline `$x$`, a `$$` block) or a ```math block. */
export function mayHaveMath(text: string): boolean {
  return text.includes("$") || /^\s*(```|~~~)\s*math\b/m.test(text);
}

type PluggableList = NonNullable<Options["remarkPlugins"]>;

type MdNode = { type: string; value?: string; children?: MdNode[]; position?: { start: { offset?: number }; end: { offset?: number } } };

/**
 * GitHub's rule for `$…$`: the opening `$` is followed by a non-space, the closing `$` follows a
 * non-space and is not followed by a digit. Without it, "costs $5 and $10" turns into a formula.
 * Inline math that breaks the rule goes back to the text it was written as.
 */
export function remarkStrictInlineMath() {
  return (tree: MdNode, file: { value?: unknown }) => {
    const source = String(file.value ?? "");
    const walk = (node: MdNode) => {
      node.children?.forEach((child, i) => {
        if (child.type !== "inlineMath") return walk(child);
        const start = child.position?.start.offset;
        const end = child.position?.end.offset;
        if (start === undefined || end === undefined) return;
        const written = source.slice(start, end);
        // Only the single-dollar form: `$$x$$` written inline is meant as math.
        if (written.startsWith("$$")) return;
        const inner = written.slice(1, -1);
        const ok = inner.length > 0 && !/^\s/.test(inner) && !/\s$/.test(inner) && !/^\d/.test(source.slice(end, end + 1));
        if (!ok) node.children![i] = { type: "text", value: written };
      });
    };
    walk(tree);
  };
}
type MathPlugins = { remark: PluggableList; rehype: PluggableList };
let mathPlugins: Promise<MathPlugins> | undefined;

/**
 * Math as GitHub writes it (`$x$`, `$$ … $$`, ```math), drawn by KaTeX (MIT). KaTeX, its fonts and
 * its styles load only for a document that may hold math. KaTeX never runs commands that reach out
 * (`trust` stays off), and a formula it cannot read shows as its source in the error colour.
 */
function loadMath(): Promise<MathPlugins> {
  mathPlugins ??= Promise.all([import("remark-math"), import("rehype-katex"), import("katex/dist/katex.min.css")]).then(([math, katex]) => ({
    remark: [math.default, remarkStrictInlineMath],
    rehype: [[katex.default, { throwOnError: false, strict: "ignore", trust: false, output: "htmlAndMathml" }]],
  }));
  return mathPlugins;
}

function useMathPlugins(text: string): MathPlugins | undefined {
  const wanted = mayHaveMath(text);
  const [plugins, setPlugins] = useState<MathPlugins | undefined>(undefined);
  useEffect(() => {
    if (!wanted || plugins) return;
    let live = true;
    loadMath()
      .then((p) => {
        if (live) setPlugins(p);
      })
      .catch(() => undefined); // Without KaTeX the formulas stay as their source text.
    return () => {
      live = false;
    };
  }, [wanted, plugins]);
  return wanted ? plugins : undefined;
}

/**
 * Markdown as GitHub draws it: tables, task lists, strikethrough, autolinks (remark-gfm), Mermaid
 * diagrams in ```mermaid blocks and math. Raw HTML is not rendered.
 */
export function MarkdownView({ text }: { text: string }) {
  const math = useMathPlugins(text);
  return (
    <div className="markdown preview file-markdown" dir="auto">
      <Markdown
        remarkPlugins={[[remarkGfm, { singleTilde: false }], remarkGitHubAlerts, ...(math?.remark ?? [])]}
        rehypePlugins={math?.rehype ?? []}
        components={components}
      >
        {text}
      </Markdown>
    </div>
  );
}
