# SPDX-License-Identifier: GPL-3.0-or-later
# Poseidon on the BLS12-381 scalar field, for shared.py. The constants aren't copied from anywhere:
# they are made as the Poseidon paper says (https://eprint.iacr.org/2019/458, appendices E and F).
from functools import lru_cache

R = 52435875175126190479447740508185965837690552500527637822603658699938581184513
FULL, PARTIAL = 8, 56


def grain(width):
    """The Grain LFSR in self-shrinking mode, as a source of 255-bit numbers."""
    # Prime field, x^5, 255 bits, the width and both round counts, then ones.
    seed = f'{1:02b}{0:04b}{255:012b}{width:012b}{FULL:010b}{PARTIAL:010b}' + '1' * 30
    state = [int(bit) for bit in seed]

    def step():
        bit = state[62] ^ state[51] ^ state[38] ^ state[23] ^ state[13] ^ state[0]
        state.pop(0)
        state.append(bit)
        return bit

    def shrunk():
        while True:
            keep, bit = step(), step()
            if keep:
                return bit

    for _ in range(160):
        step()
    while True:
        yield int(''.join(str(shrunk()) for _ in range(255)), 2)


@lru_cache
def constants(width):
    numbers, rounds = grain(width), []
    while len(rounds) < width * (FULL + PARTIAL):
        x = next(numbers)
        if x < R:
            rounds.append(x)
    seeds = [next(numbers) % R for _ in range(2 * width)]
    assert len(set(seeds)) == 2 * width
    return rounds, [[pow(x + y, -1, R) for y in seeds[width:]] for x in seeds[:width]]


def H(*inputs):
    """One to four inputs. The first state element starts at zero and ends as the hash."""
    assert 1 <= len(inputs) <= 4 and all(0 <= x < R for x in inputs)
    width = len(inputs) + 1
    rounds, matrix = constants(width)
    state = [0, *inputs]
    for i in range(FULL + PARTIAL):
        state = [x + rounds[i * width + k] for k, x in enumerate(state)]
        full = i < FULL // 2 or i >= FULL // 2 + PARTIAL
        state = [pow(x, 5, R) if full or k == 0 else x for k, x in enumerate(state)]
        state = [sum(m * x for m, x in zip(row, state)) % R for row in matrix]
    return state[0]
