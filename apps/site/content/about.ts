/**
 * About page copy. Same voice and rules as `content/landing.ts`: "you" is the
 * person being paid, every sentence is true of the code or marked as a plan, and a line
 * says what a paragraph would. No chain is named here; the brand name comes
 * from `lib/site.ts`.
 */
import type { DisplayTitle, SiteLink } from '@/content/landing'
import { LINKS, ORG, SITE_NAME } from '@/lib/site'

const BRAND = SITE_NAME

export const ABOUT = {
  label: 'About',
  meta: {
    title: `About ${BRAND}`,
    description: `What ${BRAND} is, how its three levels of privacy fit together, and how far the work has got.`,
  },
  og: [
    ['Privacy', 0],
    ['anyone can run.', 0],
  ] as const,
  title: {
    lines: [
      ['Privacy', 0],
      ['anyone can run.', 0],
    ],
    phone: ['Privacy', 'anyone can run.'],
    size: { desktop: 124, phone: 44 },
  } satisfies DisplayTitle,
  /** Rendered through `Phrased` with clauses; " | " marks a phrase break. */
  intro: [
    `${BRAND} is an open-source privacy protocol | for public blockchains. It is for getting paid | without showing everyone | what you receive and spend.`,
    'We are building the 2027 version now. | Nothing is deployed yet, | and it will use only test money | until an outside review is done.',
  ],
  what: {
    label: 'What it is',
    title: {
      lines: [
        ['Three levels,', 0],
        ['one at a time.', 0],
      ],
      phone: ['Three levels,', 'one at a time.'],
      size: { desktop: 124, phone: 40 },
    } satisfies DisplayTitle,
    lede: 'Contracts, a wallet that runs in the browser | and the libraries behind them. | Your keys stay on your device.',
    layers: [
      {
        n: '01',
        name: 'Hidden in plain sight',
        text: 'You will share one receive link, and each payment will land at a fresh one-time address (EIP-5564).',
      },
      {
        n: '02',
        name: 'Out of reach',
        text: 'Payments will sit in a shared pool. You withdraw all or part with a zero-knowledge proof that does not say which deposit it came from. Whoever runs the pool approves deposits.',
      },
      {
        n: '03',
        name: 'Yours to tell',
        text: 'When a tax office, an auditor or a donor asks, you will be able to prove which of your own deposits a withdrawal came from, and send it yourself.',
      },
    ],
    after: 'The pool comes first. | Receive links and disclosure follow.',
    links: [
      { label: 'Where the trust sits', href: '/#trust' },
      { label: 'Roadmap', href: '/roadmap' },
    ] satisfies readonly SiteLink[],
  },
  open: {
    label: 'Open source',
    title: {
      lines: [['Built in the open.', 0]],
      phone: ['Built in the open.'],
      size: { desktop: 124, phone: 44 },
    } satisfies DisplayTitle,
    /** Rendered through `Phrased` by sentence; " | " marks a phrase break. */
    body: `The code is on GitHub. | New work is under GPL-3.0. The circuits build on Privacy Pools v2 by 0xbow. Built in Colombia, | at ${ORG.name}.`,
    links: [
      { label: 'GitHub', href: LINKS.github, external: true },
      { label: 'Design', href: LINKS.design, external: true },
      { label: 'Licence', href: LINKS.license, external: true },
      { label: ORG.name, href: ORG.url, external: true },
    ] satisfies readonly SiteLink[],
  },
} as const
