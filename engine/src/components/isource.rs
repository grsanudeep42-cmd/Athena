use serde::{Deserialize, Serialize};

/// An ideal current source between nodes `pos` and `neg` with current `value` (A).
/// Conventional current flows from `neg` → external circuit → `pos`
/// (i.e. current is injected into node `pos`).
#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct ISource {
    /// Node that receives injected current.
    pub pos: usize,
    /// Node that current is drawn from.
    pub neg: usize,
    /// Source current in Amperes.
    pub value: f64,
}
