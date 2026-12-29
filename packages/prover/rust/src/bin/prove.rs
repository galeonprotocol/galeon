// SPDX-License-Identifier: GPL-3.0-or-later
//! The prover as a program, for tests. It makes real proofs on one core, much faster than in
//! WebAssembly. The app never uses it.
//!
//! `prove <file.zkey>` reads witnesses from standard input, each after its length in 4
//! little-endian bytes. For each one it prints a line of JSON: the proof as snarkjs writes it,
//! or `{"error":"…"}`. It ends with its input.
use ark_ff::PrimeField;
use galeon_prover::Key;
use std::io::{self, Read, Write};

/// A list of field elements in decimal.
fn list<F: PrimeField>(values: &[F]) -> String {
    let quoted: Vec<String> = values.iter().map(|x| format!("\"{}\"", x.into_bigint())).collect();
    format!("[{}]", quoted.join(","))
}

fn answer(key: &Key, witness: &[u8]) -> String {
    let (p, public) = match key.prove(witness) {
        Ok(made) => made,
        Err(reason) => return format!("{{\"error\":\"{reason}\"}}"),
    };
    let (x, y) = (list(&[p.b.x.c0, p.b.x.c1]), list(&[p.b.y.c0, p.b.y.c1]));
    format!(
        concat!(
            "{{\"proof\":{{\"pi_a\":{},\"pi_b\":[{},{},[\"1\",\"0\"]],\"pi_c\":{},",
            "\"protocol\":\"groth16\",\"curve\":\"bls12381\"}},\"publicSignals\":{}}}"
        ),
        list(&[p.a.x, p.a.y, 1.into()]),
        x,
        y,
        list(&[p.c.x, p.c.y, 1.into()]),
        list(&public),
    )
}

fn main() -> io::Result<()> {
    let path = std::env::args().nth(1).ok_or(io::Error::other("which key?"))?;
    let key = Key::read(&std::fs::read(path)?).map_err(io::Error::other)?;
    let (mut input, mut output) = (io::stdin().lock(), io::stdout().lock());
    let mut size = [0; 4];
    while input.read_exact(&mut size).is_ok() {
        let mut witness = vec![0; u32::from_le_bytes(size) as usize];
        input.read_exact(&mut witness)?;
        writeln!(output, "{}", answer(&key, &witness))?;
        output.flush()?;
    }
    Ok(())
}
