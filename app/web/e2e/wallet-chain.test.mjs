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
const { hardenWalletConnect, timing, isSwitchTimeout, patchWalletConnectProvider, bindWagmiConfig, needsReconnect, isWrongNetworkError, sessionChainIds, isNoSessionError, isStaleSession, StaleWalletSession, dropStaleSession, sessionLooksDead, WC_REQUEST_TIMEOUT_MS, findWalletSlow, purgeOldSessions } = await import(out).finally(() => rmSync(out, { force: true }));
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
// 2. a bare chainChanged event with no answer is NOT proof the wallet switched (session must cover the chain): times out
{ const { c } = rig((a, cfg) => new Promise(() => setTimeout(() => cfg.emitter.emit('change', { chainId: 1301 }), 100)));
  await assert.rejects(c.switchChain({ chainId: 1301 }), (e) => isSwitchTimeout(e)); console.log('ok  late chainChanged alone does not count as a switch'); }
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

// Real WalletConnect chain switch: the request must reach the wallet; local success is not success.
function liveWc({ accounts = ['eip155:1:0xabc'], onRequest } = {}) {
  const store = { topic: 't' + Math.random(), namespaces: { eip155: { accounts: [...accounts], methods: ['eth_sendTransaction', 'wallet_switchEthereumChain', 'wallet_addEthereumChain'] } } };
  const sent = [];
  const client = { session: { get: () => store }, request: async (a) => { sent.push(a); return onRequest ? onRequest(a, store) : null; } };
  const rpc = { namespace: { methods: ['eth_sendTransaction'] }, request: () => Promise.resolve('0xorig') };
  const p = { chainId: 1, session: store, persist() {}, signer: { client, rpcProviders: { eip155: rpc }, setDefaultChain(c) { sent.push({ local: c }); } } };
  p.request = async () => 'orig';
  patchWalletConnectProvider(p);
  return { p, sent, store };
}
const SW = [{ chainId: '0x515' }];
{ const { p, sent, store } = liveWc({ onRequest: (a, st) => { if (a.request.method === 'wallet_switchEthereumChain') setTimeout(() => st.namespaces.eip155.accounts.push('eip155:1301:0xabc'), 150); return null; } });
  assert.equal(await p.request({ method: 'wallet_switchEthereumChain', params: SW }), null);
  assert.equal(sent[0].chainId, 'eip155:1'); assert.equal(sent[0].request.method, 'wallet_switchEthereumChain'); assert.deepEqual(sent[0].request.params, SW);
  assert.equal(p.chainId, 1301); console.log('ok  WC switch is sent to the wallet over the relay (switch request on a session chain)'); }
{ const { p, sent } = liveWc({ onRequest: () => new Promise(() => {}) }); await assert.rejects(p.request({ method: 'wallet_switchEthereumChain', params: SW }), (e) => isSwitchTimeout(e));
  assert.equal(p.chainId, 1); assert.ok(!sent.some((x) => x.local)); console.log('ok  wallet never replies -> timeout, nothing faked locally'); }
bindWagmiConfig({ chains: [{ id: 1301, name: 'Unichain Sepolia', nativeCurrency: { name: 'Ether', symbol: 'ETH', decimals: 18 }, rpcUrls: { default: { http: ['https://sepolia.unichain.org'] } } }] });
{ const { p, sent } = liveWc({ onRequest: (a, st) => { if (a.request.method === 'wallet_switchEthereumChain') throw Object.assign(new Error('Unrecognized chain ID'), { code: 4902 }); if (a.request.method === 'wallet_addEthereumChain') st.namespaces.eip155.accounts.push('eip155:1301:0xabc'); return null; } });
  await p.request({ method: 'wallet_switchEthereumChain', params: SW });
  const add = sent.find((x) => x.request?.method === 'wallet_addEthereumChain'); assert.ok(add && add.request.params[0].chainId === '0x515' && add.request.params[0].rpcUrls[0] === 'https://sepolia.unichain.org'); console.log('ok  4902 falls through to add-chain path'); }
{ const { p, sent } = liveWc({ onRequest: (a, st) => { if (a.request.method === 'wallet_switchEthereumChain') st.namespaces.eip155.accounts.push('eip155:1301:0xabc'); return null; } }); p.chainId = 1301;
  // session lacks 1301 at first: sending a tx must switch first
  await p.request({ method: 'eth_sendTransaction', params: [{ from: '0xabc', to: '0xdef' }] });
  assert.equal(sent[0].request.method, 'wallet_switchEthereumChain'); console.log('ok  eth_sendTransaction on an uncovered chain runs the real switch first'); }
{ const { p, sent } = liveWc({ accounts: ['eip155:1:0xabc', 'eip155:1301:0xabc'] }); p.chainId = 1301;
  await p.request({ method: 'eth_sendTransaction', params: [{ from: '0xabc' }] }); assert.ok(!sent.some((x) => x.request?.method === 'wallet_switchEthereumChain')); console.log('ok  covered chain: no switch before the tx'); }
