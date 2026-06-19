/// A dense-backed matrix stored in row-major order.
///
/// For typical circuit sizes (< 1 000 nodes) a dense representation is
/// perfectly fine and keeps the LU solver simple and branchless.
#[derive(Debug, Clone)]
pub struct Matrix {
    pub n: usize,
    pub data: Vec<f64>,
}

impl Matrix {
    /// Create an n×n zero matrix.
    pub fn new(n: usize) -> Self {
        Self {
            n,
            data: vec![0.0; n * n],
        }
    }

    #[inline]
    pub fn get(&self, row: usize, col: usize) -> f64 {
        self.data[row * self.n + col]
    }

    #[inline]
    pub fn set(&mut self, row: usize, col: usize, val: f64) {
        self.data[row * self.n + col] = val;
    }

    /// Add `val` to element (row, col) — the core MNA stamping operation.
    #[inline]
    pub fn add(&mut self, row: usize, col: usize, val: f64) {
        self.data[row * self.n + col] += val;
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn add_and_get() {
        let mut m = Matrix::new(3);
        m.add(0, 1, 2.5);
        m.add(0, 1, 1.5);
        assert!((m.get(0, 1) - 4.0).abs() < 1e-12);
    }

    #[test]
    fn zero_init() {
        let m = Matrix::new(4);
        for i in 0..4 {
            for j in 0..4 {
                assert_eq!(m.get(i, j), 0.0);
            }
        }
    }
}
