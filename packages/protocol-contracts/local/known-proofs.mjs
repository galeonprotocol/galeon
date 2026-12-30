// SPDX-License-Identifier: GPL-3.0-or-later
// Provenance: P-062
//
// One real proof for each verifier. It must accept the proof, and refuse it with a changed signal. This also
// shows that the chain has the BLS12-381 operations: without them a verifier refuses everything.
import { word } from './chain.mjs'
import { publicFile } from './settings.mjs'

/** `verifyProof(uint256[4],uint256[8],uint256[4],uint256[N])`, by the number of signals N. */
const SELECTORS = { 4: '8eb62513', 7: '6de3fa77', 8: '8661ca54' }

const VERIFIERS = {
  depositVerifier: 'deposit',
  withdrawalVerifier: 'withdrawal',
  publicReturnVerifier: 'publicReturn',
}

const callData = (proof, signals) =>
  '0x' + SELECTORS[signals.length] + proof.slice(2) + signals.map(word).join('')

/** The six questions, with the check of each answer, for the verifiers at these addresses. */
export function proofQuestions(at) {
  const proofs = JSON.parse(publicFile('proofs.json').toString('utf8'))
  return Object.entries(VERIFIERS).flatMap(([name, key]) => {
    const { proof, signals } = proofs[key]
    const right = signals.map(BigInt)
    const changed = right.with(-1, right.at(-1) - 1n)
    const question = (text, values, expected) => ({
      name: `${name} ${text}`,
      to: at[name],
      data: callData(proof, values),
      isRight: (answer) => answer === '0x' + word(expected),
    })
    return [
      question('with its real proof', right, 1),
      question('with a changed signal', changed, 0),
    ]
  })
}
