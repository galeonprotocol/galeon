# SPDX-License-Identifier: GPL-3.0-or-later
# Writes the values that a vault contract and this package have to agree on: poseidon.json,
# notes.json, registrations.json, trees.json, envelopes.json, signals.json and refusals.json. Like
# keys.py, it uses only Python's standard library and Foundry's `cast`, and takes nothing from src/.
#   python3 test/vectors/shared.py           writes the files
#   python3 test/vectors/shared.py --check   compares them with a new calculation
import hashlib, json, os, sys, tempfile

sys.dont_write_bytecode = True
from keys import cast, hpke_key, note_domain, owner_key, values, x25519  # noqa: E402
from poseidon import H, R  # noqa: E402
from refusals import refusals  # noqa: E402
from sealing import Sender  # noqa: E402
from trees import TAG, Trees, address  # noqa: E402

HERE = os.path.dirname(os.path.abspath(__file__))
with open(os.path.join(HERE, 'calls.json')) as f:
    CALLS = json.load(f)
VAULT = CALLS['vault']
CHAIN, ADDRESS, TOKEN = int(VAULT['chain']), int(VAULT['vault'], 16), int(VAULT['token'], 16)
OTHER_TOKEN = int('23' * 20, 16)
CONFIG_ID = int(VAULT['configId'], 16)
DOMAIN = note_domain(CHAIN, ADDRESS)
ROLES = ['deposit', 'transfer', 'asp']
TIME = 1800000000
DEADLINE = TIME + 3600
SIGNALS = {
    'deposit': ['outputCommitment', 'tokenId', 'value', 'context'],
    'transact_1x1': ['nullifierHashes[0]', 'outputCommitments[0]', 'stateRoot', 'keystoreRoot']
    + ['associationSetRoot', 'amountOut', 'tokenIdOut', 'context'],
    'ragequit': ['nullifierHash', 'commitment', 'keystoreRoot', 'ownerAddress', 'value', 'tokenId', 'label'],
}

word = lambda x: x.to_bytes(32, 'big')
seed = lambda text: hashlib.sha256(text.encode()).digest()


def keccak(data):
    return bytes.fromhex(cast('keccak', '0x' + data.hex())[2:])


def tagged(tag, *words):
    return keccak(keccak(tag.encode()) + b''.join(x if isinstance(x, bytes) else word(x) for x in words))


# Owners and notes


def owner(name, index, rotation=0):
    k = values(CHAIN, ADDRESS, 1, index, rotation)
    nk, rk = int(k['nk']), int(k['rk'])
    record = {'owner': address(int(k['owner'])), 'nullifyingKeyHash': H(nk), 'authDigest': H(0, rk)}
    record |= {'pub': bytes.fromhex(k['pub'])}
    return {'name': name, 'index': index, 'rotation': rotation, 'nullifyingKey': nk, 'revocationKey': rk} | record


def note(name, who, secret, value, label=None, deposit_secret=None, token=TOKEN):
    own = int(who['owner'], 16)
    hashed = H(own, secret)
    pre = H(hashed, token, value, 0)
    n = {'name': name, 'owner': who['name'], 'secret': secret, 'token': address(token), 'value': value}
    if deposit_secret is not None:
        n['depositSecret'], label = deposit_secret, H(pre, deposit_secret)
    cm = H(pre, label)
    n |= {'noteAddressHash': hashed, 'precommitment': pre, 'label': label, 'commitment': cm}
    return n | {'nullifier': H(who['nullifyingKey'], cm)}


def deposited(name, who, value, token=TOKEN):
    secrets = values(CHAIN, ADDRESS, 1, who['index'], 0, (b'SELF', 0), (b'DEPOSIT', 0))
    return note(name, who, secrets[0], value, deposit_secret=secrets[1], token=token)


def change(name, who, spent, value):
    [secret] = values(CHAIN, ADDRESS, 1, who['index'], 0, (b'NOTE', spent['nullifier'], 0))
    return note(name, who, secret, value, label=spent['label'])


# Registrations


