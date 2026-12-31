// Compiles a set of contracts with solc 0.8.24. `dir` is a folder in contracts/, or pass `files` (paths from the repo
// root) to compile the repo's own contracts. `ozV4` resolves OpenZeppelin to 4.9. Returns { ContractName: { abi, bytecode } } plus the exact input,
// which is what Basescan and Sourcify need for verification.
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import solc from 'solc';

const ROOT = path.dirname(fileURLToPath(import.meta.url));

// The deployed address and Basescan verification both depend on the exact compiler, so refuse any other version.
const SOLC = '0.8.24+commit.e11b9ed9';
if (!solc.version().startsWith(SOLC)) throw new Error(`Expected solc ${SOLC}, got ${solc.version()}. Run npm ci.`);

export function compile(dir, { evmVersion = 'shanghai', runs = 50_000, viaIR = false, ozV4 = false, files }  = {}) {
  const base = path.join(ROOT, 'contracts', dir);
  const paths = files ? files.map((f) => path.join(ROOT, '..', f))
    : fs.readdirSync(base).filter((f) => f.endsWith('.sol')).map((f) => path.join(base, f));
  const sources = Object.fromEntries(paths.map((p) => [path.basename(p), { content: fs.readFileSync(p, 'utf8') }]));
  const input = {
    language: 'Solidity',
    sources,
    settings: {
      evmVersion, viaIR, optimizer: { enabled: true, runs },
      outputSelection: { '*': { '*': ['abi', 'evm.bytecode.object', 'evm.deployedBytecode.object'] } },
    },
  };
  const read = (p) => {
    try {
      const content = fs.readFileSync(path.join(ROOT, 'node_modules', ozV4 ? p.replace('@openzeppelin/contracts', 'openzeppelin-v4') : p), 'utf8');
      input.sources[p] ??= { content };
      return { contents: content };
    } catch { return { error: `not found: ${p}` }; }
  };
  const out = JSON.parse(solc.compile(JSON.stringify(input), { import: read }));
  const own = (e) => !e.sourceLocation?.file?.startsWith('@');
  const errors = (out.errors || []).filter((e) => e.severity === 'error');
  if (errors.length) throw new Error(errors.map((e) => e.formattedMessage).join('\n'));
  const warnings = (out.errors || []).filter(own).map((e) => e.formattedMessage);
  const contracts = {};
  for (const byName of Object.values(out.contracts)) {
    for (const [name, c] of Object.entries(byName)) {
      contracts[name] = { abi: c.abi, bytecode: '0x' + c.evm.bytecode.object, size: c.evm.deployedBytecode.object.length / 2 };
    }
  }
  return { contracts, input, warnings };
}
