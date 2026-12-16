import { spawn } from 'child_process';
import path from 'path';
import { fileURLToPath } from 'url';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const rootDir = path.resolve(__dirname, '..');

const apiProc = spawn(process.execPath, [path.join(rootDir, 'scripts', 'local-dev-server.mjs')], {
  cwd: rootDir,
  stdio: 'inherit',
  env: { ...process.env, LOCAL_API_PORT: '3000' },
});

const viteBin = path.join(rootDir, 'node_modules', 'vite', 'bin', 'vite.js');
const viteProc = spawn(process.execPath, [viteBin, '--host', '127.0.0.1', '--port', '5173'], {
  cwd: rootDir,
  stdio: 'inherit',
  env: { ...process.env, VITE_LOCAL_SANDBOX: 'true' },
});

function shutdown() {
  apiProc.kill();
  viteProc.kill();
  process.exit(0);
}

process.on('SIGINT', shutdown);
process.on('SIGTERM', shutdown);
apiProc.on('exit', (code) => {
  if (code) console.error('Local API Server dừng với mã:', code);
  viteProc.kill();
  process.exit(code || 0);
});
viteProc.on('exit', (code) => {
  apiProc.kill();
  process.exit(code || 0);
});