def registration(who):
    types = {'configId': 'bytes32', 'keystore': 'address', 'owner': 'address', 'nullifyingKeyHash': 'uint256'}
    types |= {'authDigest': 'uint256', 'viewingKey': 'bytes32', 'nonce': 'uint256', 'deadline': 'uint256'}
    outer = {'name': 'string', 'version': 'string', 'chainId': 'uint256', 'verifyingContract': 'address'}
    fields = lambda x: [{'name': k, 'type': v} for k, v in x.items()]
    message = {'configId': VAULT['configId'], 'keystore': CALLS['register']['message']['keystore']}
    message |= {k: who[k] for k in ('owner', 'nullifyingKeyHash', 'authDigest')}
    message |= {'viewingKey': who['pub'], 'nonce': 0, 'deadline': DEADLINE}
    typed = {
        'types': {'EIP712Domain': fields(outer), 'Register': fields(types)},
        'primaryType': 'Register',
        'domain': {'name': 'Galeon', 'version': '1', 'chainId': CHAIN, 'verifyingContract': VAULT['vault']},
        'message': text(message),
    }
    key = owner_key(CHAIN, ADDRESS, 1, who['index'])[1]
    with tempfile.NamedTemporaryFile('w', suffix='.json') as f:
        json.dump(typed, f)
        f.flush()
        signed = cast('wallet', 'sign', '--private-key', '0x' + key.hex(), '--data', '--from-file', f.name)
    listed = [{'name': k, 'type': types[k], 'value': message[k]} for k in types]
    return {'name': who['name'], 'domain': typed['domain'], 'type': 'Register', 'fields': listed, 'signature': signed}


# Envelopes


def plaintext(role, n, origin, parent, secret=None):
    first = n['depositSecret'] if role == 'asp' else n['secret']
    parent = n['noteAddressHash'] if role == 'asp' else parent
    ident = hashlib.sha256(b'Galeon/D1' + DOMAIN + word(origin['commitment'])).digest()
    parts = [word(secret or first), n['value'].to_bytes(16, 'big'), TOKEN.to_bytes(20, 'big')]
    parts += [word(n['label']), word(origin['precommitment']), ident, bytes(32), bytes(4), word(parent)]
    return b''.join(parts)


def envelope(name, role, n, recipient, origin=None, parent=0, secret=None):
    plain = plaintext(role, n, origin or n, parent, secret)
    sender = Sender(recipient, b'Galeon/v1', seed('sender of ' + name))
    nonce = seed('nonce of ' + name)
    header = b'\2\1' + sender.enc + nonce
    bound = DOMAIN + bytes([ROLES.index(role)]) + bytes(2) + word(n['commitment']) + header
    sealed = header + sender.seal(bound, plain)
    at = {'name': name, 'role': role, 'roleId': ROLES.index(role), 'slot': 0, 'commitment': n['commitment']}
    parts = {'header': header, 'enc': sender.enc, 'nonce': nonce, 'associatedData': bound}
    return at | {'recipient': recipient, 'plaintext': plain} | parts | {'envelope': sealed, 'hash': keccak(sealed)}


def with_byte(data, at, value):
    return data[:at] + bytes([value]) + data[at + 1 :]


# Contexts and signals


def deposit_hash(t):
    deliveries = tagged('Galeon/deliveries/1', keccak(t['envelope']), keccak(t['aspEnvelope']))
    terms = [int(t['funder'], 16), t['commitment'], t['value'], t['fee'], int(t['feeRecipient'], 16)]
    return tagged('Galeon/deposit/1', CHAIN, ADDRESS, CONFIG_ID, *terms, t['deadline'], deliveries)


def withdraw_hash(t):
    deliveries = tagged('Galeon/deliveries/1', *(keccak(e) for e in t['envelopes']))
    terms = [256 * t['shape'][0] + t['shape'][1], int(t['destination'], 16), t['amountOut'], t['fee']]
    terms += [int(t['feeRecipient'], 16), int(t['adapter'], 16), t['quoteId'], t['deadline']]
    return tagged('Galeon/transact/1', CHAIN, ADDRESS, CONFIG_ID, *terms, deliveries)


HASHES = {'deposit': deposit_hash, 'transact_1x1': withdraw_hash}


