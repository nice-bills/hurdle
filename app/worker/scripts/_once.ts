import { makePublicClient } from "../src/chain.js";
import { makeCurator } from "../src/curator.js";
const db: any = { query: async () => ({ rows: [], rowCount: 0 }) };
const c = makeCurator(db, makePublicClient())!;
await c.tick(true);
process.exit(0);
