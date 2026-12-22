// SPDX-License-Identifier: GPL-3.0-or-later
//! Reads the iden3 binary files snarkjs writes. Every length is checked, because the
//! files come from outside.
use ark_bls12_381::{Fq, Fq2, Fr, G1Affine, G2Affine};
use ark_ec::AffineRepr;
use ark_ff::{BigInt, PrimeField};

pub type Result<T> = core::result::Result<T, &'static str>;

/// Bytes read front to back.
pub struct Reader<'a>(&'a [u8]);

impl<'a> Reader<'a> {
    pub fn new(bytes: &'a [u8]) -> Self {
        Reader(bytes)
    }
    pub fn take(&mut self, n: usize) -> Result<&'a [u8]> {
        if n > self.0.len() {
            return Err("file is cut short");
        }
        let (head, tail) = self.0.split_at(n);
        self.0 = tail;
        Ok(head)
    }
    pub fn u32(&mut self) -> Result<usize> {
        let b = self.take(4)?;
        Ok(u32::from_le_bytes([b[0], b[1], b[2], b[3]]) as usize)
    }
    fn u64(&mut self) -> Result<usize> {
        let (low, high) = (self.u32()?, self.u32()?);
        if high != 0 {
            return Err("section is too long");
        }
        Ok(low)
    }
    fn limbs<const N: usize>(&mut self) -> Result<BigInt<N>> {
        let mut out = [0u64; N];
        for limb in out.iter_mut() {
            let b = self.take(8)?;
            *limb = u64::from_le_bytes([b[0], b[1], b[2], b[3], b[4], b[5], b[6], b[7]]);
        }
        Ok(BigInt::new(out))
    }
    /// Checks a modulus written in the file against the field's own.
    pub fn modulus<F: PrimeField<BigInt = BigInt<N>>, const N: usize>(&mut self) -> Result<()> {
        if self.u32()? != 8 * N || self.limbs::<N>()? != F::MODULUS {
            return Err("file is not for BLS12-381");
        }
        Ok(())
    }
    /// A scalar in plain form.
    pub fn scalar(&mut self) -> Result<Fr> {
        Fr::from_bigint(self.limbs()?).ok_or("scalar is out of range")
    }
    /// A key coefficient. The file stores it with two Montgomery factors.
    pub fn coefficient(&mut self) -> Result<Fr> {
        let once = self.montgomery_fr()?.into_bigint();
        Ok(Fr::new_unchecked(once))
    }
    fn montgomery_fr(&mut self) -> Result<Fr> {
        let x = self.limbs()?;
        if x >= Fr::MODULUS {
            return Err("coefficient is out of range");
        }
        Ok(Fr::new_unchecked(x))
    }
    // Coordinates are already in the Montgomery form arkworks uses in memory.
    fn fq(&mut self) -> Result<Fq> {
        let x = self.limbs()?;
        if x >= Fq::MODULUS {
            return Err("coordinate is out of range");
        }
        Ok(Fq::new_unchecked(x))
    }
    pub fn g1(&mut self) -> Result<G1Affine> {
        let p = G1Affine::new_unchecked(self.fq()?, self.fq()?);
        on_curve(p, p.is_on_curve())
    }
    pub fn g2(&mut self) -> Result<G2Affine> {
        let x = Fq2::new(self.fq()?, self.fq()?);
        let y = Fq2::new(self.fq()?, self.fq()?);
        let p = G2Affine::new_unchecked(x, y);
        on_curve(p, p.is_on_curve())
    }
    pub fn end(&self) -> Result<()> {
        if self.0.is_empty() {
            Ok(())
        } else {
            Err("section has extra bytes")
        }
    }
}

/// The file writes the point at infinity as zeros, which are not on the curve.
fn on_curve<P: AffineRepr>(p: P, ok: bool) -> Result<P> {
    match p.xy() {
        Some((x, y)) if x == P::BaseField::default() && y == P::BaseField::default() => {
            Ok(P::zero())
        }
        _ if ok => Ok(p),
        _ => Err("point is not on the curve"),
    }
}

/// The numbered sections of a file.
pub struct Sections<'a>(Vec<(usize, &'a [u8])>);

impl<'a> Sections<'a> {
    pub fn new(bytes: &'a [u8], magic: &[u8; 4], version: usize) -> Result<Self> {
        let mut r = Reader::new(bytes);
        if r.take(4)? != magic || r.u32()? != version {
            return Err("unknown file type or version");
        }
        let count = r.u32()?;
        let mut all: Vec<(usize, &[u8])> = Vec::new();
        for _ in 0..count {
            let id = r.u32()?;
            let len = r.u64()?;
            if all.iter().any(|s| s.0 == id) {
                return Err("section is repeated");
            }
            all.push((id, r.take(len)?));
        }
        r.end()?;
        Ok(Sections(all))
    }
    pub fn get(&self, id: usize) -> Result<Reader<'a>> {
        let found = self.0.iter().find(|s| s.0 == id);
        found.map(|s| Reader::new(s.1)).ok_or("section is missing")
    }
    /// A section holding exactly `n` items.
    pub fn list<T>(
        &self,
        id: usize,
        n: usize,
        item: impl Fn(&mut Reader<'a>) -> Result<T>,
    ) -> Result<Vec<T>> {
        let mut r = self.get(id)?;
        // Every item takes 32 bytes or more. Checked first, so a false count reserves nothing.
        if n > r.0.len() / 32 {
            return Err("file is cut short");
        }
        let mut out = Vec::with_capacity(n);
        for _ in 0..n {
            out.push(item(&mut r)?);
        }
        r.end()?;
        Ok(out)
    }
}
