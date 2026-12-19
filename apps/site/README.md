# @galeon/site

The public site at [galeonprotocol.org](https://www.galeonprotocol.org): the landing page,
`/about` and `/roadmap`. Static pages built with Next.js 16, React 19 and Tailwind v4. It holds
no wallet code. The 2025 prototype app that used to live here is kept at the tag
[`mantle-legacy-v1`](https://github.com/galeonprotocol/galeon/releases/tag/mantle-legacy-v1).

## Development

```bash
# From the monorepo root
pnpm install
pnpm --filter @galeon/site dev
```

The site runs at [http://localhost:3000](http://localhost:3000). `NEXT_PUBLIC_SITE_URL` is
optional; see `.env.example`.

## Layout

```
apps/site/
├── app/(marketing)/   # The pages and their styles
├── components/        # Site sections, brand marks and the error page's UI
├── content/           # Page copy
└── lib/               # Site identity, metadata, social cards and the hero mark engine
```

Design decisions are recorded in [DESIGN.md](DESIGN.md).
