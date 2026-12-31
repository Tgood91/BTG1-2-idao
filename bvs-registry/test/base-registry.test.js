// The new Base contracts against every line of the spec.
import { test, before, beforeEach } from 'node:test';
import assert from 'node:assert/strict';
import { ethers } from 'ethers';
import { compile } from '../compile.js';
import { deploy, signers, warp, now, reverts, rpc, TYPES, virtues, domainOf, E18, DAY, WEEK } from './helpers.js';

let base, mocks, admin, recorder, trader, relayer, other, reg, token, addr, snap, iface, txSeq = 0;
const TOKEN = '0x' + '22'.repeat(20);
const EXAMPLE = virtues(9, 8, 8, 9, 10);
const PERFECT = virtues(10, 10, 10, 10, 10);

before(async () => {
  base = compile('base').contracts; mocks = compile('mocks').contracts;
  [admin, recorder, trader, relayer, other] = await signers();
  token = await deploy(mocks.MockVotes, admin, true);
  reg = await deploy(base.BushidoVirtueRegistryMultisig, admin, admin.address, [recorder.address], await token.getAddress());
  addr = await reg.getAddress(); iface = reg.interface;
  await (await token.mint(trader.address, 1000n * E18)).wait();
  await (await token.connect(trader).delegate(trader.address)).wait();
  snap = await rpc('evm_snapshot');
});
beforeEach(async () => { await rpc('evm_revert', [snap]); snap = await rpc('evm_snapshot'); });

async function make(v, over = {}) {
  const who = over.trader ?? trader.address;
  return { trader: who, fromToken: TOKEN, toToken: TOKEN, inputAmount: 5n, outputAmount: 6n, virtues: v,
    txHash: ethers.id(`tx${txSeq++}`), nonce: await reg.nonces(who), deadline: (await now()) + 3600, ...over };
}
const sign = (t, by = recorder, domain = domainOf(addr)) => by.signTypedData(domain, TYPES, t);
const send = async (t, sig, signer = recorder.address) => (await reg.connect(relayer).recordTrade(t, signer, sig)).wait();
const trade = async (v, over) => { const t = await make(v, over); await send(t, await sign(t)); return t; };
const fails = (p, name) => reverts(p, name, iface);

