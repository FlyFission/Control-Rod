import { describe, expect, it } from "vitest";
import { escapeHtmlAttribute, parseMapTileUrl, withMapTileMeta } from "../src/mapTile.js";

describe("parseMapTileUrl", () => {
  it("accepts https and local http templates and builds the CSP source", () => {
    expect(parseMapTileUrl("https://tiles.example.org/{z}/{x}/{y}.png").source?.cspSource).toBe("https://tiles.example.org");
    expect(parseMapTileUrl("https://{s}.tiles.example.org:8443/{z}/{x}/{y}.png").source?.cspSource).toBe("https://*.tiles.example.org:8443");
    expect(parseMapTileUrl("http://localhost:8080/{z}/{x}/{y}.png").source?.cspSource).toBe("http://localhost:8080");
    expect(parseMapTileUrl("http://127.0.0.1/{z}/{x}/{y}.png").source?.cspSource).toBe("http://127.0.0.1");
  });

  it("treats an empty or blank value as unset, not invalid", () => {
    for (const v of [undefined, "", "   "]) expect(parseMapTileUrl(v)).toEqual({ invalid: false });
  });

  it("refuses anything that could change the policy, the header or the page", () => {
    for (const bad of [
      "https://a.com;sandbox/{z}/{x}/{y}",
      "https://a.com,default-src/{z}/{x}/{y}",
      "https://a.com'/{z}/{x}/{y}",
      "https://*.a.com/{z}/{x}/{y}",
      "https://a{s}.com/{z}/{x}/{y}",
      "https://{s}.com/{z}/{x}/{y}",
      "https://a.com/{z}/{x}/{y}\nx",
      "https://a.com/{z}/\t{x}/{y}",
      "https://a.com/{z}/{x}/{y}\"",
      "https://a.com/{z}/{x}/{y}<",
      "https://a.com/{z}/{x}/{y}`",
      "https://-a.com/{z}/{x}/{y}",
      "https://a.com:99999/{z}/{x}/{y}",
      "http://{s}.localhost/{z}/{x}/{y}",
      "http://tiles.example.org/{z}/{x}/{y}",
      "ftp://tiles.example.org/{z}/{x}/{y}",
      "https://tiles.example.org/{z}/{x}",
    ]) expect(parseMapTileUrl(bad), JSON.stringify(bad)).toEqual({ invalid: true });
  });
});

describe("withMapTileMeta", () => {
  it("escapes the value and puts the tag in the head", () => {
    expect(escapeHtmlAttribute(`a&b"c'd<e>`)).toBe("a&amp;b&quot;c&#39;d&lt;e&gt;");
    const html = withMapTileMeta("<html><head></head></html>", { template: "https://a.com/{z}/{x}/{y}?q=1&r=2", cspSource: "https://a.com" });
    expect(html).toContain('content="https://a.com/{z}/{x}/{y}?q=1&amp;r=2">\n</head>');
  });
});
