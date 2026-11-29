import { makePublicClient } from "../src/chain.js";
import { makeKeeper } from "../src/keeper.js";
const db: any = { query: async () => ({ rows: [], rowCount: 0 }) };
const k = makeKeeper(db, makePublicClient())!;
await k.tick();
await k.tick();
process.exit(0);
