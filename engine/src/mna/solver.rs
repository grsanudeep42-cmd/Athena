use super::matrix::Matrix;

/// Solve the linear system A·x = b using Gaussian elimination with
/// partial pivoting.  Returns `Err` if the matrix is singular (|pivot| < ε).
///
/// The solution vector x is returned as a fresh `Vec<f64>`.
pub fn solve(a: &Matrix, b: &[f64]) -> Result<Vec<f64>, String> {
    let n = a.n;
    if b.len() != n {
        return Err(format!(
            "dimension mismatch: matrix is {}×{} but rhs has {} elements",
            n,
            n,
            b.len()
        ));
    }

    // Build augmented matrix [A | b] — work on copies so callers keep theirs.
    let mut aug: Vec<Vec<f64>> = (0..n)
        .map(|i| {
            let mut row: Vec<f64> = (0..n).map(|j| a.get(i, j)).collect();
            row.push(b[i]);
            row
        })
        .collect();

    // Forward elimination with partial pivoting.
    for col in 0..n {
        // Find row with maximum absolute value in this column (pivot).
        let pivot_row = (col..n)
            .max_by(|&r1, &r2| {
                aug[r1][col]
                    .abs()
                    .partial_cmp(&aug[r2][col].abs())
                    .unwrap_or(std::cmp::Ordering::Equal)
            })
            .ok_or("empty matrix")?;

        if aug[pivot_row][col].abs() < 1e-14 {
            return Err(format!(
                "singular or near-singular matrix (pivot at col {} is effectively zero)",
                col
            ));
        }

        // Swap current row with pivot row.
        aug.swap(col, pivot_row);

        let pivot = aug[col][col];

        // Eliminate entries below the pivot.
        for row in (col + 1)..n {
            let factor = aug[row][col] / pivot;
            for k in col..=n {
                let sub = factor * aug[col][k];
                aug[row][k] -= sub;
            }
        }
    }

    // Back substitution.
    let mut x = vec![0.0f64; n];
    for i in (0..n).rev() {
        let mut sum = aug[i][n]; // rhs
        for j in (i + 1)..n {
            sum -= aug[i][j] * x[j];
        }
        x[i] = sum / aug[i][i];
    }

    Ok(x)
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::mna::matrix::Matrix;

    fn mat2(a00: f64, a01: f64, a10: f64, a11: f64) -> Matrix {
        let mut m = Matrix::new(2);
        m.set(0, 0, a00);
        m.set(0, 1, a01);
        m.set(1, 0, a10);
        m.set(1, 1, a11);
        m
    }

    #[test]
    fn simple_2x2() {
        // 2x + y = 5
        //  x + 3y = 10  → x=1, y=3
        let m = mat2(2.0, 1.0, 1.0, 3.0);
        let x = solve(&m, &[5.0, 10.0]).unwrap();
        assert!((x[0] - 1.0).abs() < 1e-10, "x[0]={}", x[0]);
        assert!((x[1] - 3.0).abs() < 1e-10, "x[1]={}", x[1]);
    }

    #[test]
    fn identity() {
        let mut m = Matrix::new(3);
        m.set(0, 0, 1.0);
        m.set(1, 1, 1.0);
        m.set(2, 2, 1.0);
        let x = solve(&m, &[1.0, 2.0, 3.0]).unwrap();
        for (i, &xi) in x.iter().enumerate() {
            assert!((xi - (i + 1) as f64).abs() < 1e-12);
        }
    }

    #[test]
    fn singular_returns_err() {
        let m = mat2(1.0, 2.0, 2.0, 4.0); // rows are linearly dependent
        assert!(solve(&m, &[1.0, 2.0]).is_err());
    }
}
