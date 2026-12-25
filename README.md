# PageView Audit

A practical browser-based website inspection tool. It crawls reachable same-origin pages, captures full-page screenshots, and reports HTTP failures, JavaScript console/runtime errors, failed requests, missing image alt text, and horizontal overflow.

## Requirements

- Node.js 20+
- Chromium (installed through Playwright)

## Run

```bash
npm install
npx playwright install chromium
npm run audit -- --url https://example.com
```

Optional controls:

```bash
npm run audit -- --url http://localhost:5173 --max-pages 250 --out reports
```

Or set `AUDIT_URL` in your environment and run `npm run audit`.

## Output

- `audit-results/report.md` — readable summary and page-by-page table
- `audit-results/report.json` — complete structured findings
- `audit-results/screenshots/` — full-page PNG preview for every tested page

The crawler starts at the supplied URL, reads same-origin links, and also imports URLs found in `robots.txt` and `sitemap.xml`. It stays on the starting origin and has a configurable page limit.

## What it checks

- Every discovered page's HTTP status and title
- Full-page screenshot capture
- Browser console errors and uncaught page exceptions
- Failed network requests
- Missing/empty image alt attributes
- Horizontal page overflow
- Presence of a primary H1 and basic content length in the JSON report

## Scope and limitations

This is an automated first-pass audit, not a guarantee that every interactive state is correct. Authentication, client-side routes that are not linked or exposed by a sitemap, and actions requiring user input may need explicit test flows. It does not modify your website source code. Review findings before applying fixes.

Only run it against websites you own or are authorized to test. Keep the page limit reasonable for production sites.
