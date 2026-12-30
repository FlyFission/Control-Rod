import type { Picture, Source, TurnFile } from "./client.js";
import { chat } from "./client.js";

/** What one question can carry. The server holds to the same limits. */
export const MAX_FILES = 6;
export const MAX_TEXT = 400_000;
const MAX_PICTURE = 1_500_000;
/** Longest side of a picture as sent. Small print in a full-screen capture stays readable. */
const LONG_SIDE = 2000;

export type Attached = { sources: Source[]; pictures: Picture[] };
/** A problem the person can fix, in words for them. */
class Unreadable extends Error {}
class NoRoom extends Error {}

export const pictureUrl = (p: Picture) => `data:${p.type};base64,${p.data}`;

/** Reads chosen, dropped or pasted files, adding them to what is there. Nothing leaves this computer here. */
export async function attach(files: File[], have: Attached): Promise<{ next: Attached; problems: string[] }> {
  let next = have;
  const problems: string[] = [];
  const left: string[] = [];
  const isPicture = (f: File) => f.type.startsWith("image/");
  // Pictures someone chose take their places before drawings found inside a PDF do.
  for (const file of files.toSorted((a, b) => Number(isPicture(b)) - Number(isPicture(a)))) {
    try {
      const got = await read(file, MAX_FILES - next.pictures.length);
      const all = { sources: [...next.sources, ...got.sources], pictures: [...next.pictures, ...got.pictures] };
      if (all.sources.length > MAX_FILES || all.pictures.length > MAX_FILES)
        throw new NoRoom();
      if (all.sources.reduce((n, s) => n + s.text.length, 0) > MAX_TEXT)
        throw new Unreadable(`${file.name} is too long to add. A question can carry about 200 pages of text. Attach only the pages that matter.`);
      if (all.sources.length > 1 && all.sources.some(s => /\.tsv$/i.test(s.title)))
        throw new Unreadable("A TSV table is looked up by itself. Remove the other files first.");
      next = all;
      if (got.note) problems.push(got.note);
    } catch (error) {
      if (error instanceof NoRoom) left.push(file.name || "A file");
      else problems.push(error instanceof Unreadable ? error.message : `${file.name || "That file"} could not be read. Save it again or paste its text.`);
    }
  }
  if (left.length) problems.push(`${left.length === 1 ? left[0] + " was" : left.length + " files were"} not added. A question can carry ${MAX_FILES} files and ${MAX_FILES} pictures.`);
  return { next, problems };
}

/** Takes pictures away. A document whose page was among them no longer says the page is attached. */
export function without(have: Attached, gone: Picture[]): Attached {
  return {
    pictures: have.pictures.filter(p => !gone.includes(p)),
    sources: have.sources.map(s => gone.reduce((source, p) => {
      if (!p.title.startsWith(s.title + ", page ")) return source;
      const n = p.title.slice(s.title.length + 7);
      return { ...source, text: source.text.replace(`[Page ${n}, attached as a picture]`, `[Page ${n}, ${NOT_SENT}]`) };
    }, s)),
  };
}

const tidy = (name: string) => name.replace(/[\p{Cc}\p{Cs}]/gu, " ").trim().slice(0, 120);

async function read(file: File, room: number): Promise<Attached & { note?: string }> {
  if (!file.size) throw new Unreadable(`${file.name || "That file"} is empty.`);
  if (file.size > 100_000_000) throw new Unreadable(`${file.name} is over 100 MB. Attach a smaller file.`);
  const ending = /\.([a-z0-9]+)$/i.exec(file.name)?.[1]?.toLowerCase() ?? "";
  const title = tidy(file.name) || "Pasted file";
  if (file.type === "image/svg+xml" || ending === "svg") return words(title, await file.text());
  if (file.type.startsWith("image/") || ["heic", "heif"].includes(ending)) {
    if (room < 1) throw new NoRoom();
    // Browsers call every pasted screenshot image.png.
    const named = /^image\.png$/i.test(title) ? `Screenshot ${MAX_FILES - room + 1}.png` : title;
    return { sources: [], pictures: [await picture(file, named)] };
  }
  if (ending === "pdf" || file.type === "application/pdf") return pdf(file, title, room);
  if (["docx", "docm"].includes(ending)) return words(title, await (await import("./office.js")).wordText(file));
  if (["xlsx", "xlsm"].includes(ending)) return words(title, await (await import("./office.js")).sheetText(file));
  if (["doc", "xls", "ppt"].includes(ending)) throw new Unreadable(`${title} is in an older Office format. Save it as .${ending}x or PDF, then attach it.`);
  if (["pptx", "pages", "numbers", "key"].includes(ending)) throw new Unreadable(`Save ${title} as a PDF, then attach it.`);
  let text: string;
  try {
    text = new TextDecoder("utf-8", { fatal: true }).decode(await file.arrayBuffer());
  } catch {
    throw new Unreadable(`${title} is not a kind of file Chat can read. Attach a PDF, Word, Excel, text or picture file.`);
  }
  return words(title, text);
}

