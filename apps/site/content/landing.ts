/**
 * Landing copy. Every word on `/` lives here.
 *
 * It describes the 2027 design (docs/decisions/0001-2027-architecture.md) and
 * says what isn't built yet. No chain is named. The brand name comes from `SITE_NAME`
 * in `lib/site.ts`; change it there. Two lines depend on the name itself and
 * must be rewritten if it changes: the copyright line and the mark's
 * accessible name.
 *
 * Display titles are lists of [line, hang] pairs (hang in em) for desktop,
 * plus the phone break. Every line ends where a phrase ends. A hang is kept
 * only where it lines a word up with a word above it. `size` is the desktop
 * size in px at a 1344 px content column, and the phone size in px at 390 px
 * wide.
 *
 * Running text breaks by the rules in DESIGN.md, under "Line breaks".
 */
import { CONTACT_EMAIL, LINKS, NAV, ORG, SITE_NAME } from '@/lib/site'

const BRAND = SITE_NAME

export interface SiteLink {
  readonly label: string
  readonly href: string
  /** Opens another site; drawn with the outbound arrow. */
  readonly external?: boolean
}

export interface DisplayTitle {
  readonly lines: readonly (readonly [text: string, hang: number])[]
  readonly phone: readonly string[]
  readonly size?: { readonly desktop: number; readonly phone: number }
  /** A word that arrives redacted and is disclosed a moment later (styles/hero.css). */
  readonly redact?: string
}

export interface Step {
  readonly n: string
  readonly name: string
  readonly line: string
  readonly text: string
  readonly mono: string
}

const CONTACT: SiteLink = CONTACT_EMAIL
  ? { label: 'Write to the team', href: `mailto:${CONTACT_EMAIL}` }
  : { label: 'Write to the team', href: LINKS.issues, external: true }

const DESIGN: SiteLink = { label: 'Design', href: LINKS.design, external: true }
const SOURCE: SiteLink = { label: 'Source', href: LINKS.github, external: true }
const VIEW_SOURCE: SiteLink = { label: 'View the source', href: LINKS.github, external: true }

export const META = {
  title: `${BRAND} · Open-source privacy for public blockchains`,
  // chat apps show this as the link preview's headline: it names the brand, as the tab title does
  ogTitle: `${BRAND} · Privacy at the level you need`,
  ogDescription: `${BRAND} is an open-source privacy protocol for public blockchains, built in Colombia. Payments as private as you need, with stealth addresses, privacy pools and zero-knowledge proofs.`,
} as const

export const NAV_COPY = {
  home: `${BRAND} home`,
  skip: 'Skip to content',
  links: NAV,
  tools: [DESIGN, SOURCE],
  menu: 'Menu',
  close: 'Close',
  /** The bar's theme button: pressed means dark is on. */
  theme: { label: 'Dark theme' },
} as const

export const HERO = {
  eyebrow: 'Open-source privacy protocol',
  title: {
    lines: [
      ['Privacy', 0],
      ['at the level', 0],
      ['you need.', 0],
    ],
    phone: ['Privacy', 'at the level', 'you need.'],
  } satisfies DisplayTitle,
  /** Rendered as one sentence, "lead with a, b and c.", with the three technologies in bold. */
  lede: {
    lead: `${BRAND} makes payments on public blockchains as private as you need,`,
    tech: ['stealth addresses', 'privacy pools', 'zero-knowledge proofs'],
  },
  primary: { label: 'See how it works', href: '#how' } satisfies SiteLink,
  secondary: VIEW_SOURCE,
  markLabel: `The ${BRAND} mark, engraved in lines`,
} as const

export const WHY = {
  label: 'On a public chain',
  title: {
    lines: [
      ['One address.', 0],
      ['Your whole history.', 0],
    ],
    phone: ['One address.', 'Your whole history.'],
    size: { desktop: 124, phone: 44 },
  } satisfies DisplayTitle,
  body: 'Anyone who pays you, or gets paid by you, can read every payment you have ever made.',
} as const

