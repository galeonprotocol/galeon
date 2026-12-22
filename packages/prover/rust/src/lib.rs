// SPDX-License-Identifier: GPL-3.0-or-later
//! Groth16 over BLS12-381 for circom circuits, from snarkjs keys, for the browser.
use ark_ff::{BigInteger, PrimeField};
use wasm_bindgen::prelude::*;

mod file;
mod key;
mod prove;
mod reduction;

pub use key::Key;
#[cfg(feature = "parallel")]
pub use wasm_bindgen_rayon::init_thread_pool;

/// A proving key ready to use. Reading one is slow, so callers keep it.
#[wasm_bindgen]
pub struct Prover(Key);

#[wasm_bindgen]
impl Prover {
    #[wasm_bindgen(constructor)]
    pub fn new(zkey: &[u8]) -> Result<Prover, JsError> {
        Key::read(zkey).map(Prover).map_err(JsError::new)
    }

    /// The proof's eight coordinates (`a`, `b`, `c`) in 48 little-endian bytes each, then
    /// the public signals in 32 each.
    pub fn prove(&self, wtns: &[u8]) -> Result<Vec<u8>, JsError> {
        let (p, public) = self.0.prove(wtns).map_err(JsError::new)?;
        let points = [p.a.x, p.a.y, p.b.x.c0, p.b.x.c1, p.b.y.c0, p.b.y.c1, p.c.x, p.c.y];
        let mut out: Vec<u8> = Vec::with_capacity(8 * 48 + 32 * public.len());
        out.extend(points.iter().flat_map(|x| x.into_bigint().to_bytes_le()));
        out.extend(public.iter().flat_map(|x| x.into_bigint().to_bytes_le()));
        Ok(out)
    }
}
