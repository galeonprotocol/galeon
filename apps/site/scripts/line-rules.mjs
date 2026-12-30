/** Words that lean on the next one, so a line must not end on them. */
const SMALL = new Set(
  'a an the of to in on at by for with and or from as but so if than which its your our their'.split(
    ' '
  )
)
/** Share of the widest line that every other line of a text must reach. */
const SHORT = 0.45

/**
 * What is wrong with how a text breaks. `lines` are the drawn lines in order, each with its text
 * and its width. A headline line set by hand (`byHand`) must stay on one line.
 */
export function findFaults(lines, byHand = false) {
  if (lines.length < 2) return []
  if (byHand) return ['a headline line set by hand wraps']
  const faults = []
  const widest = Math.max(...lines.map((line) => line.width))
  lines.forEach(({ text, width }, i) => {
    const [before = '', word] = ['', ...text.split(/\s+/)].slice(-2)
    const opens = /[.?!]$/.test(before)
    if (i < lines.length - 1 && (opens || SMALL.has(word.toLowerCase()))) {
      faults.push(`a line ends on "${word}"`)
    }
    if (width < widest * SHORT) faults.push(`"${text}" is much shorter than the other lines`)
  })
  return faults
}
