import type { LocalInferenceNode, LocalInferenceReport } from "../../api/types.js";
import { ago } from "../../lib/usage-limits.js";

export interface LocalInferenceModuleProps {
  report: LocalInferenceReport | undefined;
  now: number;
}

const ENGINE_LABELS: Record<LocalInferenceNode["engine"], string> = {
  omlx: "oMLX",
  ollama: "Ollama",
  "openai-compat": "OpenAI-compatible",
};

const STATUS_LABELS: Record<LocalInferenceNode["status"], string> = {
  online: "Online",
  degraded: "Throughput degraded",
  offline: "Offline",
};

function formatMemory(mb: number | undefined): string {
  if (mb === undefined) return "Not reported";
  if (mb >= 1024) return `${(mb / 1024).toFixed(1)} GB`;
  return `${Math.round(mb)} MB`;
}

/**
 * Practical diagnostics derived strictly from measured fields — never fabricates 0 when unreported.
 */
function nodeDiagnostics(n: LocalInferenceNode): string[] {
  const hints: string[] = [];
  if (n.status === "degraded") {
    if (n.tg_tps !== undefined && n.baseline_tg_tps !== undefined && n.baseline_tg_tps > 0) {
      const dropPct = Math.round((1 - n.tg_tps / n.baseline_tg_tps) * 100);
      hints.push(
        `Decode speed dropped ${Math.max(0, dropPct)}% (${n.tg_tps.toFixed(1)} vs ${n.baseline_tg_tps.toFixed(1)} tok/s baseline). Check thermal throttling, memory pressure, or concurrent streams.`,
      );
    } else {
      hints.push("Throughput degraded vs baseline; inspect local memory bandwidth or offload large runs to a cloud seat.");
    }
  }
  if (n.kv_cache_hit_ratio !== undefined && n.kv_cache_hit_ratio < 0.35 && (n.pp_tps !== undefined || n.ttft_ms !== undefined)) {
    hints.push(
      `KV / prefix cache hit is ${Math.round(n.kv_cache_hit_ratio * 100)}% — pin system prompt prefixes or increase KV cache slots to cut prefill latency.`,
    );
  }
  if (n.active_streams !== undefined && n.active_streams >= 3 && n.tg_tps !== undefined && n.tg_tps < 25) {
    hints.push(
      `${n.active_streams} active streams sharing memory bandwidth at ${n.tg_tps.toFixed(1)} tok/s — cap local concurrency or route secondary checks to a seated cloud provider.`,
    );
  }
  return hints;
}

/**
 * "On-Site Generator" instrument for oMLX / Ollama / localhost OpenAI-compatible nodes:
 * loaded model, decode TG tok/s, prefill PP tok/s, TTFT, KV/prefix cache hit %, active streams,
 * memory footprint, degradation lamp, and measured-only token-rate optimization hints.
 */
export function LocalInferenceModule({ report, now }: LocalInferenceModuleProps) {
  const nodes = report?.nodes ?? [];

  if (nodes.length === 0) {
    return (
      <div className="cr-local-empty">
        <p className="cr-local-empty-title">No on-site generator detected</p>
        <p className="muted small">
          Start oMLX or Ollama on localhost to monitor decode throughput (tok/s), KV prefix cache hits, and offload headroom here.
        </p>
      </div>
    );
  }

  return (
    <div className="cr-local">
      {report?.read_at && (
        <p className="muted small cr-local-age">
          Last probe {ago(report.read_at, now) ?? "just now"}
        </p>
      )}
      <div className="cr-local-nodes">
        {nodes.map((node, idx) => {
          const degraded = node.status === "degraded";
          const offline = node.status === "offline";
          const hints = nodeDiagnostics(node);
          return (
            <section
              key={`${node.engine}-${node.model_id ?? idx}`}
              className={`cr-local-node${degraded ? " is-degraded" : ""}${offline ? " is-offline" : ""}`}
              aria-label={`${ENGINE_LABELS[node.engine]} generator`}
            >
              <header className="cr-local-head">
                <div className="cr-local-title">
                  <span
                    className={`cr-lamp${degraded ? " is-warn" : node.status === "online" ? " is-on" : ""}`}
                    aria-hidden="true"
                  />
                  <h3>{ENGINE_LABELS[node.engine]}</h3>
                  {node.model_id && <span className="tag mono">{node.model_id}</span>}
                </div>
                <span className={`cr-local-status mono${degraded ? " warm" : ""}`}>
                  {STATUS_LABELS[node.status]}
                </span>
              </header>

              <dl className="cr-local-metrics">
                <div>
                  <dt>Decode (TG)</dt>
                  <dd className="mono">
                    {node.tg_tps !== undefined ? `${node.tg_tps.toFixed(1)} tok/s` : "Not reported"}
                  </dd>
                </div>
                <div>
                  <dt>Prefill (PP)</dt>
                  <dd className="mono">
                    {node.pp_tps !== undefined ? `${node.pp_tps.toFixed(0)} tok/s` : "Not reported"}
                  </dd>
                </div>
                <div>
                  <dt>TTFT</dt>
                  <dd className="mono">
                    {node.ttft_ms !== undefined ? `${Math.round(node.ttft_ms)} ms` : "Not reported"}
                  </dd>
                </div>
                <div>
                  <dt>KV cache hit</dt>
                  <dd className="mono">
                    {node.kv_cache_hit_ratio !== undefined
                      ? `${Math.round(node.kv_cache_hit_ratio * 100)}%`
                      : "Not reported"}
                  </dd>
                </div>
                <div>
                  <dt>Active streams</dt>
                  <dd className="mono">
                    {node.active_streams !== undefined ? String(node.active_streams) : "Not reported"}
                  </dd>
                </div>
                <div>
                  <dt>Memory</dt>
                  <dd className="mono">{formatMemory(node.memory_mb)}</dd>
                </div>
              </dl>

              {hints.length > 0 && (
                <ul className="cr-local-hints">
                  {hints.map((h) => (
                    <li key={h} className="small">
                      {h}
                    </li>
                  ))}
                </ul>
              )}
            </section>
          );
        })}
      </div>
    </div>
  );
}