export const HOW = {
  label: 'How it works',
  title: {
    lines: [
      ['Three levels', 0],
      ['of privacy.', 0],
    ],
    phone: ['Three levels', 'of privacy.'],
    size: { desktop: 124, phone: 44 },
    redact: 'privacy',
  } satisfies DisplayTitle,
  lede: 'Under each level is how far it has got.',
  steps: [
    {
      n: '01',
      name: 'Hidden in plain sight',
      mono: 'One-time addresses · library written, link planned',
      line: 'Each payment lands at its own one-time address.',
      text: 'You will share one receive link. Whoever pays you uses it to work out a fresh address (EIP-5564), and only your keys can spend from it. The chain shows the payment and its amount, without your usual address.',
    },
    {
      n: '02',
      name: 'Out of reach',
      mono: 'Shared pool · first version on a test network',
      line: 'Payments sit in a shared pool, and the chain stops showing which deposit paid which withdrawal.',
      text: 'Your device proves that the money came from an approved deposit without saying which one. The contract checks the proof. You can take out all or part. Matching amounts or times, or a small pool, can still hint at which one.',
    },
    {
      n: '03',
      name: 'Yours to tell',
      mono: 'Selective disclosure · planned',
      line: 'When someone needs the record, you choose what they see.',
      text: 'For money you put in yourself, you will be able to prove to one reader, such as an auditor, which deposit a withdrawal came from. You send it, and nothing is published.',
    },
  ] satisfies readonly Step[],
  diagram: {
    payers: 'payers',
    addresses: 'one-time addresses',
    recipient: 'you',
    port: 'one receive link',
    approved: 'approved set',
    pool: 'shared pool',
    proof: 'proof',
    report: 'Proof',
    period: 'One withdrawal',
    scope: 'For one reader',
    cols: ['date', 'amount', 'from'],
    reader: 'auditor',
    sent: 'sent by you',
    receiveAlt:
      'Three payers use the same receive link. Each payment lands at its own one-time address.',
    settleAlt:
      'Deposits enter a shared pool. A withdrawal proves its deposit is in the approved set without saying which one.',
    proveAlt: 'The history of one withdrawal, sent by you to one reader.',
  },
} as const

export const PRINCIPLE = {
  title: {
    lines: [
      ['Privacy is a right.', 0],
      ['Compliance is a responsibility.', 0],
    ],
    phone: ['Privacy', 'is a right.', 'Compliance', 'is a responsibility.'],
    size: { desktop: 108, phone: 44 },
  } satisfies DisplayTitle,
  body: 'In the pool, a withdrawal is private only if its deposit was approved. Without approval, you can still take your money out, in public. That shows which deposit it came from.',
} as const

export const WHO = {
  label: 'Who sees what',
  title: {
    /** The second line starts under "depends": the answer sits under the word it answers. */
    lines: [
      ['It depends', 0],
      ['on who is looking.', 0.61],
    ],
    phone: ['It depends', 'on who', 'is looking.'],
    size: { desktop: 124, phone: 44 },
  } satisfies DisplayTitle,
  lede: `What each party will be able to learn. One operator can hold more than one of these roles.`,
  cols: { who: 'Who', sees: 'Sees', hidden: 'Does not see' },
  /** One short line a cell: the detail is in the design (TRUST.link). */
  rows: [
    {
      who: 'Anyone reading the chain',
      sees: 'Every deposit and withdrawal: the amount, the time, who paid in and the address the money went out to.',
      hidden:
        'Which deposit paid a private withdrawal, though matching amounts, timing or a small pool can still hint.',
    },
    {
      who: 'Whoever pays you',
      sees: 'What they paid you, and when.',
      hidden:
        'Your keys. Withdrawals are public, so matching amounts or timing can point to yours.',
    },
    {
      who: 'Whoever approves deposits',
      sees: 'Each deposit, who paid it and the record sealed for them.',
      hidden:
        'Your keys. The record does not say which withdrawal used a deposit, though amounts, timing or a small approved set can point to it. They choose that set.',
    },
    {
      who: 'Whoever sends your withdrawal',
      sees: 'The withdrawal, when you asked for it and the internet address you asked from.',
      hidden:
        'Your keys. They cannot change the amount or the destination. Withdrawing everything shows them the total.',
    },
    {
      who: 'The server your app reads the chain from',
      sees: 'Your internet address, what the app asks for and when, and your registration and public withdrawals before they are final. It can link a private withdrawal to you once it is sent. It gets a refused one whole, so it can link even a failed try.',
      hidden: 'Your keys.',
    },
    {
      who: 'An auditor you choose',
      sees: 'The proof you hand over.',
      hidden: 'Your keys and other deposits. The proof does show the history of its own deposit.',
    },
  ],
} as const

