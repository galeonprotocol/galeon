// SPDX-License-Identifier: GPL-3.0-or-later
//! Groth16's last step, with the work shared across the page's thread pool.
//!
//! The arithmetic is arkworks'. `ark-groth16` has the same step, but its threaded build
//! starts thread pools a browser can't start. `matches_ark_groth16` holds the two equal.
use crate::file::Result;
use crate::reduction::SnarkjsReduction;
use ark_bls12_381::{Bls12_381, Fr, G1Projective, G2Projective};
use ark_ec::{CurveGroup, VariableBaseMSM};
use ark_ff::{BigInt, PrimeField};
use ark_groth16::{r1cs_to_qap::R1CSToQAP, Proof, ProvingKey};
use ark_poly::Radix2EvaluationDomain;
use ark_relations::gr1cs::Matrix;
use ark_std::cfg_chunks;
#[cfg(feature = "parallel")]
use rayon::prelude::*;

/// Runs both, at once where there are threads.
#[cfg(feature = "parallel")]
use rayon::join;
#[cfg(not(feature = "parallel"))]
fn join<A, B>(a: impl FnOnce() -> A, b: impl FnOnce() -> B) -> (A, B) {
    (a(), b())
}

/// Multi-scalar multiplication: the library's, in chunks. Five of these run at once, so half a
/// chunk per thread keeps every thread busy, and larger chunks cost less.
fn msm<G: VariableBaseMSM<ScalarField = Fr>>(bases: &[G::MulBase], scalars: &[BigInt<4>]) -> G {
    #[cfg(feature = "parallel")]
    let chunks = rayon::current_num_threads().div_ceil(2);
    #[cfg(not(feature = "parallel"))]
    let chunks = 1;
    let size = bases.len().div_ceil(chunks).max(1);
    let pairs = cfg_chunks!(bases, size).zip(cfg_chunks!(scalars, size));
    pairs.map(|(b, s)| G::msm_bigint(b, s)).sum()
}

/// `w` starts with one, then the public signals. `r` and `s` must be fresh and random: they
/// hide the witness.
pub fn create_proof(
    key: &ProvingKey<Bls12_381>,
    matrices: &[Matrix<Fr>],
    inputs: usize,
    w: &[Fr],
    r: Fr,
    s: Fr,
) -> Result<Proof<Bls12_381>> {
    type Domain = Radix2EvaluationDomain<Fr>;
    let size = matrices[0].len();
    let h = SnarkjsReduction::witness_map_from_matrices::<Fr, Domain>(matrices, inputs, size, w)
        .map_err(|_| "proof failed")?;
    let plain = |v: &[Fr]| -> Vec<BigInt<4>> { v.iter().map(|x| x.into_bigint()).collect() };
    let (h, w) = (plain(&h), plain(w));
    let ((a, b1), (b2, (l, h))) = join(
        || {
            join(
                || msm::<G1Projective>(&key.a_query, &w),
                || msm::<G1Projective>(&key.b_g1_query, &w),
            )
        },
        || {
            join(
                || msm::<G2Projective>(&key.b_g2_query, &w),
                || {
                    join(
                        || msm::<G1Projective>(&key.l_query, &w[inputs..]),
                        || msm::<G1Projective>(&key.h_query, &h),
                    )
                },
            )
        },
    );
    let a = a + key.vk.alpha_g1 + key.delta_g1 * r;
    let b1 = b1 + key.beta_g1 + key.delta_g1 * s;
    let b2 = b2 + key.vk.beta_g2 + key.vk.delta_g2 * s;
    let c = l + h + a * s + b1 * r - key.delta_g1 * (r * s);
    Ok(Proof { a: a.into_affine(), b: b2.into_affine(), c: c.into_affine() })
}
