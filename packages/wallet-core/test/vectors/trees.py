# SPDX-License-Identifier: GPL-3.0-or-later
# The three trees of a vault, for shared.py.
from poseidon import H

DEPTH = {'keystore': 18, 'state': 22, 'approved': 18}
TAG = H(int.from_bytes(b'privacy_pools_note', 'big'))
address = lambda x: '0x' + x.to_bytes(20, 'big').hex()


def tree_levels(leaves):
    """LeanIMT: a node without a right neighbour goes up as it is, so depth follows size."""
    levels = [list(leaves)]
    while len(levels[-1]) > 1:
        row = levels[-1]
        pairs = [row[i : i + 2] for i in range(0, len(row), 2)]
        levels.append([H(*p) if len(p) == 2 else p[0] for p in pairs])
    return levels


def tree_root(leaves):
    return tree_levels(leaves)[-1][0] if leaves else 0


def tree_path(leaves, at):
    """Siblings from the leaf up, and which side each one is on (bit 1: the sibling is on the left).
    Levels where the node goes up alone are left out of both."""
    siblings, index = [], 0
    for row in tree_levels(leaves)[:-1]:
        if at ^ 1 < len(row):
            index |= (at & 1) << len(siblings)
            siblings.append(row[at ^ 1])
        at >>= 1
    return index, siblings


class Trees:
    """The five leaves of each tree. A call names the ones it was proved against."""

    def __init__(self, owners, notes, times):
        fields = ('owner', 'nullifyingKeyHash', 'authDigest')
        records = [{k: o[k] for k in fields} for o in owners]
        records.append(dict(zip(fields, (address(9), 10, 11))))
        states = [{'commitment': n['commitment'], 'time': t} for n, t in zip(notes, times)]
        states.append({'commitment': H(99), 'time': times[-1] + 300})
        labels = [n['label'] for n in notes[:3]] + [H(98), H(97)]
        key_leaf = lambda r: H(int(r['owner'], 16), r['nullifyingKeyHash'], r['authDigest'])
        self.key_leaf = key_leaf
        self.entries = {
            'keystore': [r | {'leaf': key_leaf(r)} for r in records],
            'state': [s | {'leaf': H(TAG, s['commitment'], s['time'])} for s in states],
            'approved': [{'label': x, 'leaf': H(x)} for x in labels],
        }

    def root(self, tree, chosen):
        return tree_root([self.entries[tree][i]['leaf'] for i in chosen])

    def file(self, rotated):
        out = {}
        for name, entries in self.entries.items():
            leaves, paths = [e['leaf'] for e in entries], []
            for size, at in [(1, 0), (2, 1), (3, 0), (3, 2), (5, 3), (5, 4)]:
                index, siblings = tree_path(leaves[:size], at)
                padded = siblings + [0] * (DEPTH[name] - len(siblings))
                path = {'size': size, 'position': at, 'index': index, 'depth': len(siblings)}
                paths.append(path | {'siblings': padded})
            roots = [{'size': i, 'root': tree_root(leaves[:i])} for i in range(6)]
            out[name] = {'maxDepth': DEPTH[name], 'entries': entries, 'roots': roots, 'paths': paths}
        record = {k: rotated[k] for k in ('owner', 'nullifyingKeyHash', 'authDigest')}
        leaves = [self.key_leaf(record)] + [e['leaf'] for e in self.entries['keystore'][1:3]]
        out['keystore']['replaced'] = {'position': 0, 'size': 3} | record
        out['keystore']['replaced'] |= {'leaf': leaves[0], 'root': tree_root(leaves)}
        return out
