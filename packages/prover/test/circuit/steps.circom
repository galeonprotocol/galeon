pragma circom 2.2.3;
// SPDX-License-Identifier: GPL-3.0-or-later

// Test circuit: knows `secret` and `amount` (16 bits) that lead to `result`. It has the parts
// a proof can get wrong: private and public inputs, an output, a range check and enough rows
// for several rounds of each transform.
template Steps(n) {
    signal input secret;
    signal input amount;
    signal input context;
    signal output result;

    signal bits[16];
    var sum = 0;
    for (var i = 0; i < 16; i++) {
        bits[i] <-- (amount >> i) & 1;
        bits[i] * (bits[i] - 1) === 0;
        sum += bits[i] * 2 ** i;
    }
    sum === amount;

    signal state[n + 1];
    state[0] <== secret * amount;
    for (var i = 0; i < n; i++) {
        state[i + 1] <== (state[i] + i) * (state[i] + secret);
    }
    result <== state[n];

    signal bound;
    bound <== context * context;
}

component main {public [context]} = Steps(200);
