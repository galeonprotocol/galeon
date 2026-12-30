/**
 * Roadmap page copy: what is on `main` today, then the plan. It must agree
 * with the trust section on the landing (`TRUST` in `content/landing.ts`).
 * Each entry is a line, not a paragraph. No chain is named; the brand name
 * comes from `lib/site.ts`.
 */
import type { DisplayTitle } from '@/content/landing'
import { SITE_NAME } from '@/lib/site'

const BRAND = SITE_NAME

export const ROADMAP = {
  label: 'Roadmap',
  meta: {
    title: `${BRAND} roadmap`,
    description: `What ${BRAND} has built so far, and what comes next.`,
  },
  og: [
    ['Where it stands,', 0],
    ['and what comes next.', 0],
  ] as const,
  title: {
    lines: [
      ['Where it stands,', 0],
      ['and what comes next.', 0],
    ],
    phone: ['Where it stands,', 'and what comes next.'],
    size: { desktop: 124, phone: 39 },
  } satisfies DisplayTitle,
  lede: 'The code is public, so the progress is too.',
  shipped: {
    label: 'So far',
    title: {
      lines: [['What is written.', 0]],
      phone: ['What is written.'],
      size: { desktop: 124, phone: 44 },
    } satisfies DisplayTitle,
    items: [
      [
        'The design',
        'Accepted in December 2026, with the options we turned down and the risks we know.',
      ],
      [
        'Wallet core',
        'Keys, encrypted notes and a wallet that comes back from its twelve words, in Spanish or English.',
      ],
      [
        'Circuits',
        'The Privacy Pools v2 rules, moved to a stronger curve (BLS12-381), with test keys and no review yet.',
      ],
      ['A prover for phones', 'Written in Rust. It makes the proof on your device.'],
      [
        'The first pool',
        'On a test network, with test money only and no audit yet. Private withdrawals have no network fee for the person.',
      ],
      [
        'The wallet app',
        'Receive money and withdraw all or part of it, from the pool on the test network.',
      ],
      ['A stealth address library', 'EIP-5564 one-time addresses in TypeScript.'],
    ] as const,
  },
  next: {
    label: 'Next',
    title: {
      lines: [['What comes next.', 0]],
      phone: ['What comes next.'],
      size: { desktop: 124, phone: 44 },
    } satisfies DisplayTitle,
    items: [
      {
        name: 'A receive link',
        text: 'One link to share, and a fresh address for every payment.',
      },
      {
        name: 'Tools for organisations',
        text: 'Pay many people at once, approve deposits and keep a public log of those decisions.',
      },
      {
        name: 'Proof of source',
        text: 'Show one reader which of your own deposits a withdrawal came from, without your keys or your other deposits.',
      },
      {
        name: 'Measured on low-end devices',
        text: 'A time limit for making a proof, and results from a second Android phone.',
      },
      {
        name: 'An outside review',
        text: 'Contracts, circuits and a public key setup, reviewed before any real money.',
      },
    ],
    after: 'The board has the dates and the state of each piece.',
  },
} as const
