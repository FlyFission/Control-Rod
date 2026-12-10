import { fireEvent, render, screen } from "@testing-library/react";
import { describe, expect, it } from "vitest";
import { isRemoteImageSrc, MarkdownView, safeHref } from "./MarkdownView.js";

describe("MarkdownView GitHub alerts", () => {
  it("renders [!NOTE] as a callout with class md-alert-note and title Note", () => {
    const { container } = render(<MarkdownView text={"> [!NOTE]\n> This is a note."} />);
    const alert = container.querySelector(".md-alert-note");
    expect(alert).not.toBeNull();
    expect(alert?.getAttribute("data-alert")).toBe("note");
    expect(container.querySelector(".md-alert-title")?.textContent).toBe("Note");
    expect(container.querySelector(".md-alert")?.tagName).toBe("DIV");
  });

  it("renders [!TIP] as a callout with class md-alert-tip and title Tip", () => {
    const { container } = render(<MarkdownView text={"> [!TIP]\n> A helpful tip."} />);
    const alert = container.querySelector(".md-alert-tip");
    expect(alert).not.toBeNull();
    expect(alert?.getAttribute("data-alert")).toBe("tip");
    expect(container.querySelector(".md-alert-title")?.textContent).toBe("Tip");
  });

  it("renders [!WARNING] as a callout with class md-alert-warning and title Warning", () => {
    const { container } = render(<MarkdownView text={"> [!WARNING]\n> Pay attention."} />);
    const alert = container.querySelector(".md-alert-warning");
    expect(alert).not.toBeNull();
    expect(alert?.getAttribute("data-alert")).toBe("warning");
    expect(container.querySelector(".md-alert-title")?.textContent).toBe("Warning");
  });

  it("renders [!CAUTION] as a callout with class md-alert-caution and title Caution", () => {
    const { container } = render(<MarkdownView text={"> [!CAUTION]\n> Be careful."} />);
    const alert = container.querySelector(".md-alert-caution");
    expect(alert).not.toBeNull();
    expect(alert?.getAttribute("data-alert")).toBe("caution");
    expect(container.querySelector(".md-alert-title")?.textContent).toBe("Caution");
  });

  it("does not include the marker text [!NOTE] in the callout body", () => {
    const { container } = render(<MarkdownView text={"> [!NOTE]\n> Visible content only."} />);
    expect(container.textContent).not.toContain("[!NOTE]");
    expect(container.textContent).toContain("Visible content only");
  });

  it("renders multi-paragraph content, inline formatting, lists and code inside a callout", () => {
    const md = [
      "> [!NOTE]",
      "> First paragraph with **bold**.",
      ">",
      "> Second paragraph.",
      ">",
      "> - item one",
      "> - item two",
      ">",
      "> ```js",
      "> const x = 1;",
      "> ```",
    ].join("\n");
    const { container } = render(<MarkdownView text={md} />);
    expect(container.querySelector(".md-alert-note")).not.toBeNull();
    expect(container.textContent).not.toContain("[!NOTE]");
    expect(container.querySelector("strong")?.textContent).toBe("bold");
    expect(container.querySelectorAll("li")).toHaveLength(2);
  });

  it("matches markers case-insensitively: [!note], [!Note], [!WARNING] all work", () => {
    const { container: c1 } = render(<MarkdownView text={"> [!note]\n> lowercase"} />);
    expect(c1.querySelector(".md-alert-note")).not.toBeNull();
    expect(c1.textContent).not.toContain("[!note]");

    const { container: c2 } = render(<MarkdownView text={"> [!Warning]\n> mixed case"} />);
    expect(c2.querySelector(".md-alert-warning")).not.toBeNull();

    const { container: c3 } = render(<MarkdownView text={"> [!CAUTION]\n> all caps"} />);
    expect(c3.querySelector(".md-alert-caution")).not.toBeNull();
  });

  it("renders a plain blockquote for ordinary text with no marker", () => {
    const { container } = render(<MarkdownView text={"> Ordinary blockquote."} />);
    expect(container.querySelector("blockquote")).not.toBeNull();
    expect(container.querySelector(".md-alert")).toBeNull();
  });

  it("renders a plain blockquote for an unknown marker [!FOO]", () => {
    const { container } = render(<MarkdownView text={"> [!FOO]\n> Unknown."} />);
    expect(container.querySelector("blockquote")).not.toBeNull();
    expect(container.querySelector(".md-alert")).toBeNull();
    expect(container.textContent).toContain("[!FOO]");
  });

  it("renders a plain blockquote when the marker is not on the first line", () => {
    const { container } = render(<MarkdownView text={"> Some text\n>\n> [!NOTE]\n> after a gap"} />);
    expect(container.querySelector("blockquote")).not.toBeNull();
    expect(container.querySelector(".md-alert")).toBeNull();
  });

  it("sanitizes script content inside an alert the same as in a plain blockquote", () => {
    const dangerous = '> [!WARNING]\n> <script>alert(1)</script> safe text';
    const plain = '> <script>alert(1)</script> safe text';
    const { container: ac } = render(<MarkdownView text={dangerous} />);
    const { container: pc } = render(<MarkdownView text={plain} />);
    // Neither renders a script tag
    expect(ac.querySelector("script")).toBeNull();
    expect(pc.querySelector("script")).toBeNull();
    // The safe text is still visible in the alert
    expect(ac.textContent).toContain("safe text");
  });

  it("sanitizes event-handler attributes inside alert content the same way as a plain blockquote", () => {
    // react-markdown does not render raw HTML; it emits the markup as text.
    // Verify this holds inside an alert (the callout wrapper does not change the behaviour).
    const alertMd = '> [!NOTE]\n> <img src=x onerror="alert(1)"> injected';
    const plainMd = '> <img src=x onerror="alert(1)"> injected';
    const { container: ac } = render(<MarkdownView text={alertMd} />);
    const { container: pc } = render(<MarkdownView text={plainMd} />);
    // No <img> element is created in either case — the onerror handler never fires.
    expect(ac.querySelector("img")).toBeNull();
    expect(pc.querySelector("img")).toBeNull();
    // The alert is still present and the safe text is visible.
    expect(ac.querySelector(".md-alert-note")).not.toBeNull();
    expect(ac.textContent).toContain("injected");
  });
});

