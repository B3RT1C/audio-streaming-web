// Fails the build/deploy when the built index.html would not load its files under /musica/.
// Usage: node scripts/ci/check-base-href.mjs [path/to/index.html]
import { readFileSync } from 'node:fs';

const path = process.argv[2] ?? 'dist/music-streaming-web/browser/index.html';
const expected = '/musica/';
let html;
try {
  html = readFileSync(path, 'utf8');
} catch {
  console.error(`BASE HREF CHECK FAILED: cannot read ${path}`);
  process.exit(1);
}
const match = /<base\s+href="([^"]*)"/i.exec(html);
const href = match?.[1];
if (href !== expected) {
  console.error(`BASE HREF CHECK FAILED: ${path} has <base href="${href ?? '(none)'}">, expected "${expected}". Build with the production configuration (baseHref ${expected}).`);
  process.exit(1);
}
const rootAssets = [...html.matchAll(/(?:src|href)="(\/[^"]*)"/gi)].map((m) => m[1]).filter((u) => !u.startsWith(expected));
if (rootAssets.length > 0) {
  console.error(`BASE HREF CHECK FAILED: files referenced from the server root: ${rootAssets.join(', ')}`);
  process.exit(1);
}
console.log(`BASE HREF OK: ${path} -> ${expected}`);
