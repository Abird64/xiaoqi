import { readFileSync } from 'node:fs';
const pkg = JSON.parse(readFileSync(new URL('../package.json', import.meta.url), 'utf8'));
console.log('type:', pkg.type ?? '(none)');
console.log('scripts:', JSON.stringify(pkg.scripts ?? {}));
