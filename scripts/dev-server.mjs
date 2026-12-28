import { spawn } from 'node:child_process';

function run(cmd, args) {
  return new Promise((resolve, reject) => {
    const p = spawn(cmd, args, { stdio: 'inherit', shell: true });
    p.on('exit', (code) => (code === 0 ? resolve() : reject(new Error(`Exit ${code}`))));
  });
}

await run('npm', ['run', 'build:server']);
const srv = spawn('node', ['dist-server/server/index.js'], { stdio: 'inherit' });
process.on('SIGINT', () => {
  srv.kill('SIGINT');
  process.exit(0);
});
srv.on('exit', (code) => process.exit(code ?? 0));
