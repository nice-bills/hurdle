import type { IncomingMessage, ServerResponse } from "node:http";
import { getAddress, isAddress, isHex, parseAbi, type Address, type Hex } from "viem";
import { makePublicClient } from "./chain.js";
import type { Db } from "./db.js";
import { errMsg, log } from "./util.js";

/**
 * POST /name {vault, name, signature}: a display name for a vault, set by its curator.
 * The signature is personal_sign (EIP-191) of nameMessage(vault, name), checked against the vault's curator() onchain
 * (verifyMessage also accepts ERC-1271 smart-wallet curators). An empty name clears it. GET /names lists them all.
 */
export const NAME_MAX = 32;
export const nameMessage = (vault: string, name: string) => `Hurdle vault name\n${vault.toLowerCase()}\n${name}`;

/** Trimmed, single-spaced, at most NAME_MAX characters, no control or invisible format characters. null = invalid. */
export function cleanName(raw: unknown): string | null {
  if (typeof raw !== "string") return null;
  const s = raw.replace(/\s+/g, " ").trim();
  if ([...s].length > NAME_MAX) return null;
  if (/[\p{Cc}\p{Cf}\p{Co}\p{Cn}]/u.test(s)) return null;
  return s;
}

const ALLOWED_ORIGINS = (process.env.DRIP_ALLOWED_ORIGINS ?? "https://hurdle-app.onrender.com").split(",").map((s) => s.trim()).filter(Boolean);
const curatorAbi = parseAbi(["function curator() view returns (address)"]);
const backedAbi = parseAbi(["function operator() view returns (address)", "function vault() view returns (address)"]);

function send(res: ServerResponse, code: number, body: unknown) {
  res.writeHead(code, { "content-type": "application/json", "cache-control": "no-store" });
  res.end(JSON.stringify(body));
}

type Deps = { readCurator: (vault: Address) => Promise<Address>; readOperator: (curator: Address, vault: Address) => Promise<Address | null>; verify: (a: { address: Address; message: string; signature: Hex }) => Promise<boolean> };

export function makeNames(db: Db, deps?: Partial<Deps>) {
  const pub = makePublicClient();
  const readCurator = deps?.readCurator ?? ((vault: Address) => pub.readContract({ address: vault, abi: curatorAbi, functionName: "curator" }));
  /** operator() of a BackedCurator that is this vault's curator, else null. */
  const readOperator = deps?.readOperator ?? (async (curator: Address, vault: Address): Promise<Address | null> => {
    const [op, v] = await Promise.all([
      pub.readContract({ address: curator, abi: backedAbi, functionName: "operator" }),
      pub.readContract({ address: curator, abi: backedAbi, functionName: "vault" }),
    ]);
    return getAddress(v) === getAddress(vault) ? op : null;
  });
  const verify = deps?.verify ?? ((a: { address: Address; message: string; signature: Hex }) => pub.verifyMessage(a));
  const hits = new Map<string, number[]>(); // ip -> request times (10 per minute)

  return async function handle(req: IncomingMessage, res: ServerResponse) {
    const origin = req.headers.origin;
    const okOrigin = !origin || ALLOWED_ORIGINS.includes(origin);
    if (origin && okOrigin) {
      res.setHeader("access-control-allow-origin", origin);
      res.setHeader("vary", "Origin");
      res.setHeader("access-control-allow-methods", "GET, POST, OPTIONS");
      res.setHeader("access-control-allow-headers", "content-type");
      res.setHeader("access-control-max-age", "600");
    }
    if (req.method === "OPTIONS") return void (okOrigin ? res.writeHead(204).end() : res.writeHead(403).end());
    if (!okOrigin) return send(res, 403, { ok: false, error: "origin not allowed" });
    try {
      if (req.method === "GET") {
        const r = await db.query("SELECT vault, name FROM vault_names ORDER BY vault");
        return send(res, 200, { ok: true, names: Object.fromEntries(r.rows.map((x) => [x.vault, x.name])) });
      }
      if (req.method !== "POST") return send(res, 405, { ok: false, error: "GET or POST only" });
      const ip = String(req.headers["x-forwarded-for"] ?? req.socket.remoteAddress ?? "?").split(",")[0].trim();
      const now = Date.now();
      const recent = (hits.get(ip) ?? []).filter((t) => now - t < 60_000);
      if (recent.length >= 10) return send(res, 429, { ok: false, error: "too many requests, wait a minute" });
      hits.set(ip, [...recent, now]);
      if (hits.size > 5000) hits.clear();

      let body: { vault?: unknown; name?: unknown; signature?: unknown };
      try {
        let s = "";
        for await (const c of req) {
          s += c;
          if (s.length > 2000) return send(res, 413, { ok: false, error: "body too large" });
        }
        body = JSON.parse(s);
      } catch {
        return send(res, 400, { ok: false, error: "bad json" });
      }
      const vaultRaw = String(body.vault ?? "");
      if (!isAddress(vaultRaw, { strict: false })) return send(res, 400, { ok: false, error: "invalid vault" });
      const name = cleanName(body.name);
      if (name === null) return send(res, 400, { ok: false, error: `name must be at most ${NAME_MAX} characters, no control characters` });
      if (name !== body.name) return send(res, 400, { ok: false, error: "name must be trimmed and single-spaced (sign the cleaned name)" });
      const signature = String(body.signature ?? "");
      if (!isHex(signature) || signature.length < 132) return send(res, 400, { ok: false, error: "invalid signature" });
      const vault = getAddress(vaultRaw.toLowerCase());

      let curator: Address;
      try {
        curator = await readCurator(vault);
      } catch {
        return send(res, 404, { ok: false, error: "not a vault (curator() failed)" });
      }
      let ok = await verify({ address: curator, message: nameMessage(vault, name), signature: signature as Hex }).catch(() => false);
      // Backed vaults: the curator is a BackedCurator contract; its operator (who picks the ranges) may name the vault.
      if (!ok) {
        const op = await readOperator(curator, vault).catch(() => null);
        if (op) ok = await verify({ address: op, message: nameMessage(vault, name), signature: signature as Hex }).catch(() => false);
      }
      if (!ok) return send(res, 401, { ok: false, error: "signature is not from this vault's curator" });

      const v = vault.toLowerCase();
      if (name === "") await db.query("DELETE FROM vault_names WHERE vault=$1", [v]);
      else
        await db.query(
          "INSERT INTO vault_names (vault, name, curator, sig) VALUES ($1,$2,$3,$4) ON CONFLICT (vault) DO UPDATE SET name=EXCLUDED.name, curator=EXCLUDED.curator, sig=EXCLUDED.sig, ts=now()",
          [v, name, curator.toLowerCase(), signature],
        );
      log("names", `${v} -> ${JSON.stringify(name)}`);
      return send(res, 200, { ok: true, vault: v, name: name || null });
    } catch (e) {
      log("names", `error: ${errMsg(e)}`);
      return send(res, 500, { ok: false, error: "internal error" });
    }
  };
}
