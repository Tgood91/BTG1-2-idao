// What the EXISTING contracts do against the spec. "GAP" = the spec is not met; the test pins the actual behaviour.
import { test, before } from 'node:test';
import assert from 'node:assert/strict';
import { ethers } from 'ethers';
import { compile } from '../compile.js';
process.env.HARDFORK = 'cancun'; // the repo builds these for cancun
const { deploy, signers, provider, rpc, warp, now, reverts, E18, DAY } = await import('./helpers.js');

const T = '0x' + '11'.repeat(20);
const H = (n) => ethers.zeroPadValue(ethers.toBeHex(n), 32);
let owner, trader, whale, other, v1, idao;

before(async () => {
  [owner, trader, whale, other] = await signers();
  v1 = compile('monad-v1', { runs: 200, ozV4: true }).contracts;
  idao = compile('', { evmVersion: 'cancun', runs: 200, viaIR: true, files: ['BushidoVirtueAccessControl.sol', 'VirtueAuditRegistry.sol',
    'MyGovernance.sol', 'IDAOBTG1.sol', 'IDAOBTG2.sol', 'WrappedRunesVotes.sol', 'test/MockRunes.sol'] }).contracts;
});

const record = (c, who, v, tx) => c.recordTrade(who, T, T, 1, 1, v, H(tx), 'base').then((t) => t.wait());

test('v1 GAP: inputs 9,8,8,9,10 give honor 4, not 88', async () => {
  const c = await deploy(v1.BushidoVirtueRegistry, owner);
  await record(c, trader.address, [9, 8, 8, 9, 10], 1);
  assert.equal(await c.honorScores(trader.address), 4n);
});

test('v1 GAP: perfect 10s never get past honor 7, so no tier (60+) can ever be reached', async () => {
  const c = await deploy(v1.BushidoVirtueRegistry, owner);
  for (let i = 0; i < 40; i++) await record(c, trader.address, [10, 10, 10, 10, 10], i);
  assert.equal(await c.honorScores(trader.address), 7n);
  assert.equal(await c.getHonorTier(trader.address), 0n);
});

test('v1 GAP: virtueDecayPerDay is 1 but nothing ever applies it', async () => {
  const c = await deploy(v1.BushidoVirtueRegistry, owner);
  await record(c, trader.address, [9, 8, 8, 9, 10], 1);
  await warp(365 * DAY);
  assert.equal(await c.virtueDecayPerDay(), 1n);
  assert.equal(await c.honorScores(trader.address), 4n);
});

test('v1 GAP: no signature, nonce or replay check: the same trade can be recorded twice', async () => {
  const c = await deploy(v1.BushidoVirtueRegistry, owner);
  await record(c, trader.address, [9, 8, 8, 9, 10], 1);
  await record(c, trader.address, [9, 8, 8, 9, 10], 1);
  assert.equal(await c.tradeCount(trader.address), 2n);
  const names = v1.BushidoVirtueRegistry.abi.map((x) => x.name || '');
  assert.ok(!names.some((n) => /nonce|votes|weight/i.test(n)));
});

test('v1 ok: only the controller may record, and scores above 10 are rejected', async () => {
  const c = await deploy(v1.BushidoVirtueRegistry, owner);
  await reverts(record(c.connect(trader), trader.address, [1, 1, 1, 1, 1], 1), 'Only controller');
  await reverts(record(c, trader.address, [11, 1, 1, 1, 1], 1), 'Invalid virtue scores');
});

async function dao() {
  const RUNES = '0x68E63f682AB383A9132317349125fF7618C96e01';
  const mock = await deploy(idao.MockRunes, owner);
  await rpc('hardhat_setCode', [RUNES, await provider.getCode(await mock.getAddress())]);
  const runes = new ethers.Contract(RUNES, idao.MockRunes.abi, owner);
  const wr = await deploy(idao.WrappedRunesVotes, owner);
  const reg = await deploy(idao.VirtueAuditRegistry, owner, owner.address);
  const lock = await deploy(idao.TimelockController ?? (() => { throw new Error('no timelock'); })(), owner, 0, [], [], owner.address);
  const gov = await deploy(idao.MyGovernance, owner, await wr.getAddress(), await lock.getAddress(), await reg.getAddress());
  await (await runes.mint(trader.address, 1000n * E18)).wait();
  await (await runes.connect(trader).approve(await wr.getAddress(), 1000n * E18)).wait();
  await (await wr.connect(trader).depositFor(trader.address, 1000n * E18)).wait();
  await (await wr.connect(trader).delegate(trader.address)).wait();
  await warp(10);
  const score = (who, tx) => reg.recordTrade(who, T, T, 1, 1, 900, 800, 800, 900, 1000, H(tx)).then((t) => t.wait());
  return { reg, gov, score, snapshot: (await now()) - 1 };
}

test('repo GAP: 9,8,8,9,10 with 1,000 tokens gives 1,004.4 votes, not 1,880', async () => {
  const { gov, score, snapshot } = await dao();
  await score(trader.address, 1);
  assert.equal(await gov.getVotes(trader.address, snapshot), 10044n * E18 / 10n);
});

test('repo GAP: scores add up instead of averaging, and replaying ONE trade reaches 2.0x', async () => {
  const { gov, score, snapshot } = await dao();
  for (let i = 0; i < 228; i++) await score(trader.address, 1);
  assert.equal(await gov.getVotes(trader.address, snapshot), 2000n * E18);
});

test('repo GAP: a score recorded after the snapshot changes votes, and nothing decays', async () => {
  const { gov, score, snapshot } = await dao();
  assert.equal(await gov.getVotes(trader.address, snapshot), 1000n * E18);
  await score(trader.address, 1);
  const after = await gov.getVotes(trader.address, snapshot);
  assert.ok(after > 1000n * E18);
  await warp(365 * DAY);
  assert.equal(await gov.getVotes(trader.address, snapshot), after);
});

test('repo ok: zero tokens gives zero votes, and only a recorder may record', async () => {
  const { reg, gov, score, snapshot } = await dao();
  await score(other.address, 1);
  assert.equal(await gov.getVotes(other.address, snapshot), 0n);
  await reverts(reg.connect(trader).recordTrade(trader.address, T, T, 1, 1, 1, 1, 1, 1, 1, H(1)),
    'UnauthorizedVirtueScoreUpdate', new ethers.Interface(['error UnauthorizedVirtueScoreUpdate(address)']));
});
