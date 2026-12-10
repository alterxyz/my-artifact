// Renders the site's two raster images with headless Chrome:
// - site/og.png (1200 x 630), the preview shown when the index is shared,
//   from scripts/og-card.html;
// - site/apple-touch-icon.png (180 x 180), the icon iOS uses for a saved
//   page, from site/favicon.svg drawn edge to edge (iOS rounds the corners).
// Needs Google Chrome; set CHROME to use another Chromium binary. Each image
// is written to a temporary folder first and replaces the committed one only
// when it is a PNG of the right size.
import { execFileSync } from 'node:child_process';
import { existsSync, mkdtempSync, readFileSync, writeFileSync, renameSync, rmSync, copyFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { join, resolve } from 'node:path';

const root = fileURLToPath(new URL('../', import.meta.url));
const chrome = process.env.CHROME ?? '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome';
if (!existsSync(chrome)) throw new Error(`Chrome not found at ${chrome}. Set CHROME to a Chromium binary.`);

const signature = Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]);
function checkPng(bytes, width, height, name) {
  if (bytes.length < 24 || !bytes.subarray(0, 8).equals(signature)) throw new Error(`${name}: Chrome did not write a PNG.`);
  const size = [bytes.readUInt32BE(16), bytes.readUInt32BE(20)];
  if (size[0] !== width || size[1] !== height) throw new Error(`${name}: ${size.join(' x ')}, not ${width} x ${height}.`);
}

const work = mkdtempSync(join(tmpdir(), 'my-artifact-og-'));
function render(page, width, height, target) {
  const shot = join(work, 'shot.png');
  rmSync(shot, { force: true });
  execFileSync(chrome, [
    '--headless=new', '--disable-gpu', '--hide-scrollbars', '--no-first-run',
    `--user-data-dir=${join(work, 'profile')}`,
    '--force-device-scale-factor=1',
    `--window-size=${width},${height}`,
    '--virtual-time-budget=3000',
    `--screenshot=${shot}`,
    pathToFileURL(page).href,
  ], { stdio: 'ignore' });
  if (!existsSync(shot)) throw new Error(`${target}: Chrome wrote no screenshot.`);
  const png = readFileSync(shot);
  checkPng(png, width, height, target);
  const out = resolve(root, target);
  copyFileSync(shot, `${out}.new`);
  renameSync(`${out}.new`, out);
  console.log(`Wrote ${target}, ${width} x ${height}, ${Math.round(png.length / 1024)} KiB.`);
}

try {
  render(resolve(root, 'scripts/og-card.html'), 1200, 630, 'site/og.png');
  const icon = readFileSync(resolve(root, 'site/favicon.svg'), 'utf8')
    .replace(/(<rect\b[^>]*?)\srx="[^"]*"/, '$1')
    .replace('<svg ', '<svg width="180" height="180" ');
  const iconPage = join(work, 'icon.html');
  writeFileSync(iconPage, `<!doctype html><html><head><meta charset="utf-8"><style>html,body{margin:0;width:180px;height:180px;overflow:hidden}svg{display:block}</style></head><body>${icon}</body></html>`);
  render(iconPage, 180, 180, 'site/apple-touch-icon.png');
} finally {
  rmSync(work, { recursive: true, force: true });
}
