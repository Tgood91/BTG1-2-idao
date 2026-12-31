// Builds build/safe-deploy-registry.json for the Safe app's Transaction Builder. The Safe deploys the registry
// through the standard CREATE2 factory, so no deployer key is needed and the address is known beforehand.
// Then it rehearses exactly that transaction through the real Safe on a local fork of Base. Nothing is sent to Base.
import fs from 'node:fs';
import { ethers } from 'ethers';
process.env.FORK = '1';
const { provider, rpc } = await import('./test/helpers.js');
const { compile } = await import('./compile.js');

const SAFE = '0x2c46cb71717134E44095b68Da7437E9ba06342C5';
const WALLET = '0x4DC07B1c2167CC1aAAa75424b3229Bc55C6186f8';
const WRUNES = '0x4Eb63A8b02d0BDc538Ab78c5A3C3bDb0a25FcfBC';
const FACTORY = '0x4e59b44847b379578588920cA78FbF26c0B4956C';
const { contracts, input } = compile('base');
const EXPECTED = '0xA88Bb57A9Eba0A977f1Ec884a55C091E7Ec2aaBA'; // changes with any change to code, settings or arguments
const C = contracts.BushidoVirtueRegistryMultisig;
const args = ethers.AbiCoder.defaultAbiCoder().encode(['address', 'address[]', 'address'], [SAFE, [SAFE, WALLET], WRUNES]);
const initcode = ethers.concat([C.bytecode, args]);
const salt = ethers.ZeroHash;
const registry = ethers.getCreate2Address(FACTORY, salt, ethers.keccak256(initcode));
if (registry !== EXPECTED) throw new Error(`Address is ${registry}, expected ${EXPECTED}: the build changed`);
const data = ethers.concat([salt, initcode]);

// The Transaction Builder's own checksum, so that it does not warn about an edited file.
const ser = (j) => Array.isArray(j) ? `[${j.map(ser).join(',')}]`
  : j && typeof j === 'object' ? `{${JSON.stringify(Object.keys(j).sort())}${Object.keys(j).sort().map((k) => `${ser(j[k])},`).join('')}}`
    : JSON.stringify(j === undefined ? null : j);
const batch = { version: '1.0', chainId: '8453', createdAt: Date.now(),
  meta: { name: 'Deploy Bushido Virtue Registry', description: `Deploys BushidoVirtueRegistryMultisig to ${registry}`,
    txBuilderVersion: '1.16.5', createdFromSafeAddress: SAFE, createdFromOwnerAddress: '' },
  transactions: [{ to: FACTORY, value: '0', data, contractMethod: null, contractInputsValues: null }] };
batch.meta.checksum = ethers.id(ser({ ...batch, meta: { ...batch.meta, name: null } }));

const safe = new ethers.Contract(SAFE, ['function getOwners() view returns (address[])', 'function nonce() view returns (uint256)',
  'function getModulesPaginated(address,uint256) view returns (address[],address)',
  'function execTransaction(address,uint256,bytes,uint8,uint256,uint256,uint256,address,address,bytes) payable returns (bool)'], provider);
const [owner] = await safe.getOwners();
console.log('Safe modules:', (await safe.getModulesPaginated('0x0000000000000000000000000000000000000001', 10))[0].join() || 'none');
if (await provider.getCode(registry) !== '0x') throw new Error(`Already deployed at ${registry}`);
await rpc('hardhat_impersonateAccount', [owner]);
await rpc('hardhat_setBalance', [owner, '0xde0b6b3a7640000']);
const Z = ethers.ZeroAddress;
const call = safe.interface.encodeFunctionData('execTransaction', [FACTORY, 0, data, 0, 0, 0, 0, Z, Z,
  ethers.concat([ethers.zeroPadValue(owner, 32), ethers.ZeroHash, '0x01'])]);
const hash = await rpc('eth_sendTransaction', [{ from: owner, to: SAFE, data: call, gas: '0x5b8d80' }]);
const rc = await rpc('eth_getTransactionReceipt', [hash]);
const reg = new ethers.Contract(registry, C.abi, provider);
const R = ethers.id('RECORDER_ROLE');
const checks = {
  'transaction succeeded': rc.status === '0x1',
  'registry has code at the predicted address': await provider.getCode(registry) !== '0x',
  'admin is the Safe': await reg.defaultAdmin() === SAFE,
  'Safe is a recorder': await reg.hasRole(R, SAFE),
  'wallet is a recorder': await reg.hasRole(R, WALLET),
  'voting token is your WRunes': await reg.votingToken() === WRUNES,
};
for (const [k, ok] of Object.entries(checks)) console.log(ok ? 'ok  ' : 'FAIL', k);
if (Object.values(checks).includes(false)) process.exit(1);
fs.mkdirSync('build', { recursive: true });
fs.writeFileSync('build/safe-deploy-registry.json', JSON.stringify(batch, null, 2));
fs.writeFileSync('build/standard-input.json', JSON.stringify(input));
fs.writeFileSync('build/safe-custom-data.txt', data + '\n'); // the same transaction, to paste by hand
fs.writeFileSync('build/registry-abi.json', JSON.stringify(C.abi, null, 2) + '\n');
fs.writeFileSync('build/constructor-args.txt', args.slice(2) + '\n');
console.log(`registry ${registry}\ngas ${Number(rc.gasUsed)}\ncalldata bytes ${(call.length - 2) / 2}`);
