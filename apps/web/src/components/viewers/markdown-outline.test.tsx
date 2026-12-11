import { act, render, screen, fireEvent } from "@testing-library/react";
import { describe, expect, it, vi, beforeEach } from "vitest";
import { extractHeadings, slugify, MarkdownView } from "./MarkdownView.js";

// jsdom does not implement scrollIntoView; install a no-op so spies work.
beforeEach(() => {
  window.HTMLElement.prototype.scrollIntoView = vi.fn();
});

describe("slugify", () => {
  it("lowercases and replaces spaces with hyphens", () => {
    const seen = new Map<string, number>();
    expect(slugify("Hello World", seen)).toBe("hello-world");
  });

  it("removes characters that are not word characters or hyphens", () => {
    const seen = new Map<string, number>();
    expect(slugify("C++ Features!", seen)).toBe("c-features");
  });

  it("appends a counter on duplicate base slugs", () => {
    const seen = new Map<string, number>();
    expect(slugify("Introduction", seen)).toBe("introduction");
    expect(slugify("Introduction", seen)).toBe("introduction-1");
    expect(slugify("Introduction", seen)).toBe("introduction-2");
  });

  it("strips leading and trailing hyphens", () => {
    const seen = new Map<string, number>();
    expect(slugify("   ---  trim  ---  ", seen)).toBe("trim");
  });
});

describe("extractHeadings", () => {
  it("extracts ATX headings at every level h1–h6", () => {
    const md = "# H1\n## H2\n### H3\n#### H4\n##### H5\n###### H6";
    const h = extractHeadings(md);
    expect(h.map((x) => x.level)).toEqual([1, 2, 3, 4, 5, 6]);
    expect(h.map((x) => x.text)).toEqual(["H1", "H2", "H3", "H4", "H5", "H6"]);
  });

  it("extracts setext headings (=== for h1, --- for h2)", () => {
    const md = "Title\n=====\n\nSubtitle\n--------\n";
    const h = extractHeadings(md);
    expect(h).toHaveLength(2);
    expect(h[0]).toMatchObject({ level: 1, text: "Title" });
    expect(h[1]).toMatchObject({ level: 2, text: "Subtitle" });
  });

  it("strips inline formatting from heading text", () => {
    const md = "## **Bold** and *italic* and `code` and [link](https://x.com)";
    const h = extractHeadings(md);
    expect(h[0]?.text).toBe("Bold and italic and code and link");
  });

  it("produces distinct IDs for duplicate heading text", () => {
    const md = "# Intro\n## Intro\n### Intro";
    const h = extractHeadings(md);
    expect(h.map((x) => x.id)).toEqual(["intro", "intro-1", "intro-2"]);
  });

  it("returns an empty array for a document with no headings", () => {
    expect(extractHeadings("Just a paragraph.\n\nAnother paragraph.")).toEqual([]);
  });

  it("returns an empty array for an empty string", () => {
    expect(extractHeadings("")).toEqual([]);
  });

  it("builds correct IDs reflecting cleaned text", () => {
    const md = "# Using `git` rebase";
    const h = extractHeadings(md);
    expect(h[0]?.id).toBe("using-git-rebase");
    expect(h[0]?.text).toBe("Using git rebase");
  });
});

