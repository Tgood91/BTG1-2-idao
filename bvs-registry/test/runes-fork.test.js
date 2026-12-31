// The real Runes and WRunes contracts on Base drive voting weight. Runs on a local fork only.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { ethers } from 'ethers';
process.env.FORK = '1';
const { deploy, signers, now, rpc, TYPES, virtues, domainOf, E18, reverts } = await import('./helpers.js');
const { compile } = await import('../compile.js');

const RUNES = '0x68E63f682AB383A9132317349125fF7618C96e01';
const WRUNES = '0x4Eb63A8b02d0BDc538Ab78c5A3C3bDb0a25FcfBC';
const WRAPPER = ['function depositFor(address,uint256) returns (bool)', 'function withdrawTo(address,uint256) returns (bool)',
  'function delegate(address)'];
const ERC20 = ['function balanceOf(address) view returns (uint256)', 'function approve(address,uint256) returns (bool)',
  'function getVotes(address) view returns (uint256)', 'function CLOCK_MODE() view returns (string)'];

/** Gives `who` Runes on the fork by finding the token's balance slot. Transfers then run the token's real code. */
async function fund(runes, who, amount) {
  const pad = (x) => ethers.zeroPadValue(x, 32);
  const bases = [...Array(60).keys()].map((i) => ethers.toBeHex(i, 32));
  bases.push('0x52c63247e1f47db19d5ce0460030c497f067ca4cebf71ba98eeadabe20bace00'); // OpenZeppelin v5 upgradeable
  const slots = bases.map((b) => ethers.keccak256(ethers.concat([pad(who), b])));
  slots.push(ethers.keccak256(ethers.concat([who, ethers.toBeHex(0x87a211a2, 12)]))); // Solady, both packings
  slots.push(ethers.keccak256(ethers.concat(['0x' + '00'.repeat(8) + '87a211a2', who])));
  for (const slot of slots) {
    const old = await rpc('eth_getStorageAt', [RUNES, slot, 'latest']);
    await rpc('hardhat_setStorageAt', [RUNES, slot, ethers.toBeHex(amount, 32)]);
    if (await runes.balanceOf(who) === amount) return;
    await rpc('hardhat_setStorageAt', [RUNES, slot, old]);
  }
  throw new Error('Runes balance slot not found');
}

test('1,000 real Runes, wrapped, with honor 88 = 1,880 votes; unwrapping removes them', async () => {
  const [admin, recorder, trader] = await signers();
  const runes = new ethers.Contract(RUNES, ERC20, trader);
  await fund(runes, trader.address, 1000n * E18);
  const { BushidoVirtueRegistryMultisig } = compile('base').contracts;
  const w = WRUNES; const wr = new ethers.Contract(w, WRAPPER, trader);
  await assert.rejects(deploy(BushidoVirtueRegistryMultisig, admin, admin.address, [recorder.address], RUNES)); // no vote history
  const reg = await deploy(BushidoVirtueRegistryMultisig, admin, admin.address, [recorder.address], w);

  const held = await runes.balanceOf(w);
  await (await runes.approve(w, 1000n * E18)).wait();
  await (await wr.connect(trader).depositFor(trader.address, 1000n * E18)).wait();
  assert.equal(await runes.balanceOf(w), held + 1000n * E18); // no transfer fee: the wrapper is fully backed
  assert.equal(await reg.getVotes(trader.address), 0n); // not counted until the holder delegates
  await (await wr.connect(trader).delegate(trader.address)).wait();

  const t = { trader: trader.address, fromToken: RUNES, toToken: w, inputAmount: 1n, outputAmount: 1n,
    virtues: virtues(9, 8, 8, 9, 10), txHash: ethers.id('r'), nonce: 0n, deadline: (await now()) + 3600 };
  await (await reg.recordTrade(t, recorder.address, await recorder.signTypedData(domainOf(await reg.getAddress()), TYPES, t))).wait();
  assert.equal(await reg.getVotes(trader.address), 1880n * E18);

  await (await wr.connect(trader).withdrawTo(trader.address, 1000n * E18)).wait();
  assert.equal(await runes.balanceOf(trader.address), 1000n * E18);
  assert.equal(await reg.getVotes(trader.address), 0n);
});