/** Under the table: where the trust sits, as two short lists. */
export const TRUST = {
  holds: {
    title: 'Fixed by the design',
    items: [
      'Your keys stay on your device',
      'Twelve words are enough to recover your wallet',
      'After the first versions, contracts cannot be upgraded',
      'Taking money out in public needs no approval, though a pause or a freeze by the USDC issuer can block it',
      'New code is open source under GPL-3.0',
    ],
  },
  operator: {
    title: 'Decided by whoever runs it',
    items: [
      'Which deposits are approved',
      'Who sends withdrawals and pays their network fee',
      'Who can upgrade the first versions, a power that could also move the money',
      'Who can pause the pool for a few days',
      'Who holds the switch that turns proofs off for good',
      'How much money a pool may hold',
    ],
  },
  qualifier:
    'The first version is on a test network, with test money only and no audit. It cannot restore a wallet yet, and with few deposits a withdrawal can show which one paid it. Money taken out in public costs a little ETH, and this version cannot move it any further.',
  link: {
    label: 'Risks and what is not done yet',
    href: `${LINKS.design}#risks`,
    external: true,
  } satisfies SiteLink,
} as const

export const AUDIENCE = {
  label: 'Who it is for',
  title: {
    lines: [
      ['For anyone', 0],
      ['on the receiving end.', 0],
    ],
    phone: ['For anyone', 'on the receiving end.'],
    size: { desktop: 112, phone: 40 },
  } satisfies DisplayTitle,
  items: [
    [
      'Programmes',
      'Aid and cash-transfer programmes that want to pay people on a public chain without exposing what each person receives and spends.',
    ],
    [
      'Organisations',
      "Teams that want to pay staff or suppliers on a public chain without every payment landing in someone's everyday wallet.",
    ],
    [
      'People',
      'Anyone paid on a public chain who would rather their payments did not pile up in one wallet anyone can read.',
    ],
  ] as const,
  developers:
    'Developers can read and run the wallet code, the circuits and the stealth address library on GitHub.',
} as const

export const CLOSE = {
  title: {
    lines: [
      ['Yours', 0],
      ['to tell.', 0],
    ],
    phone: ['Yours to tell.'],
    size: { desktop: 200, phone: 64 },
  } satisfies DisplayTitle,
  body: `If you pay people on a public chain, write to us. We want to know what you would need before trying ${BRAND}.`,
  primary: CONTACT,
  secondary: VIEW_SOURCE,
} as const

export const FOOTER = {
  lines: [
    `${BRAND} is an open-source privacy protocol for public blockchains, built in Colombia at ${ORG.name}.`,
  ],
  cols: [
    {
      title: 'Protocol',
      links: [
        // the landing's own sections; About and Roadmap sit under Project
        ...NAV.filter((l) => l.href.startsWith('/#')).map((l) => ({
          label: l.label,
          href: l.href,
        })),
        { label: 'Design', href: LINKS.design, external: true },
      ],
    },
    {
      title: 'Source',
      links: [
        { label: 'GitHub', href: LINKS.github, external: true },
        { label: 'Licence', href: LINKS.license, external: true },
      ],
    },
    {
      title: 'Project',
      links: [
        { label: 'About', href: '/about' },
        { label: 'Roadmap', href: '/roadmap' },
        { label: ORG.name, href: ORG.url, external: true },
        { ...CONTACT, label: 'Contact' },
      ],
    },
  ] satisfies readonly { title: string; links: readonly SiteLink[] }[],
  base: [
    `© 2026 ${BRAND} contributors`,
    'GPL-3.0, with earlier parts under MIT',
    'No cookies or trackers on these pages',
  ],
  /** The 2025 prototype, kept at a tag in the repository. */
  legacy: { label: '2025 prototype', href: LINKS.prototype, external: true } satisfies SiteLink,
} as const
