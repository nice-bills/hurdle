import type { IncomingMessage, ServerResponse } from "node:http";
import { createWalletClient, getAddress, http, isAddress, formatEther, type Hex } from "viem";
import { privateKeyToAccount } from "viem/accounts";
import { chain, makePublicClient } from "./chain.js";
import { env } from "./config.js";
import type { Db } from "./db.js";
import { errMsg, log } from "./util.js";

/**
 * POST /drip {address}: a tiny gas top-up for the in-browser demo wallet, sent from the keeper key.
 * Limits (all stored in the drips table so they survive restarts): 1 per address per 24 h, DRIP_PER_IP per IP per 24 h,
 * DRIP_DAILY_CAP_WEI in total per 24 h, and never below DRIP_KEEPER_FLOOR_WEI left in the keeper wallet.
 */
const AMOUNT = BigInt(process.env.DRIP_WEI ?? "1000000000000000"); // 0.001 ETH: gas on this chain costs microETH
const DAILY_CAP = BigInt(process.env.DRIP_DAILY_CAP_WEI ?? "8000000000000000"); // 0.008 ETH = 8 drips a day
const KEEPER_FLOOR = BigInt(process.env.DRIP_KEEPER_FLOOR_WEI ?? "4000000000000000"); // keep 0.004 ETH for the keeper's own txs
const PER_IP = Number(process.env.DRIP_PER_IP ?? "3");
const ALLOWED_ORIGINS = (process.env.DRIP_ALLOWED_ORIGINS ?? "https://hurdle-app.onrender.com").split(",").map((s) => s.trim()).filter(Boolean);

let busy = false; // one drip at a time: keeps the keeper's nonce and the limits race-free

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
  return !origin; // no Origin header (curl, server to server) is allowed; a foreign browser origin is not
}

function send(res: ServerResponse, code: number, body: unknown) {
  res.writeHead(code, { "content-type": "application/json", "cache-control": "no-store" });
  res.end(JSON.stringify(body));
}

async function readBody(req: IncomingMessage): Promise<string> {
  let s = "";
  for await (const c of req) {
    s += c;
    if (s.length > 2000) throw new Error("body too large");
  }
  return s;
}

export function makeDrip(db: Db) {
  const account = env.keeperKey ? privateKeyToAccount(env.keeperKey as Hex) : null;
  const pub = makePublicClient();
  const wallet = account ? createWalletClient({ account, chain, transport: http(env.rpcUrl, { retryCount: 2, retryDelay: 800, timeout: 30_000 }) }) : null;

  return async function handle(req: IncomingMessage, res: ServerResponse) {
    const okOrigin = cors(req, res);
    if (req.method === "OPTIONS") return void (okOrigin ? res.writeHead(204).end() : res.writeHead(403).end());
    if (!okOrigin) return send(res, 403, { ok: false, error: "origin not allowed" });
    if (req.method !== "POST") return send(res, 405, { ok: false, error: "POST only" });
    if (!account || !wallet) return send(res, 503, { ok: false, error: "drip unavailable" });
    if (busy) return send(res, 429, { ok: false, error: "busy, try again in a few seconds" });
    busy = true;
    try {
      let address: string;
      try {
        address = String(JSON.parse(await readBody(req)).address ?? "");
      } catch {
        return send(res, 400, { ok: false, error: "bad json" });
      }
      if (!isAddress(address, { strict: false })) return send(res, 400, { ok: false, error: "invalid address" });
      const to = getAddress(address.toLowerCase());
      if (to.toLowerCase() === account.address.toLowerCase()) return send(res, 400, { ok: false, error: "invalid address" });
      const ip = String(req.headers["x-forwarded-for"] ?? req.socket.remoteAddress ?? "?").split(",")[0].trim();

      const a = await db.query("SELECT tx, extract(epoch FROM (ts + interval '24 hours' - now()))::int AS retry FROM drips WHERE address=$1 AND ts > now() - interval '24 hours' ORDER BY ts DESC LIMIT 1", [to.toLowerCase()]);
      if (a.rows.length) return send(res, 429, { ok: false, error: "already dripped to this address in the last 24 h", tx: a.rows[0].tx, retryAfterSeconds: a.rows[0].retry });
      const i = await db.query("SELECT count(*)::int AS n FROM drips WHERE ip=$1 AND ts > now() - interval '24 hours'", [ip]);
      if (i.rows[0].n >= PER_IP) return send(res, 429, { ok: false, error: "too many drips from this network today" });
      const d = await db.query("SELECT coalesce(sum(wei),0)::text AS w FROM drips WHERE ts > now() - interval '24 hours'");
      if (BigInt(d.rows[0].w) + AMOUNT > DAILY_CAP) return send(res, 429, { ok: false, error: "daily drip budget used up, try again tomorrow" });

      const have = await pub.getBalance({ address: to });
      if (have >= AMOUNT) return send(res, 200, { ok: true, skipped: true, reason: "address already has gas" });
      const bal = await pub.getBalance({ address: account.address });
      if (bal < AMOUNT + KEEPER_FLOOR) return send(res, 503, { ok: false, error: "faucet is low, try again later" });

      // record first, so a crash between send and insert cannot double-pay; drop the row if the send fails
      const ins = await db.query("INSERT INTO drips (address, ip, wei) VALUES ($1,$2,$3) RETURNING id", [to.toLowerCase(), ip, AMOUNT.toString()]);
      try {
        const tx = await wallet.sendTransaction({ to, value: AMOUNT });
        await db.query("UPDATE drips SET tx=$1 WHERE id=$2", [tx, ins.rows[0].id]);
        await pub.waitForTransactionReceipt({ hash: tx, timeout: 45_000 }).catch(() => {});
        log("drip", `sent ${formatEther(AMOUNT)} ETH to ${to} (${tx})`);
        return send(res, 200, { ok: true, tx, amountEth: formatEther(AMOUNT) });
      } catch (e) {
        await db.query("DELETE FROM drips WHERE id=$1", [ins.rows[0].id]).catch(() => {});
        log("drip", `send failed: ${errMsg(e)}`);
        return send(res, 502, { ok: false, error: "send failed, try again" });
      }
    } catch (e) {
      log("drip", `error: ${errMsg(e)}`);
      return send(res, 500, { ok: false, error: "internal error" });
    } finally {
      busy = false;
    }
  };
}
