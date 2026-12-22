// SPDX-License-Identifier: GPL-3.0-or-later
//! The step of Groth16 where snarkjs keys differ from arkworks ones.
//!
//! snarkjs evaluates `a * b - c` on the odd half of a domain twice as large, and its keys
//! hold the matching points. The transforms are arkworks' own. `ark-circom` has the same
//! step with arkworks' roots of unity, and reads BN254 keys only.
use ark_ff::PrimeField;
use ark_groth16::r1cs_to_qap::{evaluate_constraint, LibsnarkReduction, R1CSToQAP};
use ark_poly::{EvaluationDomain, Radix2EvaluationDomain};
use ark_relations::gr1cs::{ConstraintSystemRef, Matrix, SynthesisError};
#[cfg(feature = "parallel")]
use rayon::prelude::*;

pub struct SnarkjsReduction;

/// The generator of the `size` domain and the odd half's shift, from the non-residue snarkjs
/// uses for BLS12-381. arkworks starts from 7 instead, so its roots don't fit these keys.
fn snarkjs_roots<F: PrimeField>(size: usize) -> (F, F) {
    let odd = (-F::one()).into_bigint() >> F::TWO_ADICITY;
    let mut shift = F::from(5u64).pow(odd);
    for _ in 0..F::TWO_ADICITY - 1 - size.trailing_zeros() {
        shift.square_in_place();
    }
    (shift.square(), shift)
}

impl R1CSToQAP for SnarkjsReduction {
    fn witness_map_from_matrices<F: PrimeField, D: EvaluationDomain<F>>(
        matrices: &[Matrix<F>],
        _inputs: usize,
        size: usize,
        w: &[F],
    ) -> Result<Vec<F>, SynthesisError> {
        let mut domain = Radix2EvaluationDomain::<F>::new(size)
            .ok_or(SynthesisError::PolynomialDegreeTooLarge)?;
        let (generator, shift) = snarkjs_roots::<F>(size);
        domain.group_gen = generator;
        domain.group_gen_inv = generator.inverse().ok_or(SynthesisError::DivisionByZero)?;
        // The key already lists the rows that bind the public signals.
        let row = |m: usize| -> Vec<F> {
            ark_std::cfg_iter!(matrices[m]).map(|r| evaluate_constraint(r, w)).collect()
        };
        let (a, b) = (row(0), row(1));
        let c = a.iter().zip(&b).map(|(x, y)| *x * y).collect();
        let odd_half = |mut v: Vec<F>| {
            domain.ifft_in_place(&mut v);
            Radix2EvaluationDomain::<F>::distribute_powers(&mut v, shift);
            domain.fft_in_place(&mut v);
            v
        };
        let (mut a, b, c) = (odd_half(a), odd_half(b), odd_half(c));
        for ((x, y), z) in a.iter_mut().zip(b).zip(c) {
            *x = *x * y - z;
        }
        Ok(a)
    }

    // The two below build keys. This crate only reads them.
    fn instance_map_with_evaluation<F: PrimeField, D: EvaluationDomain<F>>(
        cs: ConstraintSystemRef<F>,
        t: &F,
    ) -> Result<(Vec<F>, Vec<F>, Vec<F>, F, usize, usize), SynthesisError> {
        LibsnarkReduction::instance_map_with_evaluation::<F, D>(cs, t)
    }
    fn h_query_scalars<F: PrimeField, D: EvaluationDomain<F>>(
        _max_power: usize,
        _t: F,
        _zt: F,
        _delta_inverse: F,
    ) -> Result<Vec<F>, SynthesisError> {
        Err(SynthesisError::Unsatisfiable)
    }
}
