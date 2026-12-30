import { useCallback, useEffect, useRef, useState } from "react";
import { readString, writeString } from "../../lib/storage.js";
import type { Turn } from "./client.js";

interface Recognizer {
  lang: string;
  continuous: boolean;
  interimResults: boolean;
  onresult: (e: { results: SpeechRecognitionResultList }) => void;
  onerror: () => void;
  onend: () => void;
  start(): void;
  abort(): void;
}
type Engine = new () => Recognizer;
function engine() {
  const w = window as Window & { SpeechRecognition?: Engine; webkitSpeechRecognition?: Engine };
  return w.SpeechRecognition ?? w.webkitSpeechRecognition;
}

// Leave the written answer intact. Do not pronounce links, code or citation markers.
export function spokenParts(text: string) {
  const plain = text.replace(/\x60\x60\x60[\s\S]*?(?:\x60\x60\x60|$)/g, " Code is on screen. ")
    .replace(/\[([^\]]+)\]\(https?:\/\/[^\s]+\)/g, "$1").replace(/https?:\/\/\S+/g, "link on screen")
    .replace(/\[\d+\]/g, "").replace(/^#{1,6}\s+/gm, "").replace(/\*\*|\x60/g, "")
    .replace(/\n+/g, " ").trim();
  const parts: string[] = [];
  let chunk = "";
  for (const word of plain.split(/\s+/)) {
    if (chunk && chunk.length + word.length > 180) { parts.push(chunk); chunk = ""; }
    chunk += (chunk ? " " : "") + word;
  }
  if (chunk) parts.push(chunk);
  return parts;
}