assert.ok(isWrongNetworkError(Object.assign(new Error('x'), { cause: { code: -32602, message: 'unknown account' } })));
assert.ok(isWrongNetworkError({ cause: { code: -32601, message: 'method is not available' } })); assert.ok(!isWrongNetworkError(new Error('boom')));
console.log('ok  -32601/-32602 map to the wrong-network message');

// Wallet replies OK but never sends session_update: that reply is the confirmation (fast), and the memory skips later switches.
{ const { p, sent } = liveWc({ onRequest: () => null }); // session never gains 1301
  const t0 = Date.now(); await p.request({ method: 'wallet_switchEthereumChain', params: SW });
  assert.ok(Date.now() - t0 < 250 && p.chainId === 1301); console.log('ok  wallet reply without session_update resolves the switch fast');
  const n = sent.length; await p.request({ method: 'eth_sendTransaction', params: [{ from: '0xabc' }] }); await p.request({ method: 'eth_sendTransaction', params: [{ from: '0xabc' }] });
  assert.ok(!sent.slice(n).some((x) => x.request?.method === 'wallet_switchEthereumChain')); console.log('ok  second tx on the same topic sends no switch'); }
// A wrong-network error clears the memory so the next tap switches for real.
{ let fail = true; const { p, sent } = liveWc({ onRequest: () => null }); const rpc = p.signer.rpcProviders.eip155;
  rpc.request = () => (fail ? Promise.reject(Object.assign(new Error('unknown account'), { code: -32602 })) : Promise.resolve('0xok'));
  p.request = (async (a) => rpc.request(a)); // underlying request fails like MetaMask
  // re-patch over a fresh provider whose underlying request is the failing one
  const q = { ...p, __hurdlePatched: false }; q.request = async () => { if (fail) throw Object.assign(new Error('unknown account'), { code: -32602 }); return '0xok'; }; patchWalletConnectProvider(q);
  await q.request({ method: 'wallet_switchEthereumChain', params: SW });
  await assert.rejects(q.request({ method: 'eth_sendTransaction', params: [{ from: '0xabc' }] })); fail = false;
  const n = sent.length; await q.request({ method: 'eth_sendTransaction', params: [{ from: '0xabc' }] });
  assert.ok(sent.slice(n).some((x) => x.request?.method === 'wallet_switchEthereumChain')); console.log('ok  -32602 after a confirmed switch clears memory; next tx switches for real'); }
// A wallet-sent session_event chainChanged for 1301 counts as confirmation.
{ const handlers = []; const { p, sent } = liveWc({ onRequest: () => null }); p.signer.client.on = (e, f) => handlers.push(f); p.__hurdlePatched = false; patchWalletConnectProvider(p);
  handlers.forEach((f) => f({ topic: p.session.topic, params: { event: { name: 'chainChanged', data: '0x515' }, chainId: 'eip155:1301' } })); p.chainId = 1301;
  const n = sent.length; await p.request({ method: 'eth_sendTransaction', params: [{ from: '0xabc' }] });
  assert.ok(!sent.slice(n).some((x) => x.request?.method === 'wallet_switchEthereumChain')); console.log('ok  wallet-sent chainChanged 1301 counts as confirmation'); }

