/** Words that lean on the next one. A line that ends on one of them reads as cut off. */
const SMALL =
  /\b(a|an|the|of|to|in|on|at|by|for|with|and|or|from|as|but|so|if|than|which|its|your|our|their) /gi

/** The first word of a new sentence. Alone at a line end, it reads as left over. */
const OPENING = /([.?!] \S+) /g

/** U+2060 WORD JOINER: no line break at this point, and nothing drawn. */
const JOIN = '⁠'
const NBSP = ' '

/**
 * Keeps the small things whole in running text: a hyphenated word (on-chain,
 * EIP-5564, one-time) never splits at its hyphen, "Privacy Pools" stays one
 * name, and a line never ends on a small word such as "the", "of" or "with",
 * or on the first word of a sentence.
 */
export function keepWhole(text: string): string {
  return text
    .replace(/(\w)-(?=\w)/g, `$1-${JOIN}`)
    .replace(/Privacy Pools/g, `Privacy${NBSP}Pools`)
    .replace(OPENING, `$1${NBSP}`)
    .replace(SMALL, `$1${NBSP}`)
}
