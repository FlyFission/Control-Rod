import Markdown, { type Components } from "react-markdown";
import remarkGfm from "remark-gfm";
import type { MouseEvent, ReactNode } from "react";
import { CodeView } from "./CodeView.js";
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
    return <CodeView code={text} lang={lang} numbered={false} />;
  },
  // Blocks drawn by CodeView bring their own <pre>; a block with no language keeps a plain one, so
  // its newlines and indentation survive.
  pre: ({ node, children }) => {
    const first = node?.children[0];
    const cls = first?.type === "element" ? first.properties?.className : undefined;
    const coloured = Array.isArray(cls) && cls.some((c) => String(c).startsWith("language-"));
    return coloured ? <div dir="ltr">{children}</div> : <pre dir="ltr">{children}</pre>;
  },
};

/** Markdown as GitHub draws it: tables, task lists, strikethrough, autolinks (remark-gfm). Raw HTML is not rendered. */
export function MarkdownView({ text }: { text: string }) {
  return (
    <div className="markdown preview file-markdown" dir="auto">
      <Markdown remarkPlugins={[[remarkGfm, { singleTilde: false }]]} components={components}>
        {text}
      </Markdown>
    </div>
  );
}