test('spec example: 9,8,8,9,10 -> honor 88 -> 1,000 tokens = 1,880 votes', async () => {
  await trade(EXAMPLE);
  assert.equal(await reg.honorOf(trader.address), 88n);
  assert.equal(await reg.getVotes(trader.address), 1880n * E18);
});
test('no trades -> 1.0x; perfect honor -> exactly 2.0x; weigh never exceeds 2.0x', async () => {
  assert.equal(await reg.getVotes(trader.address), 1000n * E18);
  await trade(PERFECT);
  assert.equal(await reg.getVotes(trader.address), 2000n * E18);
  assert.equal(await reg.weigh(1000, 999999), 2000n);
});
test('zero tokens -> zero votes, even with perfect honor', async () => {
  await trade(PERFECT, { trader: other.address });
  assert.equal(await reg.getVotes(other.address), 0n);
});
test('honor matches a JS model on 300 random inputs and rejects anything above 10', async () => {
  const r = () => Math.floor(Math.random() * 11);
  await Promise.all(Array.from({ length: 300 }, async () => {
    const v = [r(), r(), r(), r(), r()];
    assert.equal(await reg.tradeHonorBps(v), BigInt(v.reduce((a, b) => a + b) * 200), String(v));
  }));
  for (let i = 0; i < 5; i++) {
    const v = [5, 5, 5, 5, 5]; v[i] = 11;
    await fails(reg.tradeHonorBps(v), 'VirtueOutOfRange');
  }
});
test('several trades: running mean with no v1-style rounding loss', async () => {
  for (let i = 0; i < 12; i++) await trade(PERFECT);
  assert.equal(await reg.honorBps(trader.address), 10000n);
  await trade(virtues(0, 0, 0, 0, 0));
  assert.equal(await reg.honorBps(trader.address), 9230n); // 120000 / 13
});
test('decay: 1 honor point per full idle week, floor 0', async () => {
  await trade(EXAMPLE);
  const t0 = await now();
  const at = async (s) => { await rpc('evm_setNextBlockTimestamp', [t0 + s]); await rpc('evm_mine'); return reg.honorBps(trader.address); };
  assert.equal(await at(WEEK - 1), 8800n);
  assert.equal(await at(WEEK), 8700n);
  assert.equal(await at(10 * WEEK), 7800n);
  assert.equal(await reg.getVotes(trader.address), 1780n * E18);
  assert.equal(await at(88 * WEEK), 0n);
  assert.equal(await at(4000 * WEEK), 0n);
  assert.equal(await reg.getVotes(trader.address), 1000n * E18);
});
test('a new trade ends the idle penalty, and its quality counts in the average', async () => {
  await trade(PERFECT);
  await warp(50 * WEEK);
  assert.equal(await reg.honorBps(trader.address), 5000n);
  await trade(EXAMPLE);
  assert.equal(await reg.honorBps(trader.address), 9400n); // (100 + 88) / 2
});
test('patience: one good trade a month for 3 years keeps honor at 84-88', async () => {
  for (let month = 0; month < 36; month++) {
    await trade(EXAMPLE);
    assert.equal(await reg.honorBps(trader.address), 8800n, `after trade ${month + 1}`);
    await warp(30 * DAY);
    assert.equal(await reg.honorBps(trader.address), 8400n, `a month after trade ${month + 1}`);
  }
});
test('snapshot: trades and decay after the snapshot do not change past votes', async () => {
  await trade(EXAMPLE);
  await warp(2 * WEEK);
  const t = (await now()) - 1;
  const before = await reg.getPastVotes(trader.address, t);
  assert.equal(before, 1870n * E18);
  await trade(PERFECT);
  await warp(30 * WEEK);
  assert.equal(await reg.getPastVotes(trader.address, t), before);
  await fails(reg.pastHonorBps(trader.address, (await now()) + 5), 'TimepointNotInPast');
});
test('snapshot before the first trade gives plain token votes', async () => {
  await warp(100); const t = (await now()) - 1;
  await trade(PERFECT);
  assert.equal(await reg.getPastVotes(trader.address, t), 1000n * E18);
});
test('nonce: replay, reuse and skipping ahead are rejected; nonces are per trader', async () => {
  const t = await make(EXAMPLE); const sig = await sign(t);
  await send(t, sig);
  await fails(send(t, sig), 'TradeAlreadyRecorded');
  const reused = { ...t, txHash: ethers.id('reused') };
  await fails(send(reused, await sign(reused)), 'InvalidAccountNonce');
  const ahead = await make(EXAMPLE, { nonce: 5n });
  await fails(send(ahead, await sign(ahead)), 'InvalidAccountNonce');
  assert.equal(await reg.nonces(trader.address), 1n);
  assert.equal(await reg.nonces(other.address), 0n);
});
test('the same source transaction cannot be scored twice, even with a fresh nonce and signature', async () => {
  const t = await trade(EXAMPLE);
  const again = await make(EXAMPLE, { txHash: t.txHash });
  await fails(send(again, await sign(again)), 'TradeAlreadyRecorded');
});
test('changing any signed field breaks the signature', async () => {
  const t = await make(EXAMPLE); const sig = await sign(t);
  const changes = { trader: other.address, fromToken: other.address, toToken: other.address, inputAmount: 9n, outputAmount: 9n,
    virtues: PERFECT, txHash: ethers.id('x'), deadline: t.deadline + 1 };
  for (const [k, v] of Object.entries(changes)) await fails(send({ ...t, [k]: v }, sig), 'InvalidSignature');
});
test('signatures for another chain or another contract are rejected', async () => {
  const t = await make(EXAMPLE);
  await fails(send(t, await sign(t, recorder, domainOf(addr, 143))), 'InvalidSignature');
  await fails(send(t, await sign(t, recorder, domainOf(other.address))), 'InvalidSignature');
});
test('only recorders count: self-signed, impersonated, expired and revoked signatures fail', async () => {
  const t = await make(EXAMPLE);
  await fails(send(t, await sign(t, trader), trader.address), 'SignerNotRecorder');
  await fails(send(t, await sign(t, trader)), 'InvalidSignature');
  const late = await make(EXAMPLE, { deadline: (await now()) - 1 });
  await fails(send(late, await sign(late)), 'SignatureExpired');
  await (await reg.connect(admin).revokeRole(await reg.RECORDER_ROLE(), recorder.address)).wait();
  await fails(send(t, await sign(t)), 'SignerNotRecorder');
});
test('roles: the admin is not a recorder, outsiders cannot grant, admin transfer waits 2 days', async () => {
  const R = await reg.RECORDER_ROLE();
  assert.equal(await reg.hasRole(R, admin.address), false);
  await fails(reg.connect(other).grantRole(R, other.address), 'AccessControlUnauthorizedAccount');
  await (await reg.connect(admin).beginDefaultAdminTransfer(other.address)).wait();
  await fails(reg.connect(other).acceptDefaultAdminTransfer(), 'AccessControlEnforcedDefaultAdminDelay');
  await warp(2 * DAY + 1);
  await (await reg.connect(other).acceptDefaultAdminTransfer()).wait();
  assert.equal(await reg.defaultAdmin(), other.address);
});
test('two recorders: either one alone can sign, including a wallet with EIP-7702 code', async () => {
  const r2 = await deploy(base.BushidoVirtueRegistryMultisig, admin, admin.address, [recorder.address, other.address], await token.getAddress());
  // The delegation 0x4DC07B1c2167CC1aAAa75424b3229Bc55C6186f8 has on Base, placed on a test key.
  await rpc('hardhat_setCode', [other.address, '0xef0100490aac77c960b0569c8e446ac7e12490bd44ca1d']);
  let nonce = 0n;
  for (const by of [recorder, other]) {
    const t = await make(EXAMPLE, { nonce: nonce++ });
    await (await r2.connect(relayer).recordTrade(t, by.address, await sign(t, by, domainOf(await r2.getAddress())))).wait();
  }
  assert.equal(await r2.tradeCount(trader.address), 2n);
});
test('constructor refuses a block-number token and a missing or zero recorder', async () => {
  const bad = await deploy(mocks.MockVotes, admin, false);
  const C = base.BushidoVirtueRegistryMultisig;
  await fails(deploy(C, admin, admin.address, [recorder.address], await bad.getAddress()), 'TokenClockNotTimestamp');
  for (const list of [[], [recorder.address, ethers.ZeroAddress]])
    await fails(deploy(C, admin, admin.address, list, await token.getAddress()), 'InvalidRecorder');
});
test('RISK, by design: tokens delegated to a high-honor account get that account\'s multiplier', async () => {
  await trade(PERFECT, { trader: other.address });
  await (await token.connect(trader).delegate(other.address)).wait();
  assert.equal(await reg.getVotes(other.address), 2000n * E18);
});
