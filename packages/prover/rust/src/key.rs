// SPDX-License-Identifier: GPL-3.0-or-later
//! A snarkjs Groth16 key and the proofs made with it.
use crate::file::{Reader, Result, Sections};
use crate::prove::create_proof;
use ark_bls12_381::{Bls12_381, Fr};
use ark_ec::AffineRepr;
use ark_ff::{One, PrimeField};
use ark_groth16::{
    prepare_verifying_key, Groth16, PreparedVerifyingKey, Proof, ProvingKey, VerifyingKey,
};
use ark_poly::{EvaluationDomain, Radix2EvaluationDomain};
use ark_relations::gr1cs::Matrix;

type Scheme = Groth16<Bls12_381>;

pub struct Key {
    key: ProvingKey<Bls12_381>,
    verifier: PreparedVerifyingKey<Bls12_381>,
    /// The `a` and `b` matrices. `c` follows from them for a valid witness.
    matrices: [Matrix<Fr>; 2],
    signals: usize,
    /// Public signals and the constant one before them.
    inputs: usize,
}

impl Key {
    pub fn read(zkey: &[u8]) -> Result<Key> {
        let all = Sections::new(zkey, b"zkey", 1)?;
        let mut kind = all.get(1)?;
        if kind.u32()? != 1 {
            return Err("key is not for Groth16");
        }
        let mut r = all.get(2)?;
        r.modulus::<ark_bls12_381::Fq, 6>()?;
        r.modulus::<Fr, 4>()?;
        let (signals, public, domain) = (r.u32()?, r.u32()?, r.u32()?);
        let inputs = public.checked_add(1).ok_or("key sizes don't match")?;
        let known = Radix2EvaluationDomain::<Fr>::compute_size_of_domain(domain) == Some(domain);
        // snarkjs roots need a domain twice as large, hence below the field's limit of 2^32.
        if inputs > signals || !known || !(2..=1 << 28).contains(&domain) {
            return Err("key sizes don't match");
        }
        let (alpha_g1, beta_g1, beta_g2) = (r.g1()?, r.g1()?, r.g2()?);
        let (gamma_g2, delta_g1, delta_g2) = (r.g2()?, r.g1()?, r.g2()?);
        // Without delta the blinding has no effect, and proofs would leak the witness.
        if delta_g1.is_zero() || delta_g2.is_zero() {
            return Err("key has no delta");
        }
        r.end()?;
        let gamma_abc_g1 = all.list(3, inputs, Reader::g1)?;
        let vk = VerifyingKey { alpha_g1, beta_g2, gamma_g2, delta_g2, gamma_abc_g1 };
        let key = ProvingKey {
            vk,
            beta_g1,
            delta_g1,
            a_query: all.list(5, signals, Reader::g1)?,
            b_g1_query: all.list(6, signals, Reader::g1)?,
            b_g2_query: all.list(7, signals, Reader::g2)?,
            l_query: all.list(8, signals - inputs, Reader::g1)?,
            h_query: all.list(9, domain, Reader::g1)?,
        };
        let matrices = matrices(all.get(4)?, domain, signals)?;
        let verifier = prepare_verifying_key(&key.vk);
        Ok(Key { key, verifier, matrices, signals, inputs })
    }

    /// Proves a witness and checks the result, so a wrong proof never leaves this function.
    pub fn prove(&self, wtns: &[u8]) -> Result<(Proof<Bls12_381>, Vec<Fr>)> {
        let all = Sections::new(wtns, b"wtns", 2)?;
        let mut head = all.get(1)?;
        head.modulus::<Fr, 4>()?;
        if head.u32()? != self.signals {
            return Err("witness is for another circuit");
        }
        head.end()?;
        let w = all.list(2, self.signals, Reader::scalar)?;
        if !w[0].is_one() {
            return Err("witness doesn't start with one");
        }
        let proof = {
            let (r, s) = (random(getrandom::fill)?, random(getrandom::fill)?);
            create_proof(&self.key, &self.matrices, self.inputs, &w, r, s)?
        };
        let public = w[1..self.inputs].to_vec();
        let checked = Scheme::verify_proof(&self.verifier, &proof, &public);
        if !matches!(checked, Ok(true)) {
            return Err("witness doesn't satisfy the circuit");
        }
        Ok((proof, public))
    }
}

fn matrices(mut r: Reader, domain: usize, signals: usize) -> Result<[Matrix<Fr>; 2]> {
    let mut out = [vec![Vec::new(); domain], vec![Vec::new(); domain]];
    for _ in 0..r.u32()? {
        let (matrix, row, signal, value) = (r.u32()?, r.u32()?, r.u32()?, r.coefficient()?);
        if matrix > 1 || row >= domain || signal >= signals {
            return Err("coefficient is out of place");
        }
        out[matrix][row].push((value, signal));
    }
    r.end()?;
    Ok(out)
}