function words(title: string, raw: string): Attached {
  const text = raw.replace(/\p{Cs}/gu, "\ufffd");
  if (text.includes("\0")) throw new Unreadable(`${title} is not a kind of file Chat can read. Attach a PDF, Word, Excel, text or picture file.`);
  if (!text.trim()) throw new Unreadable(`${title} has no text in it.`);
  return { sources: [{ title, text }], pictures: [] };
}

const base64 = (blob: Blob) => new Promise<string>((resolve, reject) => {
  const reader = new FileReader();
  reader.onload = () => resolve(String(reader.result).split(",")[1] ?? "");
  reader.onerror = () => reject(reader.error ?? new Error("unreadable"));
  reader.readAsDataURL(blob);
});

/** Draws at a size assistants read well. Drawing also drops where and when a photo was taken. */
async function picture(from: Blob | HTMLCanvasElement, title: string): Promise<Picture> {
  const bitmap = from instanceof HTMLCanvasElement ? from : await createImageBitmap(from, { imageOrientation: "from-image" }).catch(() => {
    throw new Unreadable(`This browser cannot open ${title}. Save it as JPEG or PNG, then attach it.`);
  });
  for (const side of [LONG_SIDE, 1400, 1000]) {
    const scale = Math.min(1, side / Math.max(bitmap.width, bitmap.height));
    const canvas = document.createElement("canvas");
    canvas.width = Math.max(1, Math.round(bitmap.width * scale));
    canvas.height = Math.max(1, Math.round(bitmap.height * scale));
    const pen = canvas.getContext("2d")!;
    // JPEG has no see-through parts. White reads best behind a diagram.
    pen.fillStyle = "#fff";
    pen.fillRect(0, 0, canvas.width, canvas.height);
    pen.drawImage(bitmap, 0, 0, canvas.width, canvas.height);
    // PNG keeps screen text sharp. A photo is far smaller as JPEG.
    for (const type of ["image/png", "image/jpeg"] as const) {
      const blob = await new Promise<Blob | null>(done => canvas.toBlob(done, type, 0.88));
      if (blob?.type === type && blob.size <= MAX_PICTURE) return { title, type, data: await base64(blob) };
    }
  }
  throw new Unreadable(`${title} is too large to send. Attach a smaller copy.`);
}

const NOT_SENT = "with a drawing or picture that was not attached";

type Page = Awaited<ReturnType<Awaited<ReturnType<typeof import("react-pdf")["pdfjs"]["getDocument"]>["promise"]>["getPage"]>>;
type Ops = typeof import("react-pdf")["pdfjs"]["OPS"];
/** How much a page shows that its text leaves out: a picture of some size, or a drawing made of lines. Zero for
 * none. Rules, tables, bullets and rounded boxes are how a page of text looks, so they do not count. */
async function drawnOn(page: Page, ops: Ops, text: string): Promise<number> {
  const { fnArray, argsArray } = await page.getOperatorList();
  const [left = 0, top = 0, right = 0, bottom = 0] = page.view;
  const whole = Math.abs((right - left) * (bottom - top));
  // Only the size matters, so where things sit on the page is left out.
  let now = [1, 0, 0, 1];
  const saved: number[][] = [];
  const by = ([a = 1, b = 0, c = 0, d = 1]: ArrayLike<number> & Iterable<number>) => {
    const [e, f, g, h] = now as [number, number, number, number];
    now = [e * a + g * b, f * a + h * b, e * c + g * d, f * c + h * d];
  };
  let pictures = 0;
  let lines = 0;
  for (const [i, op] of fnArray.entries()) {
    const args = argsArray[i];
    if (op === ops.save) saved.push(now);
    else if (op === ops.restore || op === ops.paintFormXObjectEnd) now = saved.pop() ?? now;
    else if (op === ops.transform) by(args);
    else if (op === ops.paintFormXObjectBegin) {
      saved.push(now);
      if (args[0]) by(args[0]);
    } else if (op === ops.paintImageXObject || op === ops.paintInlineImageXObject || op === ops.paintImageMaskXObject)
      pictures += Math.abs(now[0]! * now[3]! - now[1]! * now[2]!);
    else if (op === ops.constructPath && args[0] !== ops.endPath && args[1]?.[0]) {
      const path = args[1][0] as Float32Array;
      let x = 0;
      let y = 0;
      let [straight, slanted, curved] = [0, 0, 0];
      for (let at = 0; at < path.length;) {
        // Move, line, curve, short curve and close, each followed by its points.
        const kind = path[at]!;
        const size = [2, 2, 6, 4, 0][kind];
        if (size === undefined) break;
        const [u, v] = [path[at + size - 1]!, path[at + size]!];
        if (kind === 2 || kind === 3) curved++;
        else if (kind === 1) Math.abs(u - x) > 0.5 && Math.abs(v - y) > 0.5 ? slanted++ : straight++;
        if (size) [x, y] = [u, v];
        at += size + 1;
      }
      const [x0, y0, x1, y1] = (args[2] ?? []) as ArrayLike<number> & Iterable<number>;
      const across = Math.max(Math.abs(x1! - x0!), Math.abs(y1! - y0!)) * Math.sqrt(Math.abs(now[0]! * now[3]! - now[1]! * now[2]!));
      const bullet = !slanted && across < 9;
      const box = !slanted && straight > 0 && curved % 4 === 0;
      if (!bullet && !box) lines += slanted + curved;
    }
  }
  const shown = pictures / whole;
  return (shown >= 0.04 ? shown * 100 : 0) + (lines >= (text.length < 600 ? 4 : 12) ? lines : 0);
}

