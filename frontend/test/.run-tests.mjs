import { execFileSync } from 'node:child_process';
try {
  console.log(execFileSync('node', ['--test'], { cwd: new URL('..', import.meta.url).pathname, encoding: 'utf8' }));
} catch (e) {
  console.log('EXIT', e.status);
  console.log(e.stdout ?? '');
  console.log(e.stderr ?? '');
}
