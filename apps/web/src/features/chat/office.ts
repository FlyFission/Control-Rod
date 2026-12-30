/** Reads the text of Word and Excel files in the browser. Both are zip archives of XML. */

const MAX_PART = 40_000_000;

/** The named parts of a zip archive, unpacked on request. */
export async function openZip(file: Blob): Promise<{ names: string[]; text(name: string): Promise<string | undefined> }> {
  const bytes = new Uint8Array(await file.arrayBuffer());
  const view = new DataView(bytes.buffer);
  // The directory is found from the end, behind a comment of at most 64 KiB.
  let end = bytes.length - 22;
  while (end >= 0 && end > bytes.length - 65_558 && view.getUint32(end, true) !== 0x06054b50) end--;
  if (end < 0 || view.getUint32(end, true) !== 0x06054b50) throw new Error("not a zip archive");
  const parts = new Map<string, { at: number; packed: number; method: number }>();
  let at = view.getUint32(end + 16, true);
  for (let n = view.getUint16(end + 10, true); n > 0; n--) {
    if (view.getUint32(at, true) !== 0x02014b50) throw new Error("damaged archive");
    const name = view.getUint16(at + 28, true);
    parts.set(new TextDecoder().decode(bytes.subarray(at + 46, at + 46 + name)), {
      method: view.getUint16(at + 10, true), packed: view.getUint32(at + 20, true), at: view.getUint32(at + 42, true),
    });
    at += 46 + name + view.getUint16(at + 30, true) + view.getUint16(at + 32, true);
  }
  return {
    names: [...parts.keys()],
    async text(name) {
      const part = parts.get(name);
      if (!part) return undefined;
      const start = part.at + 30 + view.getUint16(part.at + 26, true) + view.getUint16(part.at + 28, true);
      const packed = bytes.subarray(start, start + part.packed);
      if (part.method === 0) return new TextDecoder().decode(packed);
      if (part.method !== 8) throw new Error("unknown compression");
      const reader = new Blob([packed]).stream().pipeThrough(new DecompressionStream("deflate-raw")).getReader();
      const decoder = new TextDecoder();
      let out = "";
      for (;;) {
        const { done, value } = await reader.read();
        if (done) return out + decoder.decode();
        out += decoder.decode(value, { stream: true });
        // A small file can unpack to an enormous one.
        if (out.length > MAX_PART) { await reader.cancel(); throw new Error("too large"); }
      }
    },
  };
}

const xml = (text: string) => new DOMParser().parseFromString(text, "application/xml");
const all = (node: Document | Element, name: string) => [...node.getElementsByTagNameNS("*", name)];
const attr = (node: Element, name: string) =>
  [...node.attributes].find(a => a.localName === name)?.value;

/** Paragraphs in order, headings marked, tables as rows with a bar between cells. */
export async function wordText(file: Blob): Promise<string> {
  const zip = await openZip(file);
  const source = await zip.text("word/document.xml");
  if (source === undefined) throw new Error("not a Word document");
  const body = all(xml(source), "body")[0];
  if (!body) throw new Error("not a Word document");
  const inline = (node: Element): string => [...node.children].map(child => {
    switch (child.localName) {
      case "t": return child.textContent ?? "";
      case "tab": return "\t";
      case "br": case "cr": return "\n";
      // Struck-out words of a tracked change, and the older copy Word keeps beside a drawing.
      case "del": case "moveFrom": case "Fallback": case "pPr": case "rPr": return "";
      default: return inline(child);
    }
  }).join("");
  const blocks = (node: Element): string[] => [...node.children].flatMap(child => {
    if (child.localName === "p") {
      const style = attr(all(child, "pStyle")[0] ?? child, "val") ?? "";
      const level = /^heading\s?([1-6])$/i.exec(style)?.[1];
      const text = inline(child).trimEnd();
      return [(level && text ? "#".repeat(Number(level)) + " " : "") + ((all(child, "numPr").length || /^list(bullet|number)/i.test(style)) && text ? "- " : "") + text];
    }
    if (child.localName === "tbl")
      return [...child.children].filter(r => r.localName === "tr").map(row =>
        "| " + [...row.children].filter(c => c.localName === "tc").map(c => blocks(c).join(" ").trim()).join(" | ") + " |");
    return ["sdt", "sdtContent", "ins", "moveTo", "customXml"].includes(child.localName) ? blocks(child) : [];
  });
  return blocks(body).join("\n").replace(/\n{3,}/g, "\n\n").trim();
}

