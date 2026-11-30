import { timingSafeEqual } from "node:crypto";
import type { IncomingMessage, ServerResponse } from "node:http";
import type { Db } from "./db.js";
import { errMsg, log } from "./util.js";

/**
 * POST /log: batches of browser debug events (only sent when the page was opened with ?debug=1).
 * GET /logs?session=&since=&after=: read them back, protected by LOG_READ_TOKEN (Authorization: Bearer or ?token=).
 * Limits: 200 events per request, 2 KB per event, LOG_PER_IP_PER_MIN requests per IP per minute. Rows older than 3 days are deleted.
 */
const MAX_EVENTS = 200;
const MAX_EVENT_BYTES = 2048;
const MAX_BODY = 600_000;
const SESSION_DAILY_CAP = Number(process.env.LOG_SESSION_DAILY_CAP ?? "20000");
const PER_IP_PER_MIN = Number(process.env.LOG_PER_IP_PER_MIN ?? "60");
const ALLOWED_ORIGINS = (process.env.DRIP_ALLOWED_ORIGINS ?? "https://hurdle-app.onrender.com").split(",").map((s) => s.trim()).filter(Boolean);
const HEX64 = /0x[0-9a-fA-F]{64}/g;

const hits = new Map<string, number[]>();
function limited(ip: string): boolean {
  const now = Date.now();
  const arr = (hits.get(ip) ?? []).filter((t) => now - t < 60_000);
  arr.push(now);
  hits.set(ip, arr);
  if (hits.size > 5000) for (const [k, v] of hits) if (!v.some((t) => now - t < 60_000)) hits.delete(k);
  return arr.length > PER_IP_PER_MIN;
}

function cors(req: IncomingMessage, res: ServerResponse) {
  const origin = req.headers.origin;
  if (origin && ALLOWED_ORIGINS.includes(origin)) {
    res.setHeader("access-control-allow-origin", origin);
    res.setHeader("vary", "Origin");
    res.setHeader("access-control-allow-methods", "POST, OPTIONS");
    res.setHeader("access-control-allow-headers", "content-type");
    res.setHeader("access-control-max-age", "600");
    return true;
  }
  return !origin;
}

function send(res: ServerResponse, code: number, body: unknown) {
  res.writeHead(code, { "content-type": "application/json", "cache-control": "no-store" });
  res.end(JSON.stringify(body));
}

async function readBody(req: IncomingMessage): Promise<string> {
  let s = "";
  for await (const c of req) {
    s += c;
    if (s.length > MAX_BODY) throw new Error("body too large");
  }
  return s;
}

function tokenOk(req: IncomingMessage, url: URL): boolean {
  const want = process.env.LOG_READ_TOKEN;
  if (!want) return false;
  const h = String(req.headers.authorization ?? "");
  const got = h.startsWith("Bearer ") ? h.slice(7) : (url.searchParams.get("token") ?? "");
  const a = Buffer.from(got);
  const b = Buffer.from(want);
  return a.length === b.length && timingSafeEqual(a, b);
}

