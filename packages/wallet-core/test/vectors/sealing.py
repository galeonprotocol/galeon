# SPDX-License-Identifier: GPL-3.0-or-later
# HPKE (RFC 9180) in base mode for one message, for shared.py: DHKEM(X25519, HKDF-SHA256),
# HKDF-SHA256 and ChaCha20-Poly1305 (RFC 8439). For fixed test values only: the sender's key comes
# from a public text, and nothing here runs in constant time.
import hashlib, hmac, struct

from keys import hpke_key, x25519


def chacha20(key, counter, nonce, data):
    out = b''
    for at in range(0, len(data), 64):
        start = [0x61707865, 0x3320646E, 0x79622D32, 0x6B206574]
        start += [*struct.unpack('<8I', key), counter + at // 64, *struct.unpack('<3I', nonce)]
        s = start[:]

        def quarter(a, b, c, d):
            for x, y, z, turn in ((a, b, d, 16), (c, d, b, 12), (a, b, d, 8), (c, d, b, 7)):
                s[x] = (s[x] + s[y]) % 2**32
                v = s[z] ^ s[x]
                s[z] = (v << turn | v >> 32 - turn) % 2**32

        for _ in range(10):
            for i in range(4):
                quarter(i, 4 + i, 8 + i, 12 + i)
            for i in range(4):
                quarter(i, 4 + (i + 1) % 4, 8 + (i + 2) % 4, 12 + (i + 3) % 4)
        block = struct.pack('<16I', *((x + y) % 2**32 for x, y in zip(s, start)))
        out += bytes(x ^ y for x, y in zip(data[at : at + 64], block))
    return out


def poly1305(key, data):
    r = int.from_bytes(key[:16], 'little') & 0x0FFFFFFC0FFFFFFC0FFFFFFC0FFFFFFF
    total = 0
    for at in range(0, len(data), 16):
        total = (total + int.from_bytes(data[at : at + 16] + b'\1', 'little')) * r % (2**130 - 5)
    return ((total + int.from_bytes(key[16:], 'little')) % 2**128).to_bytes(16, 'little')


def aead_seal(key, nonce, aad, plain):
    ct = chacha20(key, 1, nonce, plain)
    pad = lambda x: x + bytes(-len(x) % 16)
    data = pad(aad) + pad(ct) + struct.pack('<QQ', len(aad), len(ct))
    return ct + poly1305(chacha20(key, 0, nonce, bytes(32)), data)


def extract(suite, salt, label, data):
    return hmac.new(salt, b'HPKE-v1' + suite + label + data, hashlib.sha256).digest()


def expand(suite, prk, label, info, size):
    """Up to 32 bytes, which is one block of HKDF."""
    labeled = size.to_bytes(2, 'big') + b'HPKE-v1' + suite + label + info
    return hmac.new(prk, labeled + b'\1', hashlib.sha256).digest()[:size]


class Sender:
    """`enc` is known before sealing, because the envelope's header is part of the bound data."""

    def __init__(self, recipient, info, seed):
        secret = hpke_key(seed)
        self.enc = x25519(secret)
        kem, hpke = b'KEM\x00\x20', b'HPKE\x00\x20\x00\x01\x00\x03'
        prk = extract(kem, b'', b'eae_prk', x25519(secret, recipient))
        shared = expand(kem, prk, b'shared_secret', self.enc + recipient, 32)
        context = b'\0' + extract(hpke, b'', b'psk_id_hash', b'')
        context += extract(hpke, b'', b'info_hash', info)
        prk = extract(hpke, shared, b'secret', b'')
        self.key = expand(hpke, prk, b'key', context, 32)
        self.nonce = expand(hpke, prk, b'base_nonce', context, 12)

    def seal(self, aad, plain):
        return aead_seal(self.key, self.nonce, aad, plain)


# RFC 8439, section 2.8.2, checks the cipher above before anything is written.
_text = b"Ladies and Gentlemen of the class of '99: If I could offer you only one tip for the future, "
_text += b'sunscreen would be it.'
_nonce = bytes.fromhex('070000004041424344454647')
_sealed = aead_seal(bytes(range(0x80, 0xA0)), _nonce, bytes.fromhex('50515253c0c1c2c3c4c5c6c7'), _text)
assert _sealed[-16:].hex() == '1ae10b594f09e26a7e902ecbd0600691'
