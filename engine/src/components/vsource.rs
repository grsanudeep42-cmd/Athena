use serde::{Deserialize, Serialize};

/// An ideal voltage source between nodes `pos` and `neg` with voltage `value` (V).
/// Conventional current flows from `neg` → internal → `pos`.
#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct VSource {
    /// Positive terminal node (ground = 0).
    pub pos: usize,
    /// Negative terminal node (ground = 0).
    pub neg: usize,
    /// Source voltage in Volts.
    pub value: f64,
}