export function makeClientLog(db: Db) {
  let lastPrune = 0;
  const prune = () => {
    if (Date.now() - lastPrune < 3_600_000) return;
    lastPrune = Date.now();
    db.query("DELETE FROM client_logs WHERE ts < now() - interval '3 days'").catch((e) => log("clientlog", `prune failed: ${errMsg(e)}`));
  };
  prune();

  async function post(req: IncomingMessage, res: ServerResponse) {
    const okOrigin = cors(req, res);
    if (req.method === "OPTIONS") return void (okOrigin ? res.writeHead(204).end() : res.writeHead(403).end());
    if (!okOrigin) return send(res, 403, { ok: false, error: "origin not allowed" });
    if (req.method !== "POST") return send(res, 405, { ok: false, error: "POST only" });
    const ip = String(req.headers["x-forwarded-for"] ?? req.socket.remoteAddress ?? "?").split(",")[0].trim();
    if (limited(ip)) return send(res, 429, { ok: false, error: "rate limited" });
    let body: { session?: unknown; events?: unknown };
    try {
      body = JSON.parse(await readBody(req));
    } catch {
      return send(res, 400, { ok: false, error: "bad json" });
    }
    const session = String(body.session ?? "").slice(0, 40);
    if (!/^[A-Za-z0-9_-]{4,40}$/.test(session) || !Array.isArray(body.events)) return send(res, 400, { ok: false, error: "bad batch" });
    if (body.events.length > MAX_EVENTS) return send(res, 413, { ok: false, error: `max ${MAX_EVENTS} events` });
    const ts: string[] = [], kinds: string[] = [], datas: string[] = [];
    let dropped = 0;
    for (const e of body.events as Array<{ ts?: unknown; kind?: unknown; data?: unknown }>) {
      if (!e || typeof e !== "object") { dropped++; continue; }
      // server-side redaction too: a client bug must never store a 32-byte secret
      const raw = JSON.stringify({ kind: e.kind, data: e.data ?? {} }).replace(HEX64, "0x[redacted]");
      if (Buffer.byteLength(raw) > MAX_EVENT_BYTES) { dropped++; continue; }
      const t = typeof e.ts === "number" && Math.abs(e.ts - Date.now()) < 86_400_000 ? e.ts : Date.now();
      const parsed = JSON.parse(raw) as { kind?: unknown; data?: unknown };
      ts.push(new Date(t).toISOString());
      kinds.push(String(parsed.kind ?? "?").slice(0, 40));
      datas.push(JSON.stringify(parsed.data ?? {}));
    }
    if (ts.length) {
      const c = await db.query("SELECT count(*)::int AS n FROM client_logs WHERE session=$1 AND ts > now() - interval '24 hours'", [session]);
      if (c.rows[0].n + ts.length > SESSION_DAILY_CAP) return send(res, 429, { ok: false, error: "session daily cap reached" });
      await db.query("INSERT INTO client_logs (ts, session, kind, data) SELECT t, $1, k, d::jsonb FROM unnest($2::timestamptz[], $3::text[], $4::text[]) AS u(t, k, d)", [session, ts, kinds, datas]);
    }
    prune();
    return send(res, 200, { ok: true, stored: ts.length, dropped });
  }

  async function get(req: IncomingMessage, res: ServerResponse) {
    const url = new URL(req.url ?? "/", "http://x");
    if (!tokenOk(req, url)) return send(res, 401, { ok: false, error: "unauthorized" });
    const session = url.searchParams.get("session");
    const since = url.searchParams.get("since"); // "10m", "2h", "30s" or an ISO timestamp
    const after = Number(url.searchParams.get("after") ?? "0") || 0; // row id cursor for --follow
    const limit = Math.min(Number(url.searchParams.get("limit") ?? "500") || 500, 2000);
    const where: string[] = ["id > $1"];
    const args: unknown[] = [after];
    if (session) { args.push(session); where.push(`session = $${args.length}`); }
    if (since) {
      const m = /^(\d+)([smhd])$/.exec(since);
      const when = m ? new Date(Date.now() - Number(m[1]) * { s: 1e3, m: 6e4, h: 36e5, d: 864e5 }[m[2] as "s"]) : new Date(since);
      if (isNaN(+when)) return send(res, 400, { ok: false, error: "bad since" });
      args.push(when.toISOString());
      where.push(`ts >= $${args.length}`);
    }
    // newest `limit` rows, returned oldest first
    const r = await db.query(`SELECT * FROM (SELECT id, ts, session, kind, data FROM client_logs WHERE ${where.join(" AND ")} ORDER BY id DESC LIMIT ${limit}) t ORDER BY id`, args);
    return send(res, 200, { ok: true, rows: r.rows });
  }

  return async function handle(req: IncomingMessage, res: ServerResponse) {
    try {
      const path = (req.url ?? "").split("?")[0].replace(/\/$/, "");
      return path === "/log" ? await post(req, res) : await get(req, res);
    } catch (e) {
      log("clientlog", `error: ${errMsg(e)}`);
      if (!res.headersSent) send(res, 500, { ok: false, error: "internal error" });
    }
  };
}
