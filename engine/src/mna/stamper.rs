use crate::mna::matrix::Matrix;
use crate::components::{isource::ISource, resistor::Resistor, vsource::VSource};

/// The assembled MNA system before solving:
///
///   [ G   B ] [ v ]   [ i ]
///   [ C   D ] [ j ] = [ e ]
///
/// For resistors only the G (conductance) sub-block is non-zero.
/// Each voltage source adds one row/column (the branch current j_k).
pub struct MnaSystem {
    /// Full MNA A-matrix (size = n_nodes + n_vsources).
    pub a: Matrix,
    /// RHS vector b (size = n_nodes + n_vsources).
    pub b: Vec<f64>,
    /// Number of circuit nodes (ground = 0, so n_nodes independent nodes).
    pub n_nodes: usize,
    /// Number of voltage sources (these add extra rows/cols).
    pub n_vsources: usize,
}

impl MnaSystem {
    pub fn new(n_nodes: usize, n_vsources: usize) -> Self {
        let size = n_nodes + 1 + n_vsources;
        Self {
            a: Matrix::new(size),
            b: vec![0.0; size],
            n_nodes,
            n_vsources,
        }
    }

    /// Stamp a resistor into the G sub-block.
    pub fn stamp_resistor(&mut self, r: &Resistor) -> Result<(), String> {
        if r.value.abs() < 1e-18 {
            return Err("Resistor value must be non-zero".into());
        }
        let g = 1.0 / r.value;

        self.a.add(r.n1, r.n1, g);
        self.a.add(r.n2, r.n2, g);
        self.a.add(r.n1, r.n2, -g);
        self.a.add(r.n2, r.n1, -g);
        Ok(())
    }

    /// Stamp an ideal voltage source using the standard MNA augmentation.
    ///
    /// For source k (0-indexed), the extra row/col index is `n_nodes + 1 + k`.
    pub fn stamp_vsource(&mut self, vs: &VSource, source_idx: usize) -> Result<(), String> {
        let extra = self.n_nodes + 1 + source_idx;
        let size = self.a.n;
        if extra >= size {
            return Err(format!(
                "voltage source index {} out of bounds (matrix size {})",
                extra, size
            ));
        }

        // B sub-block: positive terminal gets +1, negative gets -1
        self.a.add(vs.pos, extra, 1.0);
        self.a.add(extra, vs.pos, 1.0);
        self.a.add(vs.neg, extra, -1.0);
        self.a.add(extra, vs.neg, -1.0);

        // e vector: voltage value in the extra row
        self.b[extra] = vs.value;
        Ok(())
    }

    /// Stamp an ideal current source into the RHS vector only.
    ///
    /// An ideal current source injects `is.value` amperes into node `is.pos`
    /// and draws the same current from node `is.neg`. No extra matrix rows
    /// are needed — it is a pure RHS contribution.
    pub fn stamp_isource(&mut self, is: &ISource) -> Result<(), String> {
        let n = self.a.n;
        if is.pos >= n || is.neg >= n {
            return Err(format!(
                "isource node out of bounds (pos={}, neg={}, matrix size {})",
                is.pos, is.neg, n
            ));
        }
        self.b[is.pos] += is.value;
        self.b[is.neg] -= is.value;
        Ok(())
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::components::resistor::Resistor;
    use crate::components::vsource::VSource;

    #[test]
    fn stamp_single_resistor_to_ground() {
        // 1 node, 1 resistor from node 1 to ground (100Ω)
        let mut sys = MnaSystem::new(1, 0);
        sys.stamp_resistor(&Resistor { n1: 1, n2: 0, value: 100.0 }).unwrap();
        // G matrix should be [[0.01, -0.01], [-0.01, 0.01]]
        assert!((sys.a.get(1, 1) - 0.01).abs() < 1e-12);
    }

    #[test]
    fn stamp_vsource_basic() {
        // node 1, 1 vsource, check B block populated
        let mut sys = MnaSystem::new(1, 1);
        sys.stamp_vsource(&VSource { pos: 1, neg: 0, value: 5.0 }, 0).unwrap();
        // a[1][2] = 1, a[2][1] = 1, b[2] = 5
        assert!((sys.a.get(1, 2) - 1.0).abs() < 1e-12);
        assert!((sys.a.get(2, 1) - 1.0).abs() < 1e-12);
        assert!((sys.b[2] - 5.0).abs() < 1e-12);
    }

    #[test]
    fn stamp_isource_basic() {
        // 1 isource injecting 0.01 A into node 1 from ground (node 0)
        let mut sys = MnaSystem::new(1, 0);
        sys.stamp_isource(&ISource { pos: 1, neg: 0, value: 0.01 }).unwrap();
        // b[1] += 0.01, b[0] -= 0.01
        assert!((sys.b[1] - 0.01).abs() < 1e-12);
        assert!((sys.b[0] + 0.01).abs() < 1e-12);
        // Matrix should be untouched (all zeros)
        assert!((sys.a.get(0, 0)).abs() < 1e-12);
        assert!((sys.a.get(1, 1)).abs() < 1e-12);
    }
}
