import assert from 'node:assert/strict'
import { test } from 'node:test'
import { findFaults } from './line-rules.mjs'

const lines = (...rows) => rows.map(([text, width]) => ({ text, width }))

test('accepts lines of about the same length', () => {
  const good = lines(
    ['Anyone who pays you, or gets paid by you,', 330],
    ['can read every payment.', 190]
  )
  assert.deepEqual(findFaults(good), [])
})

test('accepts a text on one line, however short', () => {
  assert.deepEqual(findFaults(lines(['Pay with', 60])), [])
})

test('rejects a short line in the middle that ends on a small word', () => {
  const bad = lines(
    ['Galeon keeps payments on public blockchains', 1020],
    ['private, with', 205],
    ['stealth addresses, privacy pools and proofs.', 1050]
  )
  assert.deepEqual(findFaults(bad), [
    'a line ends on "with"',
    '"private, with" is much shorter than the other lines',
  ])
})

test('rejects a small word at the end of a long line, in any case', () => {
  assert.deepEqual(findFaults(lines(['It is private. The', 180], ['pool is shared.', 150])), [
    'a line ends on "The"',
  ])
})

test('rejects the first word of a sentence at the end of a line', () => {
  assert.deepEqual(findFaults(lines(['It is up to you. One', 180], ['operator runs it.', 150])), [
    'a line ends on "One"',
  ])
})

test('rejects a last line that is left over', () => {
  assert.deepEqual(
    findFaults(lines(['You can still take your money out,', 436], ['in public.', 75])),
    ['"in public." is much shorter than the other lines']
  )
})

test('rejects a headline line set by hand that wraps', () => {
  const wrapped = lines(['Compliance is a', 300], ['responsibility.', 290])
  assert.deepEqual(findFaults(wrapped, true), ['a headline line set by hand wraps'])
})
