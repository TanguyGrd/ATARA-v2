import { readFileSync } from 'node:fs';
const { engines } = JSON.parse(readFileSync(new URL('../package.json', import.meta.url), 'utf8'));
const range = /^>=(\d+)\.(\d+)\.(\d+) <(\d+)$/.exec(engines.node);
const actual = /^v(\d+)\.(\d+)\.(\d+)$/.exec(process.version);
let supported = false;
if (range && actual) {
  const [, major, minor, patch] = actual.map(Number);
  supported = major < Number(range[4]) && (major > Number(range[1]) ||
    (major === Number(range[1]) && (minor > Number(range[2]) || (minor === Number(range[2]) && patch >= Number(range[3])))));
}
if (!supported) {
  process.stderr.write(`UNSUPPORTED_NODE_VERSION: required ${engines.node}; received ${process.version}\n`);
  process.exit(1);
}
