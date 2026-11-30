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
const { hardenWalletConnect, timing, isSwitchTimeout, patchWalletConnectProvider, needsReconnect } = await import(out).finally(() => rmSync(out, { force: true }));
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

// MetaMask SDK: never fake the chain, never claim a switch the wallet did not make.
function sdkRig(chainOf) {
  const config = { chains: [{ id: 1301, name: 'U', nativeCurrency: {}, rpcUrls: { default: { http: ['x'] } } }], emitter: { on() {}, off() {}, emit() {} } };
  const calls = [];
  const provider = { getChainId: () => chainOf(), request: async (a) => { calls.push(a.method); return a.method === 'eth_chainId' ? chainOf() : null; } };
  const log = [];
  const base = { type: 'metaMask', async getProvider() { return provider; }, getChainId: async () => 1301 /* RainbowKit's fake fallback */, onChainChanged: (c) => log.push(c), switchChain: async () => { throw new Error('orig'); } };
  return { c: hardenWalletConnect(() => base)(config), calls, log };
}
{ const { c } = sdkRig(() => '0x1'); assert.equal(await c.getChainId(), 1); console.log('ok  SDK getChainId reports mainnet, not 1301'); }
{ const { c } = sdkRig(() => '0x1'); await assert.rejects(c.switchChain({ chainId: 1301 }), (e) => isSwitchTimeout(e)); console.log('ok  SDK switch while wallet stays on 0x1 -> error, not success'); }
{ let id = '0x1'; const { c, calls, log } = sdkRig(() => id); setTimeout(() => (id = '0x515'), 200);
  assert.equal((await c.switchChain({ chainId: 1301 })).id, 1301); assert.equal(calls[0], 'wallet_addEthereumChain'); assert.deepEqual(log, ['0x515']); console.log('ok  SDK switch resolves once the wallet reports 0x515'); }

// The WalletConnect provider must not echo wallet chain events back as an unprefixed wallet_switchEthereumChain ("1", "515").
{ const { c, provider } = rig(async () => null); let echoed = 0; provider.switchEthereumChain = () => echoed++;
  await c.setup(); provider.switchEthereumChain(1); assert.equal(echoed, 0); console.log('ok  provider switch echo disabled'); }

// eth_sendTransaction through a restored WalletConnect session whose eip155 namespace has no `methods` (the 19:17 iPhone failure).
function wcProvider({ withRpc = true, sessionMethods } = {}) {
  const rpc = { namespace: { chains: ['eip155:1301'] }, request(t) { return this.namespace.methods.includes(t.request.method) ? Promise.resolve('0xhash') : Promise.reject(new Error('http')); } };
  const p = { chainId: 1301, session: sessionMethods ? { namespaces: { eip155: { methods: sessionMethods } } } : undefined, signer: { rpcProviders: withRpc ? { eip155: rpc } : {}, setDefaultChain() {} } };
  p.request = async (a) => { if (!withRpc) throw new TypeError("undefined is not an object (evaluating 'this.namespace.methods.includes')"); return rpc.request({ request: a }); };
  return p;
}
{ const p = wcProvider({ sessionMethods: ['eth_sendTransaction', 'personal_sign'] }); patchWalletConnectProvider(p);
  assert.equal(await p.request({ method: 'eth_sendTransaction', params: [{}] }), '0xhash'); console.log('ok  eth_sendTransaction works on a namespace without methods (from session)'); }
{ const p = wcProvider(); patchWalletConnectProvider(p);
  assert.equal(await p.request({ method: 'eth_sendTransaction', params: [{}] }), '0xhash'); console.log('ok  eth_sendTransaction works with default methods'); }
{ const p = wcProvider({ withRpc: false }); patchWalletConnectProvider(p);
  await assert.rejects(p.request({ method: 'eth_sendTransaction', params: [{}] }), (e) => needsReconnect(e) && /Reconnect your wallet/.test(e.message)); console.log('ok  unrecoverable session -> "Reconnect your wallet"'); }