/// Blinding factor. 64 bytes keep the reduction's bias below 2^-256.
fn random<E>(fill: impl Fn(&mut [u8]) -> std::result::Result<(), E>) -> Result<Fr> {
    let mut bytes = [0u8; 64];
    fill(&mut bytes).map_err(|_| "no source of randomness")?;
    Ok(Fr::from_le_bytes_mod_order(&bytes))
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::reduction::SnarkjsReduction;

    const ZKEY: &[u8] = include_bytes!("../../test/circuit/.work/steps.zkey");
    const WTNS: &[u8] = include_bytes!("../../test/circuit/.work/steps.wtns");

    /// Where a section's contents start.
    fn section(file: &[u8], id: u32) -> usize {
        let word = |at: usize| u32::from_le_bytes(file[at..at + 4].try_into().unwrap());
        let mut at = 12;
        while word(at) != id {
            at += 12 + word(at + 4) as usize;
        }
        at + 12
    }
    fn changed(file: &[u8], at: usize) -> Vec<u8> {
        let mut out = file.to_vec();
        out[at] ^= 1;
        out
    }

    #[test]
    fn proves_and_rejects_altered_proofs() {
        let key = Key::read(ZKEY).unwrap();
        let (proof, public) = key.prove(WTNS).unwrap();
        let valid = |p: &Proof<Bls12_381>, x: &[Fr]| Scheme::verify_proof(&key.verifier, p, x);
        assert!(valid(&proof, &public).unwrap());
        for i in 0..public.len() {
            let mut other = public.clone();
            other[i] += Fr::one();
            assert!(!valid(&proof, &other).unwrap());
        }
        let vk = &key.key.vk;
        for other in [
            Proof { a: vk.alpha_g1, ..proof.clone() },
            Proof { b: vk.beta_g2, ..proof.clone() },
            Proof { c: vk.alpha_g1, ..proof.clone() },
        ] {
            assert!(!valid(&other, &public).unwrap());
        }
    }

    #[test]
    fn blinds_every_proof() {
        let key = Key::read(ZKEY).unwrap();
        let (one, two) = (key.prove(WTNS).unwrap().0, key.prove(WTNS).unwrap().0);
        assert!(one.a != two.a && one.b != two.b && one.c != two.c);
    }

    #[test]
    fn makes_no_blinding_without_randomness() {
        assert_eq!(random(|_| Err(())), Err("no source of randomness"));
        // Filled only in part before it failed: what is there must not be used either.
        let partly = |bytes: &mut [u8]| {
            bytes[..8].fill(1);
            Err(())
        };
        assert_eq!(random(partly), Err("no source of randomness"));
    }

    #[test]
    fn takes_64_bytes_for_each_blinding() {
        let count = |bytes: &mut [u8]| {
            bytes.iter_mut().zip(1..).for_each(|(b, i)| *b = i);
            Ok::<_, ()>(())
        };
        let all: Vec<u8> = (1..=64).collect();
        assert_eq!(random(count), Ok(Fr::from_le_bytes_mod_order(&all)));
    }

    #[test]
    fn matches_ark_groth16() {
        let key = Key::read(ZKEY).unwrap();
        let all = Sections::new(WTNS, b"wtns", 2).unwrap();
        let w = all.list(2, key.signals, Reader::scalar).unwrap();
        for (r, s) in [(3u64, 5u64), (0, 0), (0, 7), (u64::MAX, 11)] {
            let (r, s) = (Fr::from(r), Fr::from(s));
            let ours = create_proof(&key.key, &key.matrices, key.inputs, &w, r, s).unwrap();
            type Library = Groth16<Bls12_381, SnarkjsReduction>;
            let theirs = Library::create_proof_with_reduction_and_matrices(
                &key.key,
                r,
                s,
                &key.matrices,
                key.inputs,
                key.matrices[0].len(),
                &w,
            );
            assert_eq!(ours, theirs.unwrap());
        }
    }

    #[test]
    fn rejects_a_witness_that_breaks_the_circuit() {
        let key = Key::read(ZKEY).unwrap();
        let values = section(WTNS, 2);
        for signal in 0..key.signals {
            let found = key.prove(&changed(WTNS, values + 32 * signal)).err();
            let expected = match signal {
                0 => "witness doesn't start with one",
                _ => "witness doesn't satisfy the circuit",
            };
            assert_eq!(found, Some(expected), "signal {signal}");
        }
    }

    #[test]
    fn rejects_malformed_files_without_panicking() {
        let key = Key::read(ZKEY).unwrap();
        for at in (0..ZKEY.len()).step_by(997) {
            assert!(Key::read(&ZKEY[..at]).is_err());
        }
        for at in 0..WTNS.len() {
            assert!(key.prove(&WTNS[..at]).is_err());
        }
        // Every byte of the headers, then one in each point list.
        for at in (0..section(ZKEY, 2)).chain([3, 5, 6, 7, 8, 9].map(|id| section(ZKEY, id))) {
            assert!(Key::read(&changed(ZKEY, at)).is_err(), "byte {at}");
        }
        let sizes = section(ZKEY, 2) + 4 + 48 + 4 + 32;
        for at in sizes..sizes + 12 {
            assert!(Key::read(&changed(ZKEY, at)).is_err(), "size byte {at}");
        }
        assert!(Key::read(&[ZKEY, &[0]].concat()).is_err());
        assert!(Key::read(WTNS).is_err());
    }

    #[test]
    fn rejects_false_counts_and_a_missing_delta() {
        let sizes = section(ZKEY, 2) + 4 + 48 + 4 + 32;
        let mut file = ZKEY.to_vec();
        file[sizes..sizes + 4].fill(0xff);
        assert_eq!(Key::read(&file).err(), Some("file is cut short"));
        // alpha and beta in G1, beta and gamma in G2, then delta in G1 and in G2.
        let delta = sizes + 12 + 96 + 96 + 192 + 192;
        for (at, len) in [(delta, 96), (delta + 96, 192)] {
            let mut file = ZKEY.to_vec();
            file[at..at + len].fill(0);
            assert_eq!(Key::read(&file).err(), Some("key has no delta"));
        }
    }

    #[test]
    fn rejects_a_scalar_above_the_modulus() {
        let key = Key::read(ZKEY).unwrap();
        let mut file = WTNS.to_vec();
        let last = section(WTNS, 2) + 32 * key.signals;
        file[last - 32..last].fill(0xff);
        assert_eq!(key.prove(&file).err(), Some("scalar is out of range"));
    }
}
