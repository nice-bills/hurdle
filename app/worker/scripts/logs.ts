// Tail browser debug logs. Usage: npx tsx scripts/logs.ts [--follow] [--session ID] [--since 10m] [--url URL] [--json]
import { readFileSync } from "node:fs";
import { homedir } from "node:os";

const a = process.argv.slice(2);
const flag = (n: string) => a.includes(`--${n}`);
const opt = (n: string) => { const i = a.indexOf(`--${n}`); return i >= 0 ? a[i + 1] : undefined; };
const base = (opt("url") ?? process.env.WORKER_URL ?? "https://hurdle-worker.onrender.com").replace(/\/$/, "");
const token = (process.env.LOG_READ_TOKEN ?? readFileSync(`${homedir()}/.config/hurdle/logread.token`, "utf8")).trim();
const session = opt("session");
let since = opt("since") ?? (flag("follow") ? "2m" : "10m");
let after = 0;
const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));

function line(r: { ts: string; session: string; kind: string; data: Record<string, unknown> }) {
  const t = new Date(r.ts).toISOString().slice(11, 23);
  const d = r.data ?? {};
  const body = typeof d.msg === "string" && Object.keys(d).length === 1 ? d.msg : JSON.stringify(d);
  return `${t} ${r.session.slice(0, 6)} ${r.kind.padEnd(10)} ${body}`;
}

async function once() {
  const q = new URLSearchParams({ after: String(after) });
  if (session) q.set("session", session);
  if (!after) q.set("since", since);
  const res = await fetch(`${base}/logs?${q}`, { headers: { authorization: `Bearer ${token}` } });
  if (!res.ok) throw new Error(`${res.status} ${await res.text()}`);
  const { rows } = (await res.json()) as { rows: { id: number; ts: string; session: string; kind: string; data: Record<string, unknown> }[] };
  for (const r of rows) { after = Math.max(after, Number(r.id)); console.log(flag("json") ? JSON.stringify(r) : line(r)); }
}

do {
  try { await once(); } catch (e) { console.error(`error: ${(e as Error).message}`); if (!flag("follow")) process.exit(1); }
  if (flag("follow")) await sleep(1500);
} while (flag("follow"));
