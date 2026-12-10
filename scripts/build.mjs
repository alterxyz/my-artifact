import { readFile, writeFile, mkdir, copyFile, readdir, rename, realpath, lstat } from 'node:fs/promises';
import { fileURLToPath } from 'node:url';
import { resolve, relative, dirname, isAbsolute } from 'node:path';

const root = fileURLToPath(new URL('../', import.meta.url));
const out = resolve(root, 'dist');
const escape = value => String(value).replace(/[&<>"']/g, char => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[char]);
const items = JSON.parse(await readFile(resolve(root, 'artifacts.json'), 'utf8'));
if (!Array.isArray(items)) throw new Error('artifacts.json must contain an array.');
const slugs = new Set();
const pages = [];
const cards = [];
const coverAssets = new Map();
const llmsRows = [];
const SITE = 'https://artifact.alterxyz.com';
const COVER_EXTENSIONS = ['.webp', '.png', '.jpg', '.jpeg', '.avif'];
// Head tags a shared or saved artifact page needs: icons, description,
// canonical address and the Open Graph / X card. Each is added only when the
// page does not carry it already, so the page's own choices win.
function headTags(html, item, pageUrl, coverUrl) {
  const end = html.search(/<\/head>/i);
  if (end < 0) throw new Error(`Missing closing head: ${item.slug}`);
  const head = html.slice(0, end);
  const tags = [];
  if (!/<link[^>]+rel=["']?(?:shortcut )?icon(?![\w-])/i.test(head)) tags.push('<link rel="icon" href="/favicon.svg" type="image/svg+xml">');
  if (!/rel=["']apple-touch-icon["']/i.test(head)) tags.push('<link rel="apple-touch-icon" href="/apple-touch-icon.png">');
  if (!/<meta[^>]+name=["']description["']/i.test(head)) tags.push(`<meta name="description" content="${escape(item.description)}">`);
  if (!/rel=["']canonical["']/i.test(head)) tags.push(`<link rel="canonical" href="${pageUrl}">`);
  const og = { 'og:type': 'article', 'og:site_name': 'Alterxyz Artifacts', 'og:title': item.title, 'og:description': item.description, 'og:url': pageUrl };
  // A tag counts as present whether the page wrote it with property= or name=.
  const declares = key => new RegExp(`(?:property|name)=["']?${key}["'\\s>]`, 'i').test(head);
  // The cover goes in only when the page names no image of its own.
  if (coverUrl && !declares('og:image')) Object.assign(og, { 'og:image': coverUrl, 'og:image:alt': item.cover_alt });
  for (const [property, content] of Object.entries(og)) {
    if (!declares(property)) tags.push(`<meta property="${property}" content="${escape(content)}">`);
  }
  if (!declares('twitter:card')) tags.push(`<meta name="twitter:card" content="${coverUrl ? 'summary_large_image' : 'summary'}">`);
  return { at: end, tags };
}
const pngSignature = Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]);
async function checkedPng(name, width, height) {
  const bytes = await readFile(resolve(root, 'site', name));
  if (bytes.length < 24 || !bytes.subarray(0, 8).equals(pngSignature)) throw new Error(`site/${name} is not a PNG. Run \`bun run og\`.`);
  const size = [bytes.readUInt32BE(16), bytes.readUInt32BE(20)];
  if (size[0] !== width || size[1] !== height) throw new Error(`site/${name} is ${size.join(' x ')}, not ${width} x ${height}. Run \`bun run og\`.`);
}
// llms.txt (llmstxt.org): the collection as plain Markdown for language models.
const llmsLine = value => String(value).replace(/\s+/g, ' ').trim();
// Parentheses are percent-encoded so an external URL cannot end the Markdown link early.
const llmsLink = (label, url) => `[${llmsLine(String(label).replace(/[\[\]]/g, ' '))}](${new URL(url).href.replaceAll('(', '%28').replaceAll(')', '%29')})`;
async function publicFile(input, extensions, label) {
  if (typeof input !== 'string') throw new Error(`Invalid ${label} path.`);
  const source = resolve(root, input);
  const sourceRelative = relative(root, source);
  if (!sourceRelative.startsWith('artifacts/') || sourceRelative.split(/[\\/]/).some(part => part.startsWith('.')) || !extensions.some(extension => sourceRelative.endsWith(extension))) throw new Error(`Only explicit ${label} files inside artifacts/ may be published.`);
  const publicRoot = resolve(root, 'artifacts');
  if ((await lstat(publicRoot)).isSymbolicLink()) throw new Error('artifacts/ must be a real public-source directory.');
  const publicRelative = relative(await realpath(publicRoot), await realpath(source));
  if (publicRelative.startsWith('..') || isAbsolute(publicRelative)) throw new Error(`Public ${label} must not link outside artifacts/.`);
  return source;
}
for (const item of items) {
  if (!/^[a-z0-9]+(?:-[a-z0-9]+)*$/.test(item.slug) || slugs.has(item.slug)) throw new Error(`Invalid or duplicate slug: ${item.slug}`);
  slugs.add(item.slug);
  for (const field of ['title', 'description', 'category', 'format', 'added']) if (typeof item[field] !== 'string' || !item[field].trim()) throw new Error(`Missing ${field}: ${item.slug}`);
  if (!/^\d{4}-\d{2}-\d{2}$/.test(item.added)) throw new Error(`Invalid added date: ${item.slug}`);
  if (Boolean(item.file) === Boolean(item.url)) throw new Error(`Choose exactly one file or url: ${item.slug}`);
  let href;
  if (item.file) {
    const source = await publicFile(item.file, ['.html'], 'HTML');
    const original = await readFile(source, 'utf8');
    if (!original.includes('</body>')) throw new Error(`Missing closing body: ${item.slug}`);
    const backLink = '<nav aria-label="返回索引与源码" style="max-width:46rem;margin:0 auto;padding:0 1.25rem 2rem;font:13px/1.6 system-ui,sans-serif"><a href="/" style="display:inline-block;padding:6px 0;color:inherit;text-decoration:underline;text-underline-offset:4px">← 返回 Artifacts 索引</a><p>© 2026 <a href="https://alterxyz.com/" style="display:inline-block;padding:4px 0;color:inherit">alterxyz</a> · AGPL-3.0-or-later · 无担保 · <a href="https://github.com/alterxyz/my-artifact" style="display:inline-block;padding:4px 0;color:inherit">源码与商业授权</a></p></nav>';
    href = `/artifacts/${item.slug}/`;
    const coverExtension = typeof item.cover === 'string' ? COVER_EXTENSIONS.find(extension => item.cover.endsWith(extension)) : undefined;
    const { at, tags } = headTags(original, item, `${SITE}${href}`, coverExtension && `${SITE}/artifacts/${item.slug}/cover${coverExtension}`);
    const withHead = tags.length ? `${original.slice(0, at)}${tags.join('\n')}\n${original.slice(at)}` : original;
    pages.push({ path: `artifacts/${item.slug}/index.html`, content: withHead.replace('</body>', `${backLink}\n</body>`) });
  } else {
    const target = new URL(item.url);
    if (!['https:', 'http:'].includes(target.protocol)) throw new Error(`External artifacts need an HTTP(S) URL: ${item.slug}`);
    href = target.href;
  }
  let coverPreview;
  if (item.cover !== undefined) {
    if (typeof item.cover_alt !== 'string' || !item.cover_alt.trim()) throw new Error(`Missing cover_alt: ${item.slug}`);
    const extensions = COVER_EXTENSIONS;
    const source = await publicFile(item.cover, extensions, 'cover image');
    const extension = extensions.find(extension => source.endsWith(extension));
    const path = `artifacts/${item.slug}/cover${extension}`;
    coverAssets.set(path, source);
    coverPreview = `<img class="cover-image" src="/${path}" alt="${escape(item.cover_alt)}" loading="lazy" decoding="async">`;
  }
  const preview = coverPreview ?? (item.slug === 'psychoactive-substances'
    ? `<span class="preview-caption">A THOUGHT EXPERIMENT</span><div class="ladder" aria-hidden="true">${['#cfe6d8','#a9d3be','#e9d8a6','#e7b87e','#e3a07a','#c8674f','#9b5c8c','#6e1e3a'].map((color, index) => `<span style="--step:${color};--height:${36 + index * 15}px"></span>`).join('')}</div><div class="preview-foot"><span>从零开始，重新分级</span><span>01 — 08</span></div>`
    : `<span class="preview-caption">${escape(item.category)}</span><span style="font:72px Georgia,serif;opacity:.45" aria-hidden="true">↗</span><div class="preview-foot"><span>${escape(item.format)}</span><span>ARTIFACT</span></div>`);
  llmsRows.push({ added: item.added, index: llmsRows.length, line: `- ${llmsLink(item.title, item.file ? `https://artifact.alterxyz.com${href}` : href)}: ${llmsLine(item.description)} (${llmsLine(item.category)}, ${llmsLine(item.format)}, ${item.added})` });
  cards.push({ added: item.added, index: cards.length, html: `<a class="work" href="${escape(href)}"${item.url ? ' rel="noopener noreferrer"' : ''}><div class="preview${coverPreview ? ' preview-image' : ''}">${preview}</div><div class="work-content"><div class="work-meta"><span class="category">${escape(item.category)}</span><time datetime="${escape(item.added)}">${escape(item.added.replaceAll('-', '.'))}</time></div><h3>${escape(item.title)}</h3><p class="work-description">${escape(item.description)}</p><div class="work-bottom"><span class="format">${escape(item.format)}${item.url ? ' · 外部页面' : ' · HTML'}</span><span class="open-link">打开作品 <span class="open-arrow" aria-hidden="true">↗</span></span></div></div></a>` });
}
// Newest collection date first; later manifest entries win same-day ties.
const orderedCards = cards.sort((a, b) => b.added.localeCompare(a.added) || b.index - a.index);
// The first cover on the page is the largest thing on screen at load: fetch it first.
const firstCover = orderedCards.find(card => card.html.includes(' loading="lazy" decoding="async"'));
if (firstCover) firstCover.html = firstCover.html.replace(' loading="lazy" decoding="async"', ' fetchpriority="high" decoding="async"');
const template = await readFile(resolve(root, 'site/index.html'), 'utf8');
pages.push({ path: 'index.html', content: template.replace('{{COUNT}}', String(items.length).padStart(2, '0')).replace('{{ARTIFACTS}}', orderedCards.map(card => card.html).join('\n')) });
const assetNames = ['style.css', 'favicon.svg', '404.html', 'og.png', 'apple-touch-icon.png'];
await checkedPng('og.png', 1200, 630);
await checkedPng('apple-touch-icon.png', 180, 180);
const expected = new Set([...pages.map(page => page.path), ...coverAssets.keys(), ...assetNames, '_headers', 'robots.txt', 'sitemap.xml', 'llms.txt']);
// Publish only the current allowlist. Preserve stale generated output locally,
// so removing a manifest entry cannot accidentally republish its old page.
async function existingFiles(directory, prefix = '') {
  try {
    const entries = await readdir(directory, { withFileTypes: true });
    const files = [];
    for (const entry of entries) {
      const name = prefix + entry.name;
      if (entry.isDirectory()) files.push(...await existingFiles(resolve(directory, entry.name), name + '/'));
      else files.push(name);
    }
    return files;
  } catch (error) { if (error.code === 'ENOENT') return []; throw error; }
}
const stale = (await existingFiles(out)).filter(file => !expected.has(file));
if (stale.length) {
  const archiveRoot = resolve(root, '.local/stale-builds');
  await mkdir(archiveRoot, { recursive: true });
  const destination = resolve(archiveRoot, `${Date.now()}-${process.pid}`);
  await rename(out, destination);
  console.log(`Previous generated output retained locally; ${stale.length} stale file(s) excluded from this build.`);
}
await mkdir(out, { recursive: true });
for (const page of pages) {
  const destination = resolve(out, page.path);
  await mkdir(dirname(destination), { recursive: true });
  await writeFile(destination, page.content);
}
for (const [path, source] of coverAssets) {
  const destination = resolve(out, path);
  await mkdir(dirname(destination), { recursive: true });
  await copyFile(source, destination);
}
for (const name of assetNames) await copyFile(resolve(root, 'site', name), resolve(out, name));
await writeFile(resolve(out, '_headers'), '/*\n  X-Content-Type-Options: nosniff\n  Referrer-Policy: strict-origin-when-cross-origin\n  X-Frame-Options: SAMEORIGIN\n/llms.txt\n  Content-Type: text/markdown; charset=utf-8\n');
await writeFile(resolve(out, 'robots.txt'), 'User-agent: *\nAllow: /\nSitemap: https://artifact.alterxyz.com/sitemap.xml\n');
await writeFile(resolve(out, 'sitemap.xml'), `<?xml version="1.0" encoding="UTF-8"?>\n<urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9"><url><loc>https://artifact.alterxyz.com/</loc></url>${items.filter(item => item.file).map(item => `<url><loc>https://artifact.alterxyz.com/artifacts/${item.slug}/</loc></url>`).join('')}</urlset>\n`);
const newestFirst = (a, b) => b.added.localeCompare(a.added) || b.index - a.index;
await writeFile(resolve(out, 'llms.txt'), [
  '# Alterxyz Artifacts',
  '',
  '> A collection of interactive pages, diagrams and small works by alterxyz, made from conversations, experiments and tools. Most pages are in Chinese.',
  '',
  'Each artifact is one self-contained page. Pages are personal work and come without warranty. License: AGPL-3.0-or-later; commercial licensing is available.',
  '',
  '## Artifacts',
  '',
  ...llmsRows.sort(newestFirst).map(row => row.line),
  '',
  '## Elsewhere',
  '',
  `- ${llmsLink('alterxyz.com', 'https://alterxyz.com/')}: the home page that links the blog, the artifacts and the works.`,
  `- ${llmsLink('Blog', 'https://blog.alterxyz.com/')}: essays on LLMs, agents and prompt engineering. Feed: ${llmsLink('RSS', 'https://blog.alterxyz.com/rss.xml')}`,
  `- ${llmsLink('Source', 'https://github.com/alterxyz/my-artifact')}: source code of this site and its licensing.`,
  '',
].join('\n'));
console.log(`Built ${items.length} artifact(s); ${expected.size} public files in dist/.`);
