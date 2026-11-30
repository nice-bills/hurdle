// Offline check of the WalletConnect switchChain hardening with a mocked EIP-1193 provider that never (or late) emits chainChanged.
// usage: node app/web/e2e/wallet-chain.test.mjs
import { readFileSync, writeFileSync, rmSync } from 'node:fs';
import { createRequire } from 'node:module';
import { fileURLToPath } from 'node:url';
import { dirname, join } from 'node:path';
import assert from 'node:assert/strict';

const here = dirname(fileURLToPath(import.meta.url));
const require = createRequire(join(here, '../package.json'));
const ts = require('typescript');
const out = join(here, '.wallet-chain.tmp.mjs');
writeFileSync(out, ts.transpileModule(readFileSync(join(here, '../src/lib/wallet-chain.ts'), 'utf8'), { compilerOptions: { module: 'esnext', target: 'es2022' } }).outputText);
const { hardenWalletConnect, timing, isSwitchTimeout } = await import(out).finally(() => rmSync(out, { force: true }));
timing.switchMs = 300;

function rig(behaviour) {
  const listeners = new Set();
  const config = { chains: [{ id: 1301 }, { id: 1 }], emitter: { on: (_e, f) => listeners.add(f), off: (_e, f) => listeners.delete(f), emit: (_e, d) => [...listeners].forEach((f) => f(d)) } };
  const provider = { chainId: 1, request: (a) => behaviour(a, config, provider) };
  const log = [];
  const base = { type: 'walletConnect', async setup() {}, async getProvider() { return provider; }, onChainChanged(c) { log.push(c); config.emitter.emit('change', { chainId: Number(c) }); }, switchChain: async () => { throw new Error('original switchChain must not be used'); } };
  const c = hardenWalletConnect(() => base)(config);
  return { c, provider, log };
}
const sw = (a) => a.method === 'wallet_switchEthereumChain';

// 1. wallet answers, but chainChanged is never emitted (the iPhone bug)
{ const { c, provider, log } = rig(async (a) => (sw(a) ? null : undefined));
  const chain = await c.switchChain({ chainId: 1301 });
  assert.equal(chain.id, 1301); assert.equal(provider.chainId, 1301); assert.deepEqual(log, ['0x515']); console.log('ok  request resolves, no chainChanged'); }
// 2. chainChanged arrives late, request answer lost
{ const { c } = rig((a, cfg) => new Promise(() => setTimeout(() => cfg.emitter.emit('change', { chainId: 1301 }), 100)));
  assert.equal((await c.switchChain({ chainId: 1301 })).id, 1301); console.log('ok  late chainChanged'); }
// 3. nothing ever comes back: times out instead of hanging on "Confirm in Wallet"
{ const { c } = rig(() => new Promise(() => {}));
  await assert.rejects(c.switchChain({ chainId: 1301 }), (e) => isSwitchTimeout(e)); console.log('ok  total silence -> timeout error'); }
// 4. user rejection surfaces as a rejection
{ const { c } = rig(async () => { throw Object.assign(new Error('User rejected the request.'), { code: 4001 }); });
  await assert.rejects(c.switchChain({ chainId: 1301 }), (e) => /rejected/i.test(e.name + e.message)); console.log('ok  user rejection'); }