describe("MarkdownView hygiene (C-006)", () => {
  it("sets dir=auto on the markdown container and dir=ltr on code and pre elements", () => {
    const { container } = render(
      <MarkdownView
        text={"مرحبا `const x = 1`\n\n```\nplain block\n```\n\n```ts\nconst y = 2;\n```"}
      />,
    );
    const root = container.querySelector(".file-markdown");
    expect(root?.getAttribute("dir")).toBe("auto");

    const inlineCode = container.querySelector("p code");
    expect(inlineCode?.getAttribute("dir")).toBe("ltr");

    const plainPre = container.querySelector("pre");
    expect(plainPre?.getAttribute("dir")).toBe("ltr");

    const colouredWrapper = container.querySelector("div[dir='ltr']");
    expect(colouredWrapper).not.toBeNull();
  });

  it("disables single-tilde strikethrough while keeping double-tilde strikethrough", () => {
    const { container } = render(
      <MarkdownView text={"Range 5~7U and ~approx~ stay literal, while ~~removed~~ is struck."} />,
    );
    const dels = container.querySelectorAll("del");
    expect(dels).toHaveLength(1);
    expect(dels[0]?.textContent).toBe("removed");
    expect(container.textContent).toContain("5~7U");
    expect(container.textContent).toContain("~approx~");
  });

  it("blocks remote http/https and protocol-relative images with an offline-safe text placeholder", () => {
    const { container } = render(
      <MarkdownView
        text={[
          "![Diagram](https://evil.example.com/tracker.png)",
          "![HTTP pixel](http://tracker.invalid/p.gif)",
          "![](https://cdn.example.com/no-alt.jpg)",
          "![Proto-relative](//cdn.example.com/rel.png)",
        ].join("\n\n")}
      />,
    );
    expect(container.querySelectorAll("img")).toHaveLength(0);
    const placeholders = container.querySelectorAll("[data-blocked-image='remote']");
    expect(placeholders).toHaveLength(4);
    expect(screen.getByText("[Remote image blocked: Diagram]")).toBeTruthy();
    expect(screen.getByText("[Remote image blocked: HTTP pixel]")).toBeTruthy();
    expect(screen.getByText("[Remote image blocked]")).toBeTruthy();
    expect(screen.getByText("[Remote image blocked: Proto-relative]")).toBeTruthy();
  });

  it("allows local/relative images while classifying remote image sources accurately", () => {
    expect(isRemoteImageSrc("https://example.com/a.png")).toBe(true);
    expect(isRemoteImageSrc("http://example.com/a.png")).toBe(true);
    expect(isRemoteImageSrc("HTTPS://EXAMPLE.COM/a.png")).toBe(true);
    expect(isRemoteImageSrc("//example.com/a.png")).toBe(true);
    expect(isRemoteImageSrc("\\\\evil.com/pixel.png")).toBe(true);
    expect(isRemoteImageSrc("/\n/evil.com/pixel.png")).toBe(true);
    expect(isRemoteImageSrc("/packages/1/outputs/chart.png")).toBe(false);
    expect(isRemoteImageSrc("./diagram.svg")).toBe(false);
    expect(isRemoteImageSrc(undefined)).toBe(false);

    const { container } = render(<MarkdownView text={"![Local chart](/packages/1/outputs/chart.png)"} />);
    const img = container.querySelector("img");
    expect(img).not.toBeNull();
    expect(img?.getAttribute("src")).toBe("/packages/1/outputs/chart.png");
    expect(img?.getAttribute("alt")).toBe("Local chart");
  });

  it("restricts link href schemes to http:, https:, mailto:, and # fragments", () => {
    expect(safeHref("https://example.com/doc")).toBe("https://example.com/doc");
    expect(safeHref("http://example.com/doc")).toBe("http://example.com/doc");
    expect(safeHref("mailto:ops@example.com")).toBe("mailto:ops@example.com");
    expect(safeHref("#section-1")).toBe("#section-1");

    expect(safeHref("javascript:alert(1)")).toBeUndefined();
    expect(safeHref("  JAVASCRIPT:alert(1)")).toBeUndefined();
    expect(safeHref("data:text/html,<script>alert(1)</script>")).toBeUndefined();
    expect(safeHref("vbscript:msgbox(1)")).toBeUndefined();
    expect(safeHref("file:///etc/passwd")).toBeUndefined();
    expect(safeHref("//evil.example.com/phish")).toBeUndefined();
    expect(safeHref("relative/path.md")).toBeUndefined();

    const { container } = render(
      <MarkdownView
        text={[
          "[js](javascript:alert(1))",
          "[data](data:text/html,hi)",
          "[web](https://example.com)",
          "[mail](mailto:a@b.c)",
          "[anchor](#top)",
        ].join(" ")}
      />,
    );
    expect(screen.queryByRole("link", { name: "js" })).toBeNull();
    expect(screen.queryByRole("link", { name: "data" })).toBeNull();
    expect(screen.getByText("js").tagName).toBe("SPAN");
    expect(screen.getByText("data").tagName).toBe("SPAN");

    expect(screen.getByRole("link", { name: "web" }).getAttribute("href")).toBe("https://example.com");
    expect(screen.getByRole("link", { name: "mail" }).getAttribute("href")).toBe("mailto:a@b.c");
    expect(screen.getByRole("link", { name: "anchor" }).getAttribute("href")).toBe("#top");
    expect(container.querySelectorAll("a")).toHaveLength(3);
  });
});

describe("MarkdownView code blocks (Focus rule 11: anything to copy is one press)", () => {
  it("gives fenced blocks a Copy button that copies the block's text, and leaves inline code alone", async () => {
    const writes: string[] = [];
    Object.defineProperty(navigator, "clipboard", {
      configurable: true,
      value: { writeText: (t: string) => (writes.push(t), Promise.resolve()) },
    });
    render(<MarkdownView text={"Run `this` inline.\n\n```\ncontrolrod update\n```\n\n```ts\nconst y = 2;\n```"} />);
    const buttons = screen.getAllByRole("button", { name: "Copy code" });
    expect(buttons).toHaveLength(2);
    fireEvent.click(buttons[0]!);
    fireEvent.click(buttons[1]!);
    expect(writes).toEqual(["controlrod update", "const y = 2;"]);
    expect(await screen.findAllByRole("button", { name: "Copied" })).toHaveLength(2);
  });

  it("does not offer Copy on a diagram", () => {
    render(<MarkdownView text={"```mermaid\ngraph TD; A-->B\n```"} />);
    expect(screen.queryByRole("button", { name: "Copy code" })).toBeNull();
  });
});
