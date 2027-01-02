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

`dev`, `build` and `start` first download the Switzer fonts from Fontshare, so the first run
needs network access. The files are not committed; see [DESIGN.md](DESIGN.md#type).

The site runs at [http://localhost:3000](http://localhost:3000). `NEXT_PUBLIC_SITE_URL` is
optional; see `.env.example`.

## Checks

```bash
pnpm --filter @galeon/site lint
pnpm --filter @galeon/site typecheck
pnpm --filter @galeon/site test
pnpm --filter @galeon/site build
pnpm --filter @galeon/site test:lines
```

`test` covers the font download. `test:lines` needs the build and Chrome. It opens every page at 12 widths and
fails on a [bad line break](DESIGN.md#line-breaks).

## How it connects

The site shares only the lint rules in [`packages/eslint-config`](../../packages/eslint-config)
with the rest of the repository. [Vercel](https://vercel.com) builds and hosts it, and the fonts come from
[Fontshare](https://www.fontshare.com/fonts/switzer).

## Layout

```
apps/site/
├── app/(marketing)/   # The pages and their styles
├── components/        # Site sections, brand marks and the error page's UI
├── content/           # Page copy
├── lib/               # Site identity, metadata, social cards and the hero mark engine
└── scripts/           # Downloads and verifies the Switzer fonts before dev, build and start
```

Design decisions are recorded in [DESIGN.md](DESIGN.md).
