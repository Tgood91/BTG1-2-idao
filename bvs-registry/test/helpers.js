import { createRequire } from 'node:module';
import { ethers } from 'ethers';
process.env.HARDHAT_CONFIG ??= new URL('../hardhat.config.cjs', import.meta.url).pathname;
const hre = createRequire(import.meta.url)('hardhat');

export const DAY = 86400;
export const WEEK = 7 * DAY;
export const E18 = 10n ** 18n;
export const provider = new ethers.BrowserProvider(hre.network.provider, undefined, { cacheTimeout: -1 });
export const rpc = (method, params = []) => hre.network.provider.send(method, params);
export const signers = async () => Promise.all((await rpc('eth_accounts')).map((a) => provider.getSigner(a)));
export const now = async () => Number((await rpc('eth_getBlockByNumber', ['latest', false])).timestamp);
export async function warp(seconds) { await rpc('evm_increaseTime', [seconds]); await rpc('evm_mine'); }
export async function deploy({ abi, bytecode }, signer, ...args) {
  const c = await new ethers.ContractFactory(abi, bytecode, signer).deploy(...args);
  await c.waitForDeployment();
  return c;
}
/** Asserts that a call reverts with this custom error name or message. */
export async function reverts(promise, expected, iface) {
  try { const tx = await promise; if (tx?.wait) await tx.wait(); } catch (e) {
    let name = '';
    const data = e.data ?? e.info?.error?.data?.data ?? e.info?.error?.data ?? e.error?.data;
    if (iface && typeof data === 'string') name = iface.parseError(data)?.name ?? '';
    const text = `${name} ${e.revert?.name ?? ''} ${e.message}`;
    if (text.includes(expected)) return;
    throw new Error(`expected revert "${expected}", got: ${text.slice(0, 400)}`);
  }
  throw new Error(`expected revert "${expected}", but it succeeded`);
}
export const TYPES = {
  Trade: [
    ['address', 'trader'], ['address', 'fromToken'], ['address', 'toToken'], ['uint256', 'inputAmount'],
    ['uint256', 'outputAmount'], ['Virtues', 'virtues'], ['bytes32', 'txHash'], ['uint256', 'nonce'], ['uint256', 'deadline'],
  ].map(([type, name]) => ({ type, name })),
  Virtues: ['gi', 'yu', 'jin', 'rei', 'makoto'].map((name) => ({ type: 'uint8', name })),
};
export const virtues = (gi, yu, jin, rei, makoto) => ({ gi, yu, jin, rei, makoto });
export const domainOf = (address, chainId = 8453) =>
  ({ name: 'BushidoVirtueRegistry', version: '1', chainId, verifyingContract: address });
