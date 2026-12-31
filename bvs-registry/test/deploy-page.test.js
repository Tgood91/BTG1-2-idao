// The deploy page has no build step, so check that its constants still match the contract and the deployment files.
import fs from 'node:fs';
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { ethers } from 'ethers';

const at = (p) => fs.readFileSync(new URL(`../${p}`, import.meta.url), 'utf8');
const page = at('deploy/index.html');
const constant = (name) => page.match(new RegExp(`const ${name} = '(0x[0-9a-fA-F]+)'`))[1];

test('deploy page: address, roles and selectors match the contract', () => {
  const data = at('build/safe-custom-data.txt').trim();
  const [admin, recorders, token] = ethers.AbiCoder.defaultAbiCoder()
    .decode(['address', 'address[]', 'address'], '0x' + at('build/constructor-args.txt').trim());
  const salt = ethers.dataSlice(data, 0, 32);
  assert.equal(constant('REGISTRY'), ethers.getCreate2Address(constant('FACTORY'), salt, ethers.keccak256(ethers.dataSlice(data, 32))));
  assert.ok(data.endsWith(at('build/constructor-args.txt').trim()));
  assert.equal(constant('SAFE'), admin);
  assert.deepEqual([constant('SAFE'), constant('WALLET')], [...recorders]);
  assert.equal(constant('WRUNES'), token);
  assert.equal(constant('RECORDER_ROLE'), ethers.id('RECORDER_ROLE'));
  const abi = new ethers.Interface(at('build/registry-abi.json'));
  const selectors = [...page.match(/const SEL = \{(.+)\};/)[1].matchAll(/(\w+): '(0x\w{8})'/g)];
  assert.equal(selectors.length, 4);
  for (const [, name, selector] of selectors) assert.equal(selector, abi.getFunction(name).selector, name);
  const batch = JSON.parse(at('build/safe-deploy-registry.json')).transactions;
  assert.deepEqual([batch.length, batch[0].to, batch[0].data], [1, constant('FACTORY'), data]);
});
