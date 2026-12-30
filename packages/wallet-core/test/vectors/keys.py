# SPDX-License-Identifier: GPL-3.0-or-later
# Writes keys.json without this package or its libraries: Python's standard library, and Foundry's
# `cast` for secp256k1. It follows "Derivation" in the README, and shares no code with src/.
#   python3 test/vectors/keys.py
import hashlib, hmac, json, os, subprocess, unicodedata

N = 0xFFFFFFFFFFFFFFFFFFFFFFFFFFFFFFFEBAAEDCE6AF48A03BBFD25E8CD0364141
R = 52435875175126190479447740508185965837690552500527637822603658699938581184513
P25519 = 2**255 - 19
# The public test phrase. Never for real funds.
PHRASE = ' '.join(['ábaco'] * 11 + ['abierto'])


def cast(*args):
    env = {**os.environ, 'FOUNDRY_DISABLE_NIGHTLY_WARNING': '1'}
    return subprocess.run(['cast', *args], capture_output=True, check=True, text=True, env=env).stdout.strip()


def hkdf(key, salt, info, size):
    prk = hmac.new(salt, key, hashlib.sha256).digest()
    out, block, i = b'', b'', 1
    while len(out) < size:
        block = hmac.new(prk, block + info + bytes([i]), hashlib.sha256).digest()
        out, i = out + block, i + 1
    return out[:size]


def public_point(key):
    """Uncompressed public key: 64 bytes."""
    return bytes.fromhex(cast('wallet', 'public-key', '--raw-private-key', '0x' + key.hex())[2:])


def child(key, chain, i):
    if i >= 2**31:
        data = b'\0' + key
    else:
        point = public_point(key)
        data = bytes([2 + point[63] % 2]) + point[:32]
    h = hmac.new(chain, data + i.to_bytes(4, 'big'), hashlib.sha512).digest()
    return ((int.from_bytes(h[:32], 'big') + int.from_bytes(key, 'big')) % N).to_bytes(32, 'big'), h[32:]


def x25519(secret, point=(9).to_bytes(32, 'little')):
    """RFC 7748, section 5. Without a point, the public key of `secret`."""
    u = int.from_bytes(point, 'little') % 2**255
    k = int.from_bytes(secret, 'little') & ~7 & ~(128 << 248) | 64 << 248
    x2, z2, x3, z3, swap = 1, 0, u, 1, 0
    for t in reversed(range(255)):
        bit = k >> t & 1
        if swap ^ bit:
            x2, z2, x3, z3 = x3, z3, x2, z2
        swap = bit
        a, b, c, d = x2 + z2, x2 - z2, x3 + z3, x3 - z3
        aa, bb, da, cb = a * a, b * b, d * a, c * b
        e = aa - bb
        x3, z3 = pow(da + cb, 2, P25519), u * pow(da - cb, 2, P25519) % P25519
        x2, z2 = aa * bb % P25519, e * (aa + 121665 * e) % P25519
    if swap:
        x2, z2 = x3, z3
    return (x2 * pow(z2, P25519 - 2, P25519) % P25519).to_bytes(32, 'little')


def hpke_key(ikm):
    """RFC 9180, section 7.1.3: DeriveKeyPair for DHKEM(X25519, HKDF-SHA256)."""
    suite = b'KEM' + (0x20).to_bytes(2, 'big')
    prk = hmac.new(b'', b'HPKE-v1' + suite + b'dkp_prk' + ikm, hashlib.sha256).digest()
    info = (32).to_bytes(2, 'big') + b'HPKE-v1' + suite + b'sk'
    return hmac.new(prk, info + b'\1', hashlib.sha256).digest()


def note_domain(chain, vault):
    return chain.to_bytes(32, 'big') + vault.to_bytes(20, 'big')


def test_seed():
    normal = unicodedata.normalize('NFKD', PHRASE).encode()
    return hashlib.pbkdf2_hmac('sha512', normal, b'mnemonic', 2048)


def owner_key(chain, vault, version, index):
    """The four steps of the path that depend on the vault, and the key at its end."""
    deployment = note_domain(chain, vault) + version.to_bytes(8, 'big')
    digest = hashlib.sha256(b'Galeon/owner/1' + deployment).digest()
    steps = [int.from_bytes(digest[i : i + 4], 'big') >> 1 for i in (0, 4, 8, 12)]
    master = hmac.new(b'Bitcoin seed', test_seed(), hashlib.sha512).digest()
    key, code = master[:32], master[32:]
    for step in [44 + 2**31, 60 + 2**31, *(x + 2**31 for x in steps), 0, index]:
        key, code = child(key, code, step)
    return steps, key


def values(chain, vault, version, index, rotation, *secrets):
    """The keys of one owner. `secrets` are extra note secrets: a name, and its integers."""
    seed = test_seed()
    domain = note_domain(chain, vault)
    deployment = domain + version.to_bytes(8, 'big')

    steps, key = owner_key(chain, vault, version, index)
    app = hkdf(seed, b'GALEON/PPv2/' + deployment, b'galeon-app-v1', 32)
    branch = lambda tag, size, args=b'': hkdf(app, index.to_bytes(4, 'big'), tag + b'\0' + args, size)
    scalar = lambda tag, args=b'': int.from_bytes(branch(tag, 48, args), 'big') % R
    secret = lambda tag, *ints: scalar(tag, domain + b''.join(x.to_bytes(32, 'big') for x in ints))
    if secrets:
        return [secret(*x) for x in secrets]
    return {
        'chain': str(chain),
        'vault': str(vault),
        'version': str(version),
        'index': index,
        'rotation': rotation,
        'path': "m/44'/60'/" + ''.join(f"{x}'/" for x in steps) + f'0/{index}',
        'owner': str(int(cast('wallet', 'address', '--private-key', '0x' + key.hex()), 16)),
        'nk': str(scalar(b'NK')),
        'rk': str(scalar(b'RK', rotation.to_bytes(8, 'big'))),
        'pub': x25519(hpke_key(branch(b'VIEW', 32, bytes(4)))).hex(),
        'secret': str(secret(b'SELF', 0)),
    }


BASE = 84532
VAULT = 0x1111111111111111111111111111111111111111
cases = [
    (31337, 101, 1, 0, 0),
    (31337, 101, 1, 0, 1),
    (31337, 101, 1, 1, 0),
    (31337, 101, 2, 0, 0),
    (31337, 102, 1, 0, 0),
    (31338, 101, 1, 0, 0),
    (BASE, VAULT, 1, 0, 0),
    (BASE, VAULT, 2**64 - 1, 3, 15),
]
# RFC 7748, section 6.1, checks the X25519 above before anything is written.
alice = bytes.fromhex('77076d0a7318a57d3c16c17251b26645' + 'df4c2f87ebc0992ab177fba51db92c2a')
assert x25519(alice).hex() == '8520f0098930a754748b7ddcb43ef75a0dbf3a0d26381af4eba4a98eaa9b4e6a'

if __name__ == '__main__':
    here = os.path.dirname(os.path.abspath(__file__))
    with open(os.path.join(here, 'keys.json'), 'w') as f:
        json.dump([values(*case) for case in cases], f, indent=2)
        f.write('\n')
