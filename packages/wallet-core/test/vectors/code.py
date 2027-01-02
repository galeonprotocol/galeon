# SPDX-License-Identifier: GPL-3.0-or-later
# Writes code.json with Python's standard library, from BIP-350 and the layout in src/code.ts. It
# shares no code with this package.
#   python3 test/vectors/code.py
import json, pathlib

CHARSET = 'qpzry9x8gf2tvdw0s3jn54khce6mua7l'
GENERATOR = [0x3B6A57B2, 0x26508E6D, 0x1EA119FA, 0x3D4233DD, 0x2A1462B3]
BECH32, BECH32M = 1, 0x2BC830A3
PREFIXES = {8453: 'galeon', 84532: 'galeontest', 31337: 'galeonlocal'}
OWNERS = [
    1,
    2**160 - 1,
    0x90F8BF6A479F320EAD074411A4B0E7944EA8C9C1,
    0xFFCF8FDEE72AC11B5C542428B35EEF5769C409F0,
]


def polymod(values):
    chk = 1
    for v in values:
        top, chk = chk >> 25, (chk & 0x1FFFFFF) << 5 ^ v
        for i in range(5):
            chk ^= GENERATOR[i] if top >> i & 1 else 0
    return chk


def encode(prefix, version, payload, constant=BECH32M):
    """`payload` is bytes whose bits fill whole characters."""
    size = len(payload) * 8 // 5
    number = int.from_bytes(payload, 'big')
    words = [version] + [number >> 5 * i & 31 for i in reversed(range(size))]
    expanded = [ord(c) >> 5 for c in prefix] + [0] + [ord(c) & 31 for c in prefix]
    check = polymod(expanded + words + [0] * 6) ^ constant
    words += [check >> 5 * (5 - i) & 31 for i in range(6)]
    return prefix + '1' + ''.join(CHARSET[w] for w in words)


# `a1lqfn3a` is a valid string of BIP-350 and `a12uel5l` one of BIP-173, so this file is right about both.
for text, constant in (('lqfn3a', BECH32M), ('2uel5l', BECH32)):
    assert polymod([3, 0, 1] + [CHARSET.index(c) for c in text]) == constant

address = OWNERS[2].to_bytes(20, 'big')
test = PREFIXES[84532]
vectors = {
    'codes': [
        {'chain': chain, 'owner': '0x' + owner.to_bytes(20, 'big').hex(), 'code': encode(prefix, 1, owner.to_bytes(20, 'big'))}
        for chain, prefix in PREFIXES.items()
        for owner in OWNERS
    ],
    # All have a good checksum of their kind, and none is a code for Base Sepolia.
    'refused': [
        {'why': 'the older checksum, bech32', 'reason': 'code', 'code': encode(test, 1, address, BECH32)},
        {'why': 'version 0', 'reason': 'code version', 'code': encode(test, 0, address)},
        {'why': 'version 2', 'reason': 'code version', 'code': encode(test, 2, address)},
        {'why': 'five bytes short', 'reason': 'code', 'code': encode(test, 1, address[:15])},
        {'why': 'five bytes long', 'reason': 'code', 'code': encode(test, 1, address + bytes(5))},
        {'why': 'the zero address', 'reason': 'code', 'code': encode(test, 1, bytes(20))},
        {'why': 'a Bitcoin prefix', 'reason': 'code', 'code': encode('bc', 1, address)},
        {'why': 'a prefix of nobody', 'reason': 'code', 'code': encode('galeontess', 1, address)},
        {'why': 'a code for Base', 'reason': 'code network', 'code': encode(PREFIXES[8453], 1, address)},
        {'why': 'a code for a local chain', 'reason': 'code network', 'code': encode(PREFIXES[31337], 1, address)},
    ],
}
path = pathlib.Path(__file__).with_name('code.json')
path.write_text(json.dumps(vectors, indent=2, ensure_ascii=False) + '\n')
