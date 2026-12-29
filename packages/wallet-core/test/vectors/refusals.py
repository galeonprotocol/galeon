# SPDX-License-Identifier: GPL-3.0-or-later
# The calls a vault has to refuse, for shared.py. Each one is an accepted call with something
# changed, or a call made against a vault in another state.
from poseidon import R

DEPOSITS = ['deposit', 'deposit_bob', 'deposit_carol']
# Made by proofs.ts from the proof of `withdraw`.
ALTERED = ['a negated', 'a and c swapped', 'b replaced', 'a off the curve', 'a outside the subgroup']
ALTERED += ['a coordinate at the base field size or above', 'padding not zero', 'all zero']
ELSEWHERE = {'destination': '0x' + '88' * 20}


class Refusals:
    def __init__(self, calls, bound):
        self.calls, self.bound, self.out = {c['name']: c for c in calls}, bound, []
        # After `withdraw`, and before every deadline.
        self.later = self.calls['withdraw']['time'] + 60

    def add(self, name, call, reason, after=None, time=None, terms=None, signal=None, proof=None):
        c = self.calls[call]
        r = {'name': name, 'call': call, 'after': c['after'] if after is None else after}
        r['time'] = time or (c['time'] if after is None else self.later)
        if terms:
            b = self.bound(c['circuit'], c['terms'] | terms)
            r |= {'terms': terms, 'hash': b['hash'], 'context': b['context']}
        if signal:
            at, more = signal
            r['signals'] = [x + more * (i == at) for i, x in enumerate(c['signals'])]
        if proof:
            r['proof'] = proof
        self.out.append(r | {'reason': reason})


def signals_and_terms(r):
    for call in ('deposit', 'withdraw', 'ragequit'):
        r.add(f'{call}: first signal plus the modulus', call, 'noncanonical', signal=(0, R))
    r.add('withdraw: context plus the modulus', 'withdraw', 'noncanonical', signal=(7, R))
    r.add('ragequit: value plus the modulus', 'ragequit', 'noncanonical', signal=(4, R))
    r.add('ragequit: owner plus the modulus', 'ragequit', 'noncanonical', signal=(3, R))
    spent = [*DEPOSITS, 'withdraw']
    r.add('spent nullifier plus the modulus', 'withdraw_again', 'noncanonical', spent, signal=(0, R))

    r.add('valid proof of a larger deposit', 'deposit_other_value', 'terms', [])
    r.add('valid proof of another commitment', 'deposit_other_commitment', 'terms', [])
    r.add('valid proof of a deposit in another token', 'deposit_other_token', 'terms', [])
    r.add('valid proof of a smaller withdrawal', 'withdraw_other_amount', 'terms', DEPOSITS)

    for call in ('deposit', 'withdraw'):
        late = r.calls[call]['terms']['deadline']
        r.add(f'{call} at its deadline', call, 'deadline', time=late)

    others = r.calls['withdraw_again']['terms']['envelopes']
    r.add('another destination', 'withdraw', 'context', terms=ELSEWHERE)
    r.add('another deadline', 'withdraw', 'context', terms={'deadline': late + 1})
    r.add('another envelope', 'withdraw', 'context', terms={'envelopes': others})
    r.add('another funder', 'deposit', 'context', terms={'funder': ELSEWHERE['destination']})
    asp = r.calls['deposit_bob']['terms']['aspEnvelope']
    r.add('another approver envelope', 'deposit', 'context', terms={'aspEnvelope': asp})


def proofs_and_state(r):
    for tree in ('state', 'keystore', 'approved'):
        name = f'withdraw_unknown_{tree}'
        r.add(f'valid proof, {tree} root the vault never had', name, 'root', DEPOSITS)
    name = 'ragequit_unknown_keystore'
    r.add('valid public exit, keystore root the vault never had', name, 'root', DEPOSITS)

    r.add('valid public exit of a note the vault never made', 'ragequit', 'note', [])

    for name in ALTERED:
        r.add(f'proof: {name}', 'withdraw', 'proof', proof=name)
    r.add('proof of another deposit', 'deposit', 'proof', proof='deposit_bob')
    r.add('proof of another withdrawal', 'withdraw', 'proof', proof='withdraw_again')
    r.add('ragequit: nullifier plus one', 'ragequit', 'proof', signal=(0, 1))
    r.add('withdraw: change commitment plus one', 'withdraw', 'proof', signal=(1, 1))

    spent, left = [*DEPOSITS, 'withdraw'], [*DEPOSITS, 'ragequit']
    r.add('the same withdrawal twice', 'withdraw', 'spent', spent)
    r.add('another withdrawal of a spent note', 'withdraw_again', 'spent', spent)
    r.add('public exit of a withdrawn note', 'ragequit', 'spent', spent)
    r.add('withdrawal after a public exit', 'withdraw', 'spent', left)
    r.add('the same public exit twice', 'ragequit', 'spent', left)


def refusals(calls, bound):
    r = Refusals(calls, bound)
    signals_and_terms(r)
    proofs_and_state(r)
    return r.out
