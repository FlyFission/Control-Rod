import { render, screen, waitFor } from "@testing-library/react";
import { describe, expect, it, vi } from "vitest";
import { MarkdownView, mayHaveMath } from "./MarkdownView.js";

// Mermaid needs a real layout engine; the test checks what the viewer does with its answer.
const renderMock = vi.fn(async (_id: string, source: string) => {
  if (source.includes("broken")) throw new Error("Parse error on line 1");
  return { svg: `<svg data-test="diagram"><text>${source.split("\n")[1]?.trim() ?? ""}</text></svg>` };
});
vi.mock("mermaid", () => ({ default: { initialize: vi.fn(), render: renderMock } }));

describe("MarkdownView diagrams", () => {
  it("draws a mermaid block as a diagram and keeps its source one click away", async () => {
    const { container } = render(<MarkdownView text={"Before\n\n```mermaid\ngraph TD\n  A-->B\n```\n"} />);
    await waitFor(() => expect(container.querySelector("svg[data-test='diagram']")).not.toBeNull());
    expect(screen.getByRole("img", { name: "Diagram" })).toBeTruthy();
    expect(screen.getByText("Diagram source")).toBeTruthy();
    expect(renderMock).toHaveBeenCalledWith(expect.stringMatching(/^mermaid-/), "graph TD\n  A-->B");
  });

  it("shows the source and one plain line when a diagram does not parse", async () => {
    render(<MarkdownView text={"```mermaid\nbroken diagram\n```\n"} />);
    expect(await screen.findByText("This diagram could not be drawn. Its source:")).toBeTruthy();
  });

  it("leaves other code blocks to the code viewer", () => {
    renderMock.mockClear();
    render(<MarkdownView text={"```ts\nconst a = 1;\n```\n"} />);
    expect(renderMock).not.toHaveBeenCalled();
  });
});

describe("MarkdownView math", () => {
  it("loads math only for text that may hold it", () => {
    expect(mayHaveMath("No formulas here.")).toBe(false);
    expect(mayHaveMath("Energy $E = mc^2$.")).toBe(true);
    expect(mayHaveMath("```math\nx^2\n```")).toBe(true);
  });

  it("draws inline and block math with KaTeX", async () => {
    const { container } = render(<MarkdownView text={"Inline $a^2 + b^2 = c^2$ here.\n\n$$\n\\int_0^1 x\\,dx\n$$\n"} />);
    await waitFor(() => expect(container.querySelectorAll(".katex").length).toBe(2));
    expect(container.querySelector(".katex-display")).not.toBeNull();
  });

  it("shows a formula KaTeX cannot read as its source, not an error page", async () => {
    const { container } = render(<MarkdownView text={"Bad $\\frac{1}{$ formula."} />);
    await waitFor(() => expect(container.querySelector(".katex-error, .katex")).not.toBeNull());
    expect(container.textContent).toContain("formula.");
  });

  it("keeps prices as plain text", async () => {
    const { container } = render(<MarkdownView text={"It costs $5 and $10 a month."} />);
    await new Promise((r) => setTimeout(r, 50));
    expect(container.textContent).toContain("It costs $5 and $10 a month.");
  });
});
