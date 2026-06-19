use serde::{Deserialize, Serialize};

/// A resistor between nodes n1 and n2 with resistance `value` (Ω).
#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct Resistor {
    /// First terminal (ground = 0).
    pub n1: usize,
    /// Second terminal (ground = 0).
    pub n2: usize,
    /// Resistance in Ohms.
    pub value: f64,
}