/** Serial days to a date, as Excel shows them. 1900 is treated as a leap year there. */
function excelDate(serial: number, from1904: boolean): string {
  const day = new Date(Math.round((serial + (from1904 ? 1462 : 0) - 25569) * 86_400_000));
  if (Number.isNaN(day.getTime())) return String(serial);
  const iso = day.toISOString();
  const time = iso.slice(11, 19);
  return serial < 1 ? time : iso.slice(0, 10) + (time === "00:00:00" ? "" : " " + time);
}

/**
 * Every sheet, one line per row, each cell with its address. A calculated cell keeps its formula beside
 * the value that Excel last saved, so a question about the arithmetic can be answered.
 */
export async function sheetText(file: Blob): Promise<string> {
  const zip = await openZip(file);
  const book = await zip.text("xl/workbook.xml");
  if (book === undefined) throw new Error("not an Excel workbook");
  const workbook = xml(book);
  const from1904 = ["1", "true"].includes(attr(all(workbook, "workbookPr")[0] ?? workbook.documentElement, "date1904") ?? "");
  const links = new Map(all(xml(await zip.text("xl/_rels/workbook.xml.rels") ?? "<a/>"), "Relationship").map(r => [attr(r, "Id"), attr(r, "Target") ?? ""]));
  const strings = all(xml(await zip.text("xl/sharedStrings.xml") ?? "<a/>"), "si")
    .map(si => all(si, "t").filter(t => t.parentElement?.localName !== "rPh").map(t => t.textContent ?? "").join(""));
  const styles = xml(await zip.text("xl/styles.xml") ?? "<a/>");
  const formats = new Map(all(styles, "numFmt").map(f => [attr(f, "numFmtId"), attr(f, "formatCode") ?? ""]));
  const dated = all(all(styles, "cellXfs")[0] ?? styles, "xf").map(x => {
    const id = attr(x, "numFmtId");
    const n = Number(id);
    return (n >= 14 && n <= 22) || (n >= 45 && n <= 47) || /[ymdhs]/i.test((formats.get(id) ?? "").replace(/"[^"]*"|\[[^\]]*\]|\\./g, "").replace(/general/i, ""));
  });
  const out: string[] = [];
  for (const sheet of all(workbook, "sheet")) {
    const target = links.get(attr(sheet, "id")) ?? "";
    const text = await zip.text(target.startsWith("/") ? target.slice(1) : "xl/" + target);
    if (text === undefined) continue;
    const state = attr(sheet, "state");
    out.push(`[Sheet: ${attr(sheet, "name") ?? "Sheet"}${state && state !== "visible" ? ", hidden" : ""}]`);
    for (const row of all(xml(text), "row")) {
      const cells = all(row, "c").flatMap(c => {
        const kind = attr(c, "t");
        const raw = all(c, "v")[0]?.textContent ?? "";
        const formula = all(c, "f")[0]?.textContent;
        const value = kind === "s" ? strings[Number(raw)] ?? "" : kind === "inlineStr" ? all(c, "t").map(t => t.textContent ?? "").join("") :
          kind === "b" ? (raw === "1" ? "TRUE" : "FALSE") :
            raw && (!kind || kind === "n") && dated[Number(attr(c, "s") ?? 0)] ? excelDate(Number(raw), from1904) : raw;
        return value || formula ? [`${attr(c, "r") ?? ""}: ${value.replace(/\s*\n\s*/g, " / ")}${formula ? ` (=${formula})` : ""}`] : [];
      });
      if (cells.length) out.push(cells.join(" | "));
    }
    out.push("");
  }
  return out.join("\n").trim();
}
