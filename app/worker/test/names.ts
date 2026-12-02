// POST /name: curator-signed vault names. PGlite + a local HTTP server, fake curator() read, real EIP-191 signatures.
import assert from "node:assert/strict";
import { createServer } from "node:http";
import { readFileSync } from "node:fs";
import { PGlite } from "@electric-sql/pglite";
import { verifyMessage, type Address } from "viem";
import { privateKeyToAccount, generatePrivateKey } from "viem/accounts";
const { makeNames, nameMessage, cleanName } = await import("../src/names.js");

const pg = await PGlite.create();
await pg.exec(readFileSync(new URL("../schema.sql", import.meta.url), "utf8"));
const db = { query: (sql: string, p?: unknown[]) => pg.query(sql, p) } as never;

const curator = privateKeyToAccount(generatePrivateKey());
const other = privateKeyToAccount(generatePrivateKey());
const operator = privateKeyToAccount(generatePrivateKey()); // a BackedCurator operator: may name its vault
const VAULT = "0x7854B8DEF4707C7969ABB2070D8E42418D43171F" as Address;
const handler = makeNames(db, {
  readCurator: async (v) => { if (v.toLowerCase() !== VAULT.toLowerCase()) throw new Error("revert"); return curator.address; },
  readOperator: async (_c, v) => (v.toLowerCase() === VAULT.toLowerCase() ? operator.address : null),
  verify: (a) => verifyMessage(a),
});
const server = createServer((req, res) => void handler(req, res)).listen(0);
const port = (server.address() as { port: number }).port;
const post = async (b: unknown, origin?: string) => {
  const r = await fetch(`http://127.0.0.1:${port}/name`, { method: "POST", headers: { "content-type": "application/json", ...(origin ? { origin } : {}) }, body: JSON.stringify(b) });
  return { status: r.status, body: await r.json() };
};
const sign = (acct: typeof curator, vault: string, name: string) => acct.signMessage({ message: nameMessage(vault, name) });

assert.equal(cleanName("  Blue   Chip  "), "Blue Chip");
assert.equal(cleanName("x".repeat(33)), null);
assert.equal(cleanName("bad‮name"), null);

// the curator sets a name (vault in any case: the message uses lowercase)
let r = await post({ vault: VAULT, name: "Blue Chip", signature: await sign(curator, VAULT, "Blue Chip") });
assert.equal(r.status, 200, JSON.stringify(r.body));
assert.equal(r.body.name, "Blue Chip");
// someone else cannot
r = await post({ vault: VAULT, name: "Scam", signature: await sign(other, VAULT, "Scam") });
assert.equal(r.status, 401);
// a backed vault's operator can (the curator is its BackedCurator contract); then the curator restores the name
r = await post({ vault: VAULT, name: "Op Name", signature: await sign(operator, VAULT, "Op Name") });
assert.equal(r.status, 200, JSON.stringify(r.body));
r = await post({ vault: VAULT, name: "Blue Chip", signature: await sign(curator, VAULT, "Blue Chip") });
assert.equal(r.status, 200, JSON.stringify(r.body));
// a signature for another name does not carry over
r = await post({ vault: VAULT, name: "Scam", signature: await sign(curator, VAULT, "Blue Chip") });
assert.equal(r.status, 401);
// too long, untrimmed, unknown vault, foreign origin
r = await post({ vault: VAULT, name: "x".repeat(33), signature: await sign(curator, VAULT, "x".repeat(33)) });
assert.equal(r.status, 400);
r = await post({ vault: VAULT, name: " Blue", signature: await sign(curator, VAULT, " Blue") });
assert.equal(r.status, 400);
r = await post({ vault: "0x0000000000000000000000000000000000000001", name: "A", signature: await sign(curator, "0x0000000000000000000000000000000000000001", "A") });
assert.equal(r.status, 404);
r = await post({ vault: VAULT, name: "A", signature: await sign(curator, VAULT, "A") }, "https://evil.example");
assert.equal(r.status, 403);

let g = await (await fetch(`http://127.0.0.1:${port}/names`)).json();
assert.deepEqual(g.names, { [VAULT.toLowerCase()]: "Blue Chip" });
// rename, then clear with an empty name
r = await post({ vault: VAULT, name: "Steady 2%", signature: await sign(curator, VAULT, "Steady 2%") });
assert.equal(r.status, 200);
assert.equal((await pg.query<{ name: string }>("SELECT name FROM vault_names")).rows[0].name, "Steady 2%");
r = await post({ vault: VAULT, name: "", signature: await sign(curator, VAULT, "") });
assert.equal(r.status, 200);
g = await (await fetch(`http://127.0.0.1:${port}/names`)).json();
assert.deepEqual(g.names, {});
server.close();
console.log("names: ok");
process.exit(0);
