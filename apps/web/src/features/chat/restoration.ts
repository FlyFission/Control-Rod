import { readString } from "../../lib/storage.js";
import { chat } from "./client.js";

export function resumeKey(user: string | undefined, mode: string, projectId?: string) {
  return user && "cr.resume:" + JSON.stringify([user, mode, projectId ?? ""]);
}

// A shortcut is only a hint. Ask the authenticated server whether there's unfinished
// work, without caching the answer or starting a new turn. Bound the launch delay
// even if the network never comes back. The conversation reads fresh on arrival.
export function checkInterrupted(key: string, finish: (thread?: string) => void) {
  const id = readString(key);
  if (!id || !/^[a-zA-Z0-9_-]{1,128}$/.test(id)) {
    finish();
    return;
  }
  let active = true;
  const cancel = () => {
    active = false;
    window.clearTimeout(timer);
  };
  const done = (thread?: string) => {
    if (!active) return;
    cancel();
    finish(readString(key) === id ? thread : undefined);
  };
  const timer = window.setTimeout(() => done(), 750);
  void chat.read(id).then(snapshot => {
    const last = snapshot?.turns?.at(-1);
    done(snapshot?.id === id && last?.turnId && (last.state === "running" || last.state === "interrupted")
      ? id : undefined);
  }, () => done());
  return cancel;
}
