import { useQuery } from "@tanstack/react-query";
import { useEffect, useState } from "react";
import { chat, type TurnFile } from "./client.js";
import { pictureUrl, type Attached } from "./attach.js";

/** What goes with the next question, above the words. */
export function Chips({ attached, open, remove }: { attached: Attached; open: () => void; remove: (next: Attached) => void }) {
  const { sources, pictures } = attached;
  if (!sources.length && !pictures.length) return null;
  return <ul className="chat-chips" aria-label="Attached">
    {pictures.map((p, i) => <li key={"p" + i} className="chat-chip-picture">
      <img src={pictureUrl(p)} alt={p.title} />
      <button type="button" aria-label={"Remove " + p.title} onClick={() => remove({ sources, pictures: pictures.filter((_, j) => j !== i) })}>×</button>
    </li>)}
    {sources.map((s, i) => <li key={"s" + i}>
      <button type="button" className="link" onClick={open}>{s.title}</button>
      <button type="button" aria-label={"Remove " + s.title} onClick={() => remove({ pictures, sources: sources.filter((_, j) => j !== i) })}>×</button>
    </li>)}
  </ul>;
}

/** What went with a question already asked. */
export function Files({ files, open }: { files: TurnFile[] | undefined; open: (f: TurnFile) => void }) {
  if (!files?.length) return null;
  return <ul className="chat-chips" aria-label="Attached to this question">
    {files.map((f, i) => <li key={f.id || i} className={f.kind === "image" ? "chat-chip-picture" : undefined}>
      <button type="button" className="link" disabled={!f.id} aria-label={"Open " + f.title} onClick={() => open(f)}>
        {f.kind === "image" ? <Shown file={f} /> : f.title}
      </button>
    </li>)}
  </ul>;
}

function useFile(file: TurnFile) {
  return useQuery({ queryKey: ["chat", "file", file.id], queryFn: () => chat.file(file.id), enabled: !!file.id, staleTime: Infinity, gcTime: 60_000, retry: 1 });
}

function Shown({ file }: { file: TurnFile }) {
  const { data, isError } = useFile(file);
  const [src, setSrc] = useState(file.shown);
  useEffect(() => {
    if (!data) return;
    const url = URL.createObjectURL(new Blob([data], { type: file.type }));
    setSrc(url);
    return () => URL.revokeObjectURL(url);
  }, [data, file.type]);
  return src ? <img src={src} alt={file.title} /> : <span>{isError ? file.title + " could not be loaded" : file.title}</span>;
}

export function FileView({ file }: { file: TurnFile }) {
  const { data, isError } = useFile(file);
  const [text, setText] = useState<string>();
  useEffect(() => {
    if (data && file.kind === "text") void data.text().then(setText);
  }, [data, file.kind]);
  return <>
    <p><strong>{file.title}</strong></p>
    {file.kind === "image" ? <Shown file={file} /> : isError ? <p role="alert">This attachment could not be loaded.</p> : <p className="chat-plain">{text ?? "Loading…"}</p>}
  </>;
}
