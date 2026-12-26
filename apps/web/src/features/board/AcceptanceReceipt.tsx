import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { CloseX } from "../../components/CloseX.js";
import type { PackageView } from "../../api/types.js";
import { REMOVABLE_FIELDS, REMOVABLE_FIELD_IDS } from "../../lib/receipt/fields.js";
import { buildReceiptModel, type ReceiptModel } from "../../lib/receipt/model.js";
import { renderReceiptHtml } from "../../lib/receipt/render.js";

/** The receipt model for an accepted package, or null when the package is not accepted. */
function receiptFor(view: PackageView): ReceiptModel | null {
  try {
    // No proof is passed: this view does not load one, so the receipt says it cannot be verified offline here.
    return buildReceiptModel({ view });
  } catch {
    return null;
  }
}

/** The file name for a download: the package id and the revision the receipt is for. */
export const receiptFileName = (m: ReceiptModel) => `acceptance-receipt-${m.packageId}-r${m.revision}.html`;

/** How long a print frame may linger when the browser never sends afterprint. */
const PRINT_FRAME_FALLBACK_MS = 60_000;

/** Prints exactly the preview's bytes from a throwaway frame. It allows no scripts, and the receipt has none. */
function printHtml(html: string) {
  const frame = document.createElement("iframe");
  frame.setAttribute("sandbox", "allow-same-origin allow-modals");
  frame.setAttribute("aria-hidden", "true");
  frame.tabIndex = -1;
  frame.style.cssText = "position:fixed;width:0;height:0;border:0;visibility:hidden";
  frame.onload = () => {
    const win = frame.contentWindow;
    const remove = () => {
      clearTimeout(fallback);
      win?.removeEventListener("afterprint", remove);
      frame.remove();
    };
    // The frame goes when printing ends. The long timer is only a fallback for a browser that never says so.
    const fallback = setTimeout(remove, PRINT_FRAME_FALLBACK_MS);
    win?.addEventListener("afterprint", remove);
    try {
      win?.focus();
      win?.print();
    } catch {
      // A print that threw will not send afterprint, so the frame goes now.
      remove();
    }
  };
  frame.srcdoc = html;
  document.body.appendChild(frame);
}

/**
 * One quiet control on an accepted package's card: opens a preview of the client-ready receipt, where
 * the owner can leave out the parts they do not want to share, then download or print it.
 * Not shown for any package the receipt library refuses.
 */
export function AcceptanceReceiptAction({ view }: { view: PackageView }) {
  const model = useMemo(() => receiptFor(view), [view]);
  const [open, setOpen] = useState(false);
  const button = useRef<HTMLButtonElement>(null);
  const close = useCallback(() => {
    setOpen(false);
    button.current?.focus();
  }, []);
  if (!model) return null;
  return (
    <>
      <button ref={button} type="button" className="bd-link" aria-haspopup="dialog" onClick={() => setOpen(true)}>
        Acceptance receipt
      </button>
      {open && <ReceiptDialog model={model} onClose={close} />}
    </>
  );
}

function ReceiptDialog({ model, onClose }: { model: ReceiptModel; onClose: () => void }) {
  const [included, setIncluded] = useState<readonly string[]>(REMOVABLE_FIELD_IDS);
  const html = useMemo(() => renderReceiptHtml(model, included), [model, included]);
  const box = useRef<HTMLDivElement>(null);
  const closeBtn = useRef<HTMLButtonElement>(null);
  const frame = useRef<HTMLIFrameElement>(null);
  useEffect(() => closeBtn.current?.focus(), []);
  // A click inside the sandboxed preview gives the frame the keyboard, and the frame cannot pass keys on.
  // The window loses focus to the frame at that moment, so the dialog takes focus back and Escape keeps working.
  useEffect(() => {
    const back = () => {
      // The active element settles just after the blur, so look on the next turn.
      setTimeout(() => {
        if (document.activeElement === frame.current) box.current?.focus();
      }, 0);
    };
    window.addEventListener("blur", back);
    return () => window.removeEventListener("blur", back);
  }, []);

  const toggle = (id: string) => setIncluded((cur) => (cur.includes(id) ? cur.filter((x) => x !== id) : REMOVABLE_FIELD_IDS.filter((x) => x === id || cur.includes(x))));

  const download = () => {
    const url = URL.createObjectURL(new Blob([html], { type: "text/html" }));
    const a = document.createElement("a");
    a.href = url;
    a.download = receiptFileName(model);
    document.body.appendChild(a);
    a.click();
    a.remove();
    URL.revokeObjectURL(url);
  };

  const onKeyDown = (e: React.KeyboardEvent) => {
    // While the dialog is open nothing behind it answers a key, and Escape closes only the dialog.
    e.stopPropagation();
    if (e.key === "Escape") {
      e.preventDefault();
      onClose();
      return;
    }
    if (e.key !== "Tab" || !box.current) return;
    const items = [...box.current.querySelectorAll<HTMLElement>("button:not(:disabled), input:not(:disabled)")];
    const first = items[0];
    const last = items[items.length - 1];
    if (!first || !last) return;
    if (e.shiftKey && document.activeElement === first) {
      e.preventDefault();
      last.focus();
    } else if (!e.shiftKey && document.activeElement === last) {
      e.preventDefault();
      first.focus();
    }
  };

  return (
    <div className="palette-backdrop" onMouseDown={(e) => e.target === e.currentTarget && onClose()}>
      <div ref={box} className="palette ar-dialog" role="dialog" aria-modal="true" aria-labelledby="ar-title" tabIndex={-1} onKeyDown={onKeyDown}>
        <div className="ar-head">
          <h2 id="ar-title">Acceptance receipt</h2>
          <CloseX buttonRef={closeBtn} onClose={onClose} label="Close acceptance receipt" />
        </div>
        <div className="ar-body">
          <fieldset className="ar-fields">
            <legend className="small muted">Include in the receipt</legend>
            {REMOVABLE_FIELDS.map((f) => (
              <label key={f.id} className="ar-field">
                <input type="checkbox" checked={included.includes(f.id)} onChange={() => toggle(f.id)} />
                <span>{f.label}</span>
              </label>
            ))}
            <p className="small muted">The title, the acceptance and the limits always stay.</p>
          </fieldset>
          <iframe ref={frame} tabIndex={-1} className="ar-preview" title="Receipt preview" sandbox="" srcDoc={html} />
        </div>
        <div className="ar-actions">
          <button type="button" className="btn primary" onClick={download}>
            Download HTML
          </button>
          <button type="button" className="btn" onClick={() => printHtml(html)}>
            Print
          </button>
        </div>
      </div>
    </div>
  );
}