// Stale WalletConnect session: MetaMask answers {code: 1, message: "Invalid Id"} for a topic it no longer has.
assert.ok(isNoSessionError({ code: 1, message: 'Invalid Id' })); assert.ok(isNoSessionError({ cause: { code: 1, message: 'Invalid Id' } }));
assert.ok(!isNoSessionError(new Error('User rejected the request.'))); console.log('ok  code 1 / Invalid Id recognised as a dead session');
{ const deleted = []; const { p } = liveWc({ accounts: ['eip155:1:0xabc', 'eip155:1301:0xabc'] }); p.chainId = 1301;
  p.signer.client.session.delete = async (t) => deleted.push(t);
  const q = { ...p, __hurdlePatched: false }; q.request = async () => { throw { code: 1, message: 'Invalid Id' }; }; patchWalletConnectProvider(q);
  await assert.rejects(q.request({ method: 'eth_sendTransaction', params: [{ from: '0xabc' }] }), (e) => isStaleSession(e) && /lost this connection/.test(e.message));
  assert.deepEqual(deleted, [p.session.topic]); assert.equal(q.signer.session, undefined); console.log('ok  Invalid Id -> session removed locally, "MetaMask lost this connection"'); }
{ WC_REQUEST_TIMEOUT_MS.tx = 200; const deleted = []; const { p } = liveWc({ accounts: ['eip155:1:0xabc', 'eip155:1301:0xabc'] }); p.chainId = 1301; p.signer.client.session.delete = async (t) => deleted.push(t);
  let approve; const q = { ...p, __hurdlePatched: false }; q.request = () => new Promise((r) => (approve = r)); patchWalletConnectProvider(q);
  const t0 = Date.now(); let slow; await assert.rejects(q.request({ method: 'eth_sendTransaction', params: [{ from: '0xabc' }] }), (e) => (slow = findWalletSlow(e)) && !isStaleSession(e));
  assert.ok(Date.now() - t0 < 1000); assert.equal(deleted.length, 0); assert.equal(q.signer.session, p.signer.session);
  // the user approves after the cap: the same request still resolves with the hash, and the session was never touched
  const HASH = '0x' + 'ab'.repeat(32); approve(HASH); assert.equal(await slow.late, HASH); assert.equal(deleted.length, 0);
  console.log('ok  45 s cap: no disconnect, request stays alive, late hash arrives'); }
{ WC_REQUEST_TIMEOUT_MS.tx = 100; const deleted = []; const { p } = liveWc({ accounts: ['eip155:1:0xabc', 'eip155:1301:0xabc'] }); p.chainId = 1301; p.signer.client.session.delete = async (t) => deleted.push(t);
  let fail; const q = { ...p, __hurdlePatched: false }; q.request = () => new Promise((_, rej) => (fail = rej)); patchWalletConnectProvider(q);
  await assert.rejects(q.request({ method: 'eth_sendTransaction', params: [{}] }), (e) => Boolean(findWalletSlow(e)));
  fail({ code: 1, message: 'Invalid Id' }); await new Promise((r) => setTimeout(r, 50)); assert.equal(deleted.length, 1); console.log('ok  a late Invalid Id after the cap still cleans the session up'); WC_REQUEST_TIMEOUT_MS.tx = 45000; }
{ const { p } = liveWc(); assert.equal(sessionLooksDead(p), false); p.session.expiry = Math.floor(Date.now() / 1000) - 5; assert.equal(sessionLooksDead(p), true);
  p.session.expiry = Math.floor(Date.now() / 1000) + 600; p.signer.client.session.get = () => { throw new Error('No matching key. session topic doesn\'t exist'); }; assert.equal(sessionLooksDead(p), true); console.log('ok  expired or unknown session topic is detected on wake'); }

// A sibling SignClient's "No matching key" for a topic our store STILL has must not disconnect the active session.
{ const deleted = []; const { p } = liveWc({ accounts: ['eip155:1:0xabc', 'eip155:1301:0xabc'] }); p.chainId = 1301; p.signer.client.session.delete = async (t) => deleted.push(t);
  const q = { ...p, __hurdlePatched: false }; q.request = async () => { throw new Error('No matching key. session topic doesn\'t exist: ' + p.session.topic); }; patchWalletConnectProvider(q);
  await assert.rejects(q.request({ method: 'eth_sendTransaction', params: [{ from: '0xabc' }] }), (e) => !isStaleSession(e) && /No matching key/.test(e.message));
  assert.equal(deleted.length, 0); console.log('ok  "No matching key" while the topic is still in the store does not drop the session'); }
// ... but when the topic really is gone from the store, it does.
{ const deleted = []; const { p } = liveWc({ accounts: ['eip155:1:0xabc', 'eip155:1301:0xabc'] }); p.chainId = 1301; p.signer.client.session.delete = async (t) => deleted.push(t);
  const q = { ...p, __hurdlePatched: false }; q.signer = { ...p.signer, client: { ...p.signer.client, session: { get: () => { throw new Error('No matching key'); }, delete: async (t) => deleted.push(t) } } };
  q.request = async () => { throw new Error('No matching key. session topic doesn\'t exist: x'); }; patchWalletConnectProvider(q);
  await assert.rejects(q.request({ method: 'eth_sendTransaction', params: [{ from: '0xabc' }] }), (e) => isStaleSession(e)); assert.equal(deleted.length, 1); console.log('ok  topic missing from the store -> session dropped'); }
// purge: end every session but the active one, tell the wallet (disconnect), forget inactive pairings
{ const ended = [], pairs = []; const p = { session: { topic: 'live' }, signer: { client: { session: { getAll: () => [{ topic: 'old1' }, { topic: 'live' }, { topic: 'old2' }] }, disconnect: async ({ topic }) => ended.push(topic), core: { pairing: { getPairings: () => [{ topic: 'pa', active: true }, { topic: 'pb', active: false }], disconnect: async ({ topic }) => pairs.push(topic) } } } } };
  await purgeOldSessions(p); assert.deepEqual(ended, ['old1', 'old2']); assert.deepEqual(pairs, ['pb']); console.log('ok  old sessions and inactive pairings are purged, the active session is kept'); }
