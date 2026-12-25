#!/usr/bin/env node
import { chromium } from 'playwright';
import fs from 'node:fs/promises';
import path from 'node:path';

const argv = process.argv.slice(2);
const get = (key, fallback) => {
  const i = argv.indexOf(key);
  return i >= 0 && argv[i + 1] ? argv[i + 1] : fallback;
};
const startUrl = get('--url', process.env.AUDIT_URL);
if (!startUrl) {
  console.error('Usage: npm run audit -- --url https://example.com [--max-pages 150] [--out audit-results]');
  process.exit(2);
}
const origin = new URL(startUrl).origin;
const maxPages = Math.max(1, Number(get('--max-pages', '150')) || 150);
const outDir = path.resolve(get('--out', 'audit-results'));
const screenshotsDir = path.join(outDir, 'screenshots');
const normalize = (raw, base) => {
  try {
    const u = new URL(raw, base);
    if (!['http:', 'https:'].includes(u.protocol) || u.origin !== origin) return null;
    u.hash = '';
    for (const key of [...u.searchParams.keys()]) if (key.startsWith('utm_')) u.searchParams.delete(key);
    while (u.pathname.length > 1 && u.pathname.endsWith('/')) u.pathname = u.pathname.slice(0, -1);
    return u.href;
  } catch { return null; }
};
const report = {
  target: startUrl, startedAt: new Date().toISOString(), pages: [],
  brokenLinks: [], summary: {}
};
const queue = [normalize(startUrl, startUrl)];
const queued = new Set(queue);
const browser = await chromium.launch({ headless: true });
const context = await browser.newContext({ viewport: { width: 1440, height: 1000 }, ignoreHTTPSErrors: true });
await fs.mkdir(screenshotsDir, { recursive: true });

async function addSitemapUrls() {
  for (const file of ['/robots.txt', '/sitemap.xml']) {
    try {
      const response = await context.request.get(new URL(file, origin).href, { timeout: 10000 });
      if (!response.ok()) continue;
      const body = await response.text();
      const locs = body.split('<loc>').slice(1).map(part => part.split('</loc>')[0].trim()).filter(Boolean);
      for (const loc of locs) {
        const url = normalize(loc, origin);
        if (url && !queued.has(url) && queued.size < maxPages) { queued.add(url); queue.push(url); }
      }
    } catch {}
  }
}
await addSitemapUrls();

while (queue.length && report.pages.length < maxPages) {
  const url = queue.shift();
  const page = await context.newPage();
  const issues = [];
  const failedRequests = [];
  page.on('console', msg => { if (msg.type() === 'error') issues.push({ type: 'console', message: msg.text() }); });
  page.on('pageerror', error => issues.push({ type: 'pageerror', message: error.message }));
  page.on('requestfailed', request => failedRequests.push({ url: request.url(), error: request.failure()?.errorText || 'request failed' }));
  let status = null, title = '', pageError = null;
  try {
    const response = await page.goto(url, { waitUntil: 'domcontentloaded', timeout: 30000 });
    status = response?.status() ?? null;
    await page.waitForLoadState('networkidle', { timeout: 5000 }).catch(() => {});
    title = await page.title();
    const slug = String(report.pages.length + 1).padStart(3, '0');
    const screenshot = path.join(screenshotsDir, slug + '.png');
    await page.screenshot({ path: screenshot, fullPage: true, animations: 'disabled', timeout: 20000 }).catch(e => issues.push({ type: 'screenshot', message: e.message }));
    const data = await page.evaluate(() => ({
      heading: document.querySelector('h1')?.innerText?.trim() || '',
      textLength: (document.body?.innerText || '').trim().length,
      links: [...document.querySelectorAll('a[href]')].map(a => ({ href: a.href, text: (a.innerText || a.getAttribute('aria-label') || '').trim().slice(0, 120) })),
      buttons: [...document.querySelectorAll('button,[role="button"],input[type="submit"]')].map(b => ({ text: (b.innerText || b.getAttribute('aria-label') || b.value || '').trim().slice(0, 100), disabled: !!b.disabled })),
      imagesWithoutAlt: [...document.querySelectorAll('img:not([alt]),img[alt=""]')].length,
      horizontalOverflow: document.documentElement.scrollWidth > document.documentElement.clientWidth
    }));
    for (const link of data.links) {
      const found = normalize(link.href, url);
      if (found && !queued.has(found) && queued.size < maxPages) { queued.add(found); queue.push(found); }
    }
    report.pages.push({ url, status, title, screenshot: path.relative(outDir, screenshot).split(path.sep).join('/'), ...data, issues, failedRequests });
  } catch (error) {
    pageError = error.message;
    report.pages.push({ url, status, title, issues, failedRequests, fatalError: pageError });
  }
  console.log('[' + (status ?? 'ERR') + '] ' + url);
  await page.close();
}
await browser.close();
report.finishedAt = new Date().toISOString();
const allIssues = report.pages.reduce((n, p) => n + p.issues.length + p.failedRequests.length + (p.fatalError ? 1 : 0), 0);
report.summary = {
  pagesTested: report.pages.length, pagesDiscovered: queued.size,
  httpErrors: report.pages.filter(p => p.status === null || p.status >= 400).length,
  pagesWithConsoleOrRuntimeIssues: report.pages.filter(p => p.issues.some(i => i.type === 'console' || i.type === 'pageerror')).length,
  failedRequests: report.pages.reduce((n, p) => n + p.failedRequests.length, 0),
  pagesWithHorizontalOverflow: report.pages.filter(p => p.horizontalOverflow).length,
  imagesMissingAlt: report.pages.reduce((n, p) => n + (p.imagesWithoutAlt || 0), 0),
  totalIssues: allIssues
};
await fs.writeFile(path.join(outDir, 'report.json'), JSON.stringify(report, null, 2));
const rows = report.pages.map(p => '| ' + p.status + ' | [' + p.title.replaceAll('|', '\\|') + '](' + p.url + ') | ' + (p.heading || '').replaceAll('|', '\\|') + ' | ' + (p.issues.length + p.failedRequests.length) + ' | ' + (p.horizontalOverflow ? 'Yes' : 'No') + ' |');
const markdown = [
  '# Website audit report', '', '- Target: ' + startUrl, '- Completed: ' + report.finishedAt, '',
  '## Summary', '', ...Object.entries(report.summary).map(([k,v]) => '- **' + k + ':** ' + v), '',
  '## Pages', '', '| HTTP | Page | H1 | Issues | Horizontal overflow |', '|---:|---|---|---:|---|', ...rows, '',
  'Screenshots are in the `screenshots/` folder. Full details: `report.json`.', ''
].join('\n');
await fs.writeFile(path.join(outDir, 'report.md'), markdown);
console.log('\nAudit complete: ' + report.pages.length + ' pages. Reports: ' + outDir);
console.log(JSON.stringify(report.summary, null, 2));
