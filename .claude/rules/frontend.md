---
paths: apps/site/**/*.{ts,tsx}
---

# Public site (Next.js 16 + React 19)

- App Router only (not Pages Router)
- Server Components by default, `'use client'` when needed
- Tailwind v4 for the error pages; the site's own styles live in `app/(marketing)/styles/`
- No wallet code on the public site

## Structure

```
app/(marketing)/ # Pages, layout and styles
components/      # Site sections, brand marks, ui/ for the error page
content/         # Page copy
lib/             # Site identity, metadata, social cards, hero mark engine
```

## Rules

- One component per file
- Copy lives in `content/`, not in components
- After any change to copy or layout, build the site and run `pnpm --filter @galeon/site test:lines`. A bad
  line break blocks the PR (rules in `apps/site/DESIGN.md`, "Line breaks")
- Follow `apps/site/DESIGN.md`
