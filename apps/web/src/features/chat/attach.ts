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

export const pictureUrl = (p: Picture) => `data:${p.type};base64,${p.data}`;

/** Reads chosen, dropped or pasted files, adding them to what is there. Nothing leaves this computer here. */
export async function attach(files: File[], have: Attached): Promise<{ next: Attached; problems: string[] }> {
  let next = have;
  const problems: string[] = [];
  for (const file of files) {
    try {
      const got = await read(file, MAX_FILES - next.pictures.length);
      const all = { sources: [...next.sources, ...got.sources], pictures: [...next.pictures, ...got.pictures] };
      if (all.sources.length > MAX_FILES || all.pictures.length > MAX_FILES)
        throw new Unreadable(`${file.name} was not added. A question can carry ${MAX_FILES} files and ${MAX_FILES} pictures.`);
      if (all.sources.reduce((n, s) => n + s.text.length, 0) > MAX_TEXT)
        throw new Unreadable(`${file.name} is too long to add. A question can carry about 200 pages of text. Attach only the pages that matter.`);
      if (all.sources.length > 1 && all.sources.some(s => /\.tsv$/i.test(s.title)))
        throw new Unreadable("A TSV table is looked up by itself. Remove the other files first.");
      next = all;
      if (got.note) problems.push(got.note);
    } catch (error) {
      problems.push(error instanceof Unreadable ? error.message : `${file.name || "That file"} could not be read. Save it again or paste its text.`);
    }
  }
  return { next, problems };
}

const tidy = (name: string) => name.replace(/[\p{Cc}\p{Cs}]/gu, " ").trim().slice(0, 120);

async function read(file: File, room: number): Promise<Attached & { note?: string }> {
  if (!file.size) throw new Unreadable(`${file.name || "That file"} is empty.`);
  if (file.size > 100_000_000) throw new Unreadable(`${file.name} is over 100 MB. Attach a smaller file.`);
  const ending = /\.([a-z0-9]+)$/i.exec(file.name)?.[1]?.toLowerCase() ?? "";
  const title = tidy(file.name) || "Pasted file";
  if (file.type === "image/svg+xml" || ending === "svg") return words(title, await file.text());
  if (file.type.startsWith("image/") || ["heic", "heif"].includes(ending)) {
    if (room < 1) throw new Unreadable(`${title} was not added. A question can carry ${MAX_FILES} pictures.`);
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

/** Text page by page. A page that is only a scan or a drawing goes along as a picture, while there is room. */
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
    const drawn: Picture[] = [];
    const missed: number[] = [];
    let length = 0;
    for (let n = 1; n <= doc.numPages; n++) {
      const page = await doc.getPage(n);
      const content = await page.getTextContent();
      const text = content.items.map(i => "str" in i ? i.str + (i.hasEOL ? "\n" : "") : "").join("").trim();
      length += text.length;
      if (length > MAX_TEXT) throw new Unreadable(`${title} is too long to add. A question can carry about 200 pages of text. Attach only the pages that matter.`);
      if (text.length < 40) {
        if (drawn.length < room) {
          const size = page.getViewport({ scale: 1 });
          const viewport = page.getViewport({ scale: LONG_SIDE / Math.max(size.width, size.height) });
          const canvas = document.createElement("canvas");
          canvas.width = Math.round(viewport.width);
          canvas.height = Math.round(viewport.height);
          await page.render({ canvas, viewport }).promise;
          drawn.push(await picture(canvas, `${title}, page ${n}`));
          pages.push(`[Page ${n}, attached as a picture]\n${text}`);
        } else {
          missed.push(n);
          pages.push(`[Page ${n}, a scan or drawing that was not attached]\n${text}`);
        }
      } else pages.push(`[Page ${n}]\n${text}`);
      page.cleanup();
    }
    const some = missed.length > 6 ? `${missed.slice(0, 6).join(", ")} and ${missed.length - 6} more` : missed.join(", ");
    return {
      sources: [{ title, text: pages.join("\n\n") }], pictures: drawn,
      ...(missed.length ? { note: `${title}: page ${some} ${missed.length > 1 ? "are scans or drawings" : "is a scan or drawing"} that did not fit. Attach ${missed.length > 1 ? "them" : "it"} as pictures.` } : {}),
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