def bound(circuit, terms):
    digest = HASHES[circuit](terms)
    return {'terms': terms, 'hash': digest, 'context': int.from_bytes(digest, 'big') % R}


def deposit_call(name, n, funder, pair, changed=None, **extra):
    """`changed` are terms that say something else than the proof."""
    terms = {'funder': address(funder), 'commitment': n['commitment'], 'value': n['value'], 'fee': 0}
    terms |= {'feeRecipient': address(0), 'deadline': DEADLINE}
    terms |= {'envelope': pair[0]['envelope'], 'aspEnvelope': pair[1]['envelope']}
    b = bound('deposit', terms | (changed or {}))
    signals = [n['commitment'], int(n['token'], 16), n['value'], b['context']]
    return {'name': name, 'circuit': 'deposit', 'makes': n['name']} | extra | b | {'signals': signals}


def spend_call(name, circuit, spent, trees, chosen, rest, extra):
    roots = {t: trees.root(t, chosen[t]) for t in chosen}
    head = {'name': name, 'circuit': circuit, 'spends': spent['name']} | extra | {'leaves': chosen, 'roots': roots}
    return head | rest(roots)


def withdrawal(name, spent, out, sealed, destination, trees, chosen, changed=None, **extra):
    amount = spent['value'] - out['value']
    terms = {'shape': [1, 1], 'destination': address(destination), 'amountOut': amount, 'fee': 0}
    terms |= {'feeRecipient': address(0), 'adapter': address(0), 'quoteId': bytes(32)}
    terms |= {'deadline': DEADLINE, 'envelopes': [sealed['envelope']]}
    b = bound('transact_1x1', terms | (changed or {}))

    def rest(roots):
        order = [roots['state'], roots['keystore'], roots['approved'], amount, TOKEN, b['context']]
        return b | {'signals': [spent['nullifier'], out['commitment'], *order]}

    return spend_call(name, 'transact_1x1', spent, trees, chosen, rest, {'makes': out['name']} | extra)


def public_exit(name, n, who, trees, chosen, **extra):
    def rest(roots):
        head = [n['nullifier'], n['commitment'], roots['keystore'], int(who['owner'], 16)]
        return {'signals': [*head, n['value'], TOKEN, n['label']]}

    return spend_call(name, 'ragequit', n, trees, chosen, rest, extra)


def deposit_calls(notes, foreign, sealed):
    """The three deposits, and three that a valid proof doesn't save: their terms say otherwise."""
    pairs = [sealed[2 * i : 2 * i + 2] for i in range(3)]
    names = [n['name'] for n in notes]
    payer = int('33' * 20, 16)
    calls = []
    for i, n in enumerate(notes):
        calls.append(deposit_call(n['name'], n, payer + i, pairs[i], after=names[:i], time=TIME + 60 * i))
    less, else_ = {'value': notes[0]['value'] - 1}, {'commitment': notes[1]['commitment']}
    calls.append(deposit_call('deposit_other_value', notes[0], payer, pairs[0], less))
    calls.append(deposit_call('deposit_other_commitment', notes[0], payer, pairs[0], else_))
    calls.append(deposit_call('deposit_other_token', foreign, payer, pairs[0]))
    return calls


def spending_calls(alice, spent, outs, sealed, trees, after):
    """Everything that spends the first note. Only one of them can ever pass."""
    full = {'state': [0, 1, 2], 'keystore': [0, 1, 2], 'approved': [0, 1, 2]}
    to, elsewhere = int('55' * 20, 16), int('88' * 20, 16)
    now = {'after': after, 'time': TIME + 300}
    first = lambda name, chosen, *changed, **extra: withdrawal(
        name, spent, outs[0], sealed[0], to, trees, chosen, *changed, **extra
    )
    keys = {'keystore': full['keystore']}
    calls = [first('withdraw', full, **now), public_exit('ragequit', spent, alice, trees, keys, **now)]
    grown = full | {'state': [0, 1, 2, 3]}
    calls.append(withdrawal('withdraw_again', spent, outs[1], sealed[1], elsewhere, trees, grown))
    more = {'amountOut': spent['value'] - outs[0]['value'] + 1}
    calls.append(first('withdraw_other_amount', full, more))
    for tree in full:
        calls.append(first(f'withdraw_unknown_{tree}', full | {tree: [0, 4]}))
    calls.append(public_exit('ragequit_unknown_keystore', spent, alice, trees, {'keystore': [0, 4]}))
    return calls


