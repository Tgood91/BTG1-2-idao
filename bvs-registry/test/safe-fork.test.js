// A real 2-of-3 Safe (v1.4.1 contracts already on Base) signs a trade. Runs on a local fork: nothing is sent to Base.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { ethers } from 'ethers';
process.env.FORK = '1';
const { deploy, signers, now, reverts, TYPES, virtues, domainOf } = await import('./helpers.js');
const { compile } = await import('../compile.js');

const SINGLETON = '0x41675C099F32341bf84BFc5382aF534df5C7461a';
const FACTORY = '0x4e1DCf7AD4e460CfD30791CCC4F9c8a4f820ec67';
const HANDLER = '0xfd0732Dc9E303f09fCEf3a7388Ad10A83459Ec99';

test('a 2-of-3 Safe is a valid recorder; one owner alone is not', async () => {
  const [a, b, c, trader, relayer] = await signers();
  const safeAbi = new ethers.Interface(['function setup(address[],uint256,address,bytes,address,address,uint256,address)']);
  const factory = new ethers.Contract(FACTORY, [
    'function createProxyWithNonce(address,bytes,uint256) returns (address)',
    'event ProxyCreation(address indexed proxy, address singleton)'], a);
  const Z = ethers.ZeroAddress;
  const init = safeAbi.encodeFunctionData('setup', [[a, b, c].map((s) => s.address), 2, Z, '0x', HANDLER, Z, 0, Z]);
  const rc = await (await factory.createProxyWithNonce(SINGLETON, init, 777n)).wait();
  const safe = rc.logs.map((l) => { try { return factory.interface.parseLog(l); } catch { return null; } })
    .find((l) => l?.name === 'ProxyCreation').args.proxy;

  const token = await deploy(compile('mocks').contracts.MockVotes, a, true);
  const reg = await deploy(compile('base').contracts.BushidoVirtueRegistryMultisig, a, safe, [safe], await token.getAddress());
  const t = { trader: trader.address, fromToken: Z, toToken: Z, inputAmount: 1n, outputAmount: 1n,
    virtues: virtues(9, 8, 8, 9, 10), txHash: ethers.id('safe'), nonce: 0n, deadline: (await now()) + 3600 };
  const digest = ethers.TypedDataEncoder.hash(domainOf(await reg.getAddress()), TYPES, t);
  assert.equal(await reg.hashTrade(t), digest);

  // Owners sign the Safe's own wrapper around the digest, as the Safe app does.
  const owners = [a, b].sort((x, y) => (x.address.toLowerCase() < y.address.toLowerCase() ? -1 : 1));
  const sigs = await Promise.all(owners.map((o) => o.signTypedData({ chainId: 8453, verifyingContract: safe },
    { SafeMessage: [{ type: 'bytes', name: 'message' }] }, { message: digest })));

  await reverts(reg.connect(relayer).recordTrade(t, safe, sigs[0]), 'InvalidSignature', reg.interface);
  await (await reg.connect(relayer).recordTrade(t, safe, ethers.concat(sigs))).wait();
  assert.equal(await reg.honorOf(trader.address), 88n);
});