export type Readback = { consumed: boolean };
export function useVoice(scope: string, active: { thread: string; turn: Turn; readback?: Readback } | undefined,
  allowed: boolean, insert: (words: string) => void, keyboard: () => void) {
  const [open, setOpen] = useState(() => !!active?.readback && !active.readback.consumed);
  const [listening, setListening] = useState(false);
  const [speaking, setSpeaking] = useState(false);
  const [message, setMessage] = useState("");
  const [voices, setVoices] = useState<SpeechSynthesisVoice[]>([]);
  const [id, setId] = useState(() => readString("cr.chat-voice") ?? "");
  const [rate, setRate] = useState(() => Number(readString("cr.chat-speed")) || 0.92);
  const mic = useRef<Recognizer | null>(null);
  const utterance = useRef<SpeechSynthesisUtterance | null>(null);
  const target = useRef(insert);
  const synth = window.speechSynthesis;
  const Engine = engine();
  const selected = voices.find(v => v.voiceURI === id) ?? (!id ? voices[0] : undefined);
  const stop = useCallback(() => {
    const input = mic.current;
    mic.current = null;
    input?.abort();
    if (utterance.current) { utterance.current = null; synth?.cancel(); }
    setSpeaking(false);
    setListening(false);
  }, [synth]);

  useEffect(() => { target.current = insert; }, [insert]);
  useEffect(() => {
    if (!synth) return;
    const refresh = () => setVoices(synth.getVoices().filter(v => v.localService && /^en(-|$)/i.test(v.lang)));
    refresh();
    synth.addEventListener("voiceschanged", refresh);
    return () => synth.removeEventListener("voiceschanged", refresh);
  }, [synth]);
  useEffect(() => {
    const hide = () => { if (document.hidden) stop(); };
    document.addEventListener("visibilitychange", hide);
    window.addEventListener("pagehide", stop);
    return () => {
      document.removeEventListener("visibilitychange", hide);
      window.removeEventListener("pagehide", stop);
      stop();
    };
  }, [scope, stop]);
  useEffect(() => { if (!allowed) stop(); }, [allowed, stop]);
  // Turning off audio takes effect even before the server assigns a thread ID.
  // Only the initial handoff to the new thread may carry the unused token.
  const token = active?.readback;
  const attached = !!active?.thread;
  const bound = useRef<Readback | undefined>(undefined);
  const disable = () => { if (token) token.consumed = true; };
  useEffect(() => {
    if (!token) return;
    bound.current = token;
    const discard = () => { if (document.hidden) token.consumed = true; };
    document.addEventListener("visibilitychange", discard);
    return () => {
      document.removeEventListener("visibilitychange", discard);
      bound.current = undefined;
      // Strict Mode reattaches this same token synchronously on the same hook.
      // A real departure leaves this ref empty, even if another thread mounts.
      if (attached) queueMicrotask(() => {
        if (bound.current !== token) token.consumed = true;
      });
    };
  }, [token, attached]);

  const speak = useCallback((text: string) => {
    stop();
    setMessage("");
    if (!selected || !synth || !window.SpeechSynthesisUtterance || !synth.getVoices().some(v => v.localService && v.voiceURI === selected.voiceURI) || document.hidden) {
      setMessage("Choose an installed English voice to hear the answer.");
      setOpen(true);
      return;
    }
    const parts = spokenParts(text);
    const failed = () => {
      stop();
      setOpen(true);
      setMessage("Playback stopped. Tap Listen to try again.");
    };
    function next() {
      const words = parts.shift();
      if (!words) { utterance.current = null; setSpeaking(false); return; }
      const u = new SpeechSynthesisUtterance(words);
      u.voice = selected!;
      u.lang = selected!.lang;
      u.rate = rate;
      u.pitch = 0.92;
      utterance.current = u;
      u.onend = () => { if (utterance.current === u) next(); };
      u.onerror = () => { if (utterance.current === u) failed(); };
      try { synth.speak(u); } catch { failed(); }
    }
    setSpeaking(true);
    next();
  }, [rate, selected, stop, synth]);

  useEffect(() => {
    // Only a question sent by this tab can carry this one-use token.
    if (!active?.readback || active.readback.consumed || !allowed || ["pending", "running"].includes(active.turn.state)) return;
    active.readback.consumed = true;
    if (!document.hidden && active.turn.state === "completed" && active.turn.answer)
      speak(active.turn.answer);
  }, [active, allowed, speak]);

  function dictate() {
    stop();
    setMessage("");
    if (!Engine) { keyboard(); return; }
    try {
      const r = new Engine();
      mic.current = r;
      r.lang = "en-US";
      r.continuous = false;
      r.interimResults = false;
      r.onresult = e => {
        if (mic.current !== r || document.hidden) return;
        const words = Array.from(e.results).filter(x => x.isFinal).map(x => x[0]?.transcript).join(" ").trim();
        if (!words) return;
        stop();
        target.current(words);
        setMessage("Review the text before sending.");
      };
      r.onerror = () => {
        if (mic.current !== r) return;
        stop();
        setMessage("Microphone unavailable. Use keyboard dictation or type your question.");
      };
      r.onend = () => { if (mic.current === r) { mic.current = null; setListening(false); } };
      setListening(true);
      r.start();
    } catch {
      stop();
      setMessage("Use keyboard dictation or type your question.");
    }
  }
  return { stop, speak, open, disable, speaking, listening, supported: !!selected,
    trigger: <button type="button" className="chat-web chat-voice-toggle" aria-expanded={open}
      onClick={() => { stop(); if (!speaking && !listening) { if (open) disable(); setOpen(!open); } }}>{speaking ? "Stop audio" : listening ? "Listening" : "Voice"}</button>,
    controls: open && <section className="chat-voice" aria-label="Voice controls">
      <p>{Engine ? "Your browser may send audio to its speech service, even for local chats. Review the draft before sending." :
        "Use the microphone on your keyboard to dictate, then review and send."}</p>
      <div>
        {Engine && <button type="button" className="btn small" disabled={!allowed || (!!active && ["pending", "running"].includes(active.turn.state))}
          onClick={listening ? stop : dictate}>{listening ? "Cancel mic" : "Dictate"}</button>}
        <button type="button" className="link" onClick={() => { stop(); keyboard(); }}>Keyboard</button>
        {voices.length > 0 && <>
          <select aria-label="Device voice" value={selected?.voiceURI ?? ""} onChange={e => {
            stop(); setId(e.target.value); writeString("cr.chat-voice", e.target.value);
          }}>
            {!selected && <option value="" disabled>Choose voice</option>}
            {voices.map(v => <option key={v.voiceURI} value={v.voiceURI}>{v.name}</option>)}
          </select>
          <select aria-label="Reading speed" value={rate} onChange={e => {
            stop(); setRate(Number(e.target.value)); writeString("cr.chat-speed", e.target.value);
          }}>
            <option value="0.8">Slow</option><option value="0.92">Measured</option>
            <option value="1">Normal</option><option value="1.2">Fast</option>
          </select>
          <button type="button" className="link" disabled={!selected} onClick={speaking ? stop :
            () => speak("Let's start with what we know. Then we'll look at what might change the decision.")}>
            {speaking ? "Stop reading" : "Preview"}</button>
        </>}
      </div>
      {!voices.length && <p>No local English voice available. Read replies on screen.</p>}
      <span role="status">{listening ? "Listening…" : speaking ? "Reading aloud" : message}</span>
    </section> };
}
