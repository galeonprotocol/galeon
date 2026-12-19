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
- Follow `apps/site/DESIGN.md`
