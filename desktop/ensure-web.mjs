/**
 * Keeps the Angular dev server up for the desktop window.
 * If it is already listening, this process just waits.
 */
const page = 'http://127.0.0.1:4200/';

const up = await fetch(page, { signal: AbortSignal.timeout(1500) }).then((response) => response.ok).catch(() => false);
if (!up) {
  const { spawn } = await import('node:child_process');
  const child = spawn('npx', ['ng', 'serve', '--host', '127.0.0.1', '--port', '4200'], {
    stdio: 'inherit',
    shell: true,
  });
  child.on('exit', (code) => process.exit(code ?? 0));
}

setInterval(() => {}, 1 << 30);
