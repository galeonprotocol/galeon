pragma circom 2.2.3;
// SPDX-License-Identifier: GPL-3.0-or-later

// Test circuit with lists as input: the sum of one times the sum of the other.
template Sums() {
    signal input list[3];
    signal input table[2][2];
    signal output product;
    product <== (list[0] + list[1] + list[2]) * (table[0][0] + table[0][1] + table[1][0] + table[1][1]);
}

component main = Sums();
