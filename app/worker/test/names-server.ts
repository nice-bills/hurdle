// Local POST /name for browser tests: real signature check, curator() stubbed to CURATOR. Not used in production.
import { createServer } from "node:http";
import { readFileSync } from "node:fs";
import { PGlite } from "@electric-sql/pglite";
import { verifyMessage, type Address } from "viem";
const { makeNames } = await import("../src/names.js");
const pg = await PGlite.create();
await pg.exec(readFileSync(new URL("../schema.sql", import.meta.url), "utf8"));
const h = makeNames({ query: (q: string, p?: unknown[]) => pg.query(q, p) } as never, { readCurator: async () => process.env.CURATOR as Address, verify: (a) => verifyMessage(a) });
createServer((req, res) => void h(req, res)).listen(Number(process.env.PORT ?? 8799), () => console.log("names test server up"));