describe("MarkdownView outline rendering", () => {
  it("renders an outline listing all headings for a document with headings", () => {
    render(<MarkdownView text={"# Alpha\n\ntext\n\n## Beta\n\n### Gamma"} />);
    expect(screen.getByRole("navigation", { name: /outline/i })).toBeTruthy();
    expect(screen.getByRole("link", { name: "Alpha" })).toBeTruthy();
    expect(screen.getByRole("link", { name: "Beta" })).toBeTruthy();
    expect(screen.getByRole("link", { name: "Gamma" })).toBeTruthy();
  });

  it("renders no outline navigation for a document with no headings", () => {
    render(<MarkdownView text={"Just a paragraph with no headings."} />);
    expect(screen.queryByRole("navigation", { name: /outline/i })).toBeNull();
  });

  it("sets aria-current=location on the first heading initially", () => {
    render(<MarkdownView text={"# First\n\n## Second"} />);
    const first = screen.getByRole("link", { name: "First" });
    expect(first.getAttribute("aria-current")).toBe("location");
    const second = screen.getByRole("link", { name: "Second" });
    expect(second.getAttribute("aria-current")).toBeNull();
  });

  it("renders nesting: h3 inside h2 which is inside h1", () => {
    const { container } = render(
      <MarkdownView text={"# Top\n\n## Middle\n\n### Bottom"} />,
    );
    const nav = container.querySelector(".md-ol-nav");
    // Top-level list has one item (h1)
    const topList = nav?.querySelector(".md-ol-list");
    expect(topList?.children).toHaveLength(1);
    // h1 item has a nested list with one item (h2)
    const h1Item = topList?.children[0];
    const nestedList1 = h1Item?.querySelector(".md-ol-nested");
    expect(nestedList1?.children).toHaveLength(1);
    // h2 item has a nested list with one item (h3)
    const h2Item = nestedList1?.children[0];
    const nestedList2 = h2Item?.querySelector(".md-ol-nested");
    expect(nestedList2?.children).toHaveLength(1);
  });

  it("global toggle collapses and expands the whole outline", () => {
    render(<MarkdownView text={"# Alpha\n\n## Beta"} />);
    const toggle = screen.getByRole("button", { name: /outline/i });
    expect(toggle.getAttribute("aria-expanded")).toBe("true");
    expect(screen.queryByRole("navigation", { name: /outline/i })).not.toBeNull();

    fireEvent.click(toggle);
    expect(toggle.getAttribute("aria-expanded")).toBe("false");
    expect(screen.queryByRole("navigation", { name: /outline/i })).toBeNull();

    fireEvent.click(toggle);
    expect(toggle.getAttribute("aria-expanded")).toBe("true");
    expect(screen.queryByRole("navigation", { name: /outline/i })).not.toBeNull();
  });

  it("individual chevron collapses and expands child entries", () => {
    render(<MarkdownView text={"# Parent\n\n## Child"} />);
    // "Child" is visible initially
    expect(screen.getByRole("link", { name: "Child" })).toBeTruthy();

    // The expand/collapse button for "Parent" (which has a child)
    const chevron = screen.getByRole("button", { name: /collapse section/i });
    expect(chevron.getAttribute("aria-expanded")).toBe("true");

    fireEvent.click(chevron);
    expect(chevron.getAttribute("aria-expanded")).toBe("false");
    expect(screen.queryByRole("link", { name: "Child" })).toBeNull();

    fireEvent.click(chevron);
    expect(chevron.getAttribute("aria-expanded")).toBe("true");
    expect(screen.getByRole("link", { name: "Child" })).toBeTruthy();
  });

  it("clicking an outline link calls scrollIntoView on the matching heading and updates aria-current", () => {
    const { container } = render(<MarkdownView text={"# First\n\n## Second"} />);

    // Find the h2 element in the document
    const h2 = container.querySelector("h2[id]") as HTMLElement;
    expect(h2).not.toBeNull();
    const spy = vi.spyOn(h2, "scrollIntoView");

    const secondLink = screen.getByRole("link", { name: "Second" });
    fireEvent.click(secondLink);

    expect(spy).toHaveBeenCalledWith({ behavior: "smooth", block: "start" });
    expect(secondLink.getAttribute("aria-current")).toBe("location");
  });

  it("renders distinct entries for duplicate heading text and each scrolls correctly", () => {
    const { container } = render(
      <MarkdownView text={"# Intro\n\n## Intro\n\n### Intro"} />,
    );
    // Three distinct heading elements with different IDs
    const headings = container.querySelectorAll<HTMLElement>("h1[id],h2[id],h3[id]");
    expect(headings).toHaveLength(3);
    const ids = Array.from(headings).map((h) => h.id);
    expect(ids[0]).toBe("intro");
    expect(ids[1]).toBe("intro-1");
    expect(ids[2]).toBe("intro-2");

    // Three outline links, all readable
    const links = screen.getAllByRole("link", { name: "Intro" });
    expect(links).toHaveLength(3);
  });

  it("rebuilds the outline when the displayed document changes", async () => {
    const { rerender } = render(<MarkdownView text={"# Alpha"} />);
    expect(screen.getByRole("link", { name: "Alpha" })).toBeTruthy();
    expect(screen.queryByRole("link", { name: "Beta" })).toBeNull();

    await act(async () => {
      rerender(<MarkdownView text={"# Beta\n\n## Gamma"} />);
    });

    expect(screen.queryByRole("link", { name: "Alpha" })).toBeNull();
    expect(screen.getByRole("link", { name: "Beta" })).toBeTruthy();
    expect(screen.getByRole("link", { name: "Gamma" })).toBeTruthy();
  });

  it("active heading updates on scroll via the scroll event", () => {
    const { container } = render(
      <MarkdownView text={"# First\n\ntext\n\n# Second"} />,
    );

    const contentEl = container.querySelector(".file-markdown") as HTMLElement;
    const h1s = contentEl.querySelectorAll<HTMLElement>("h1[id]");
    expect(h1s).toHaveLength(2);

    // Mock getBoundingClientRect so the second h1 appears above the fold
    vi.spyOn(h1s[0]!, "getBoundingClientRect").mockReturnValue({
      top: -200,
      bottom: -180,
      left: 0,
      right: 100,
      width: 100,
      height: 20,
      x: 0,
      y: -200,
      toJSON: () => ({}),
    });
    vi.spyOn(h1s[1]!, "getBoundingClientRect").mockReturnValue({
      top: -50,
      bottom: -30,
      left: 0,
      right: 100,
      width: 100,
      height: 20,
      x: 0,
      y: -50,
      toJSON: () => ({}),
    });

    // Fire a scroll event on the window (scroll parent in jsdom since the element has no layout)
    act(() => {
      fireEvent.scroll(window);
    });

    const secondLink = screen.getByRole("link", { name: "Second" });
    expect(secondLink.getAttribute("aria-current")).toBe("location");
  });

  it("renders aria-expanded on individual chevrons for keyboard accessibility", () => {
    render(<MarkdownView text={"# Parent\n\n## Child A\n\n### Grandchild\n\n## Child B"} />);

    // Parent has children so it has a chevron
    const chevrons = screen.getAllByRole("button", { name: /expand|collapse/i });
    // Parent and Child A both have children
    expect(chevrons.length).toBeGreaterThanOrEqual(2);
    for (const chev of chevrons) {
      expect(chev).toHaveProperty("getAttribute");
      expect(["true", "false"]).toContain(chev.getAttribute("aria-expanded"));
    }
  });

  it("headings in the rendered document receive IDs matching the outline hrefs", () => {
    const { container } = render(
      <MarkdownView text={"# Getting Started\n\n## Installation\n\n## Configuration"} />,
    );

    const links = container.querySelectorAll<HTMLAnchorElement>(".md-ol-link");
    for (const link of links) {
      const href = link.getAttribute("href") ?? "";
      const id = href.slice(1); // remove leading #
      const target = container.querySelector(`[id="${id}"]`);
      expect(target).not.toBeNull();
    }
  });
});