/** Text page by page. Pages with a scan, a picture or a drawing also go along as pictures, while there is room. */
async function pdf(file: File, title: string, room: number): Promise<Attached & { note?: string }> {
  const [{ pdfjs }, worker] = await Promise.all([import("react-pdf"), import("pdfjs-dist/build/pdf.worker.min.mjs?url")]);
  pdfjs.GlobalWorkerOptions.workerSrc = worker.default;
  const task = pdfjs.getDocument({ data: await file.arrayBuffer() });
  // Asking for the password here would open a dialog. Say it instead.
  task.onPassword = () => void task.destroy();
  let locked = false;
  const doc = await task.promise.catch((error: Error) => {
    locked = /password|destroyed/i.test(error.name + error.message);
    throw new Unreadable(locked ? `${title} is locked with a password. Save an unlocked copy, then attach it.` : `${title} could not be opened as a PDF.`);
  });
  try {
    const pages: string[] = [];
    const bare: number[] = [];
    const drawn: { n: number; much: number }[] = [];
    let length = 0;
    for (let n = 1; n <= doc.numPages; n++) {
      const page = await doc.getPage(n);
      const content = await page.getTextContent();
      const text = content.items.map(i => "str" in i ? i.str + (i.hasEOL ? "\n" : "") : "").join("").trim();
      length += text.length;
      if (length > MAX_TEXT) throw new Unreadable(`${title} is too long to add. A question can carry about 200 pages of text. Attach only the pages that matter.`);
      if (text.length < 40) bare.push(n);
      else {
        const much = await drawnOn(page, pdfjs.OPS, text);
        if (much) drawn.push({ n, much });
      }
      pages.push(text);
      page.cleanup();
    }
    // A page with no text has nothing else to show for itself, so those go first, then the fullest drawings.
    const wanted = [...bare, ...drawn.sort((a, b) => b.much - a.much).map(d => d.n)];
    const shown = wanted.slice(0, room).sort((a, b) => a - b);
    const missed = wanted.slice(room).sort((a, b) => a - b);
    const pictures: Picture[] = [];
    for (const n of shown) {
      const page = await doc.getPage(n);
      const size = page.getViewport({ scale: 1 });
      const viewport = page.getViewport({ scale: LONG_SIDE / Math.max(size.width, size.height) });
      const canvas = document.createElement("canvas");
      canvas.width = Math.round(viewport.width);
      canvas.height = Math.round(viewport.height);
      // Drawn as for paper: that goes on while the tab is in the background.
      await page.render({ canvas, viewport, intent: "print" }).promise;
      pictures.push(await picture(canvas, `${title}, page ${n}`));
      page.cleanup();
    }
    const some = missed.length > 6 ? `${missed.slice(0, 6).join(", ")} and ${missed.length - 6} more` : missed.join(", ");
    const head = (n: number) => shown.includes(n) ? `, attached as a picture` : missed.includes(n) ? `, ${NOT_SENT}` : "";
    return {
      sources: [{ title, text: pages.map((text, i) => `[Page ${i + 1}${head(i + 1)}]\n${text}`).join("\n\n") }], pictures,
      ...(missed.length ? { note: `${title}: ${missed.length > 1 ? "pages" : "page"} ${some} ${missed.length > 1 ? "go" : "goes"} as text only. A question can carry ${MAX_FILES} pictures. To show ${missed.length > 1 ? "those drawings" : "that drawing"}, attach ${missed.length > 1 ? "those pages" : "that page"} alone.` } : {}),
    };
  } finally {
    void task.destroy();
  }
}

/** Fetches what an earlier question carried, to ask it again. */
export async function again(files: TurnFile[]): Promise<Attached> {
  const got: Attached = { sources: [], pictures: [] };
  for (const f of files) {
    const blob = await chat.file(f.id);
    if (f.kind === "text") got.sources.push({ title: f.title, text: await blob.text() });
    else got.pictures.push({ title: f.title, type: f.type as Picture["type"], data: await base64(blob) });
  }
  return got;
}
