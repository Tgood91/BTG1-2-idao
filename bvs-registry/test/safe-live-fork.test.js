// The live Safe (0x2c46…, v1.5.0, 1-of-2) on a local fork of Base, signing a trade through ERC-1271.
// Reads Base over RPC and sends nothing to it.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { ethers } from 'ethers';
process.env.FORK = '1';
const { deploy, signers, now, rpc, provider, reverts, TYPES, virtues, domainOf, E18 } = await import('./helpers.js');
const { compile } = await import('../compile.js');

const SAFE = '0x2c46cb71717134E44095b68Da7437E9ba06342C5';
const SAFE_ABI = ['function approveHash(bytes32)', 'function getOwners() view returns (address[])',
  'function getThreshold() view returns (uint256)', 'function domainSeparator() view returns (bytes32)',
  'function isValidSignature(bytes32,bytes) view returns (bytes4)'];

test('the live Safe can sign a trade as recorder; an unapproved signature cannot', async () => {
  const [deployer, , trader, relayer] = await signers();
  const safe = new ethers.Contract(SAFE, SAFE_ABI, provider);
  const [owners, threshold, domainSep] = await Promise.all([safe.getOwners(), safe.getThreshold(), safe.domainSeparator()]);
  assert.equal(threshold, 1n); // 1-of-2: one owner alone can sign. Pinned so a later change to the Safe is noticed.

  // Confirm the Safe's EIP-712 domain is chainId + verifyingContract, which is what the message hash below assumes.
  const coder = ethers.AbiCoder.defaultAbiCoder();
  assert.equal(domainSep, ethers.keccak256(coder.encode(['bytes32', 'uint256', 'address'],
    [ethers.id('EIP712Domain(uint256 chainId,address verifyingContract)'), 8453n, SAFE])));

  const { BushidoVirtueRegistryMultisig } = compile('base').contracts;
  const wrunes = '0x4Eb63A8b02d0BDc538Ab78c5A3C3bDb0a25FcfBC';
  const reg = await deploy(BushidoVirtueRegistryMultisig, deployer, SAFE, [SAFE], wrunes);
  assert.equal(await reg.defaultAdmin(), SAFE);

  const t = { trader: trader.address, fromToken: wrunes, toToken: wrunes, inputAmount: 1n, outputAmount: 1n,
    virtues: virtues(9, 8, 8, 9, 10), txHash: ethers.id('live-safe'), nonce: 0n, deadline: (await now()) + 3600 };
  const digest = await reg.hashTrade(t);
  assert.equal(digest, ethers.TypedDataEncoder.hash(domainOf(await reg.getAddress()), TYPES, t));

  // A pre-validated signature: owner approves the Safe's wrapped message hash on-chain, as the Safe app can.
  const safeMsgHash = ethers.TypedDataEncoder.hash({ chainId: 8453, verifyingContract: SAFE },
    { SafeMessage: [{ type: 'bytes', name: 'message' }] }, { message: digest });
  const preValidated = (owner) => ethers.concat([ethers.zeroPadValue(owner, 32), ethers.ZeroHash, '0x01']);

  await reverts(reg.connect(relayer).recordTrade(t, SAFE, preValidated(owners[0])), 'InvalidSignature', reg.interface);

  await rpc('hardhat_impersonateAccount', [owners[0]]);
  await rpc('hardhat_setBalance', [owners[0], '0x' + (10n ** 18n).toString(16)]);
  // Sent as a raw impersonated transaction: this provider's getSigner() only serves unlocked accounts.
  await rpc('eth_sendTransaction', [{ from: owners[0], to: SAFE, gas: '0x7a120',
    data: safe.interface.encodeFunctionData('approveHash', [safeMsgHash]) }]);
  assert.equal(await safe.isValidSignature(digest, preValidated(owners[0])), '0x1626ba7e');

  await (await reg.connect(relayer).recordTrade(t, SAFE, preValidated(owners[0]))).wait();
  assert.equal(await reg.honorOf(trader.address), 88n);

  // The second owner never approved, so their pre-validated signature is not accepted.
  const second = { ...t, txHash: ethers.id('second'), nonce: 1n };
  await reverts(reg.connect(relayer).recordTrade(second, SAFE, preValidated(owners[1])), 'InvalidSignature', reg.interface);
});