def refused_envelopes(n, recipient, sealed):
    whole, other = sealed[0]['envelope'], sealed[1]['envelope']
    beyond = envelope('secret at the modulus', 'deposit', n, recipient, secret=R)
    bad = [('version 1', with_byte(whole, 0, 1), 'envelope version')]
    bad += [('reserved KEM id', with_byte(whole, 1, 2), 'envelope kem'), ('one byte short', whole[:-1], 'length')]
    bad += [('altered nonce', with_byte(whole, 40, whole[40] ^ 1), 'authentication')]
    bad += [('sealed for the approver', other, 'authentication')]
    bad += [(beyond['name'], beyond['envelope'], 'noncanonical field')]
    return [{'name': n, 'like': 'deposit', 'envelope': e, 'reason': why} for n, e, why in bad]


def hashes():
    inputs = [[1], [1, 2], [1, 2, 3], [1, 2, 3, 4], [0], [0, 0], [R - 1], [R - 1] * 4]
    refused = [[R], [1, R], [R + 1, 1, 1], [1, 1, 1, 2**256 - 1]]
    known = [{'inputs': x, 'hash': H(*x)} for x in inputs]
    return {'modulus': R, 'noteTag': TAG, 'hashes': known, 'refused': [{'inputs': x} for x in refused]}


def build():
    owners = [owner(name, i) for i, name in enumerate(['alice', 'bob', 'carol', 'dave'])]
    alice = owners[0]
    names, amounts = ['deposit', 'deposit_bob', 'deposit_carol'], [75000000, 20000000, 5000000]
    paid = [deposited(*x) for x in zip(names, owners, amounts)]
    foreign = deposited('deposit_other_token', alice, 75000000, OTHER_TOKEN)
    outs = [change('change', alice, paid[0], 44500000), change('change_again', alice, paid[0], 65000000)]

    approver = seed('a test approver')
    approver_key = x25519(hpke_key(approver))
    sealed = []
    for n, who in zip(paid, owners):
        sealed.append(envelope(n['name'], 'deposit', n, who['pub']))
        sealed.append(envelope(n['name'] + '_asp', 'asp', n, approver_key))
    for n in outs:
        sealed.append(envelope(n['name'], 'transfer', n, alice['pub'], paid[0], paid[0]['commitment']))

    trees = Trees(owners, [*paid, outs[0]], [TIME, TIME + 60, TIME + 120, TIME + 300])
    calls = deposit_calls(paid, foreign, sealed)
    calls += spending_calls(alice, paid[0], outs, sealed[-2:], trees, names)
    bad = refused_envelopes(paid[0], alice['pub'], sealed)
    return {
        'poseidon': hashes(),
        'notes': {'vault': VAULT, 'owners': owners, 'notes': [*paid, *outs, foreign]},
        'registrations': [registration(o) for o in owners[:3]],
        'trees': trees.file(owner('alice', 0, 1)),
        'envelopes': {'info': b'Galeon/v1', 'approverSeed': approver, 'envelopes': sealed, 'refused': bad},
        'signals': {'order': SIGNALS, 'calls': calls},
        'refusals': refusals(calls, bound),
    }


def text(x):
    """Every number as a decimal string, and bytes as 0x."""
    if isinstance(x, dict):
        return {k: text(v) for k, v in x.items()}
    if isinstance(x, list):
        return [text(v) for v in x]
    return '0x' + x.hex() if isinstance(x, bytes) else str(x)


if __name__ == '__main__':
    for name, content in build().items():
        path = os.path.join(HERE, name + '.json')
        if '--check' not in sys.argv:
            with open(path, 'w') as f:
                f.write(json.dumps(text(content), indent=2) + '\n')
            continue
        with open(path) as f:
            if json.load(f) != text(content):
                sys.exit(f'{name}.json differs')
        print(f'{name}.json matches')
