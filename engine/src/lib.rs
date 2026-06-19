//! Athena Circuit Simulation Engine — Phase 1
//!
//! Exposes a single `simulate(json)` function to WebAssembly that accepts
//! a circuit description in JSON and returns node voltages and branch
//! currents as JSON.
//!
//! # Circuit JSON Format
//! ```json
//! {
//!   "nodes": 2,
//!   "components": [
//!     {"type": "vsource", "value": 5.0, "pos": 1, "neg": 0},
//!     {"type": "resistor", "value": 100.0, "n1": 1, "n2": 0}
//!   ]
//! }
//! ```
//!
//! Node 0 is always ground (V = 0).  `nodes` is the count of *non-ground*
//! nodes (so a circuit with nodes 0, 1, 2 has `nodes: 2`).

use wasm_bindgen::prelude::*;
use serde::{Deserialize, Serialize};

pub mod components;
pub mod mna;

use components::{isource::ISource, resistor::Resistor, vsource::VSource};
use mna::{stamper::MnaSystem, solver::solve};

// ---------------------------------------------------------------------------
// JSON Schema
// ---------------------------------------------------------------------------

/// A single component entry in the circuit JSON.
#[derive(Debug, Deserialize)]
struct ComponentJson {
    #[serde(rename = "type")]
    kind: String,
    value: f64,
    // Resistor fields
    n1: Option<usize>,
    n2: Option<usize>,
    // Voltage source fields
    pos: Option<usize>,
    neg: Option<usize>,
}

/// Top-level circuit description.
#[derive(Debug, Deserialize)]
struct CircuitJson {
    /// Number of non-ground nodes (ground is always node 0).
    nodes: usize,
    components: Vec<ComponentJson>,
}

/// Simulation result returned as JSON.
#[derive(Debug, Serialize)]
struct SimResult {
    /// Voltage at every node; index 0 = ground (always 0.0).
    voltages: Vec<f64>,
    /// Branch current through each voltage source, in source order (A).
    currents: Vec<f64>,
}

/// Error result serialised to JSON so the caller can distinguish errors from
/// valid (possibly zero-valued) results without throwing JS exceptions.
#[derive(Debug, Serialize)]
struct SimError {
    error: String,
}

// ---------------------------------------------------------------------------
// Core simulation logic (pure Rust, no WASM — easy to unit-test)
// ---------------------------------------------------------------------------

fn simulate_inner(circuit: &CircuitJson) -> Result<SimResult, String> {
    let n_nodes = circuit.nodes;
    if n_nodes == 0 {
        return Err("Circuit must have at least one non-ground node".into());
    }

    // Count voltage sources so we can size the MNA matrix correctly.
    // Current sources do NOT add extra rows — only vsources do.
    let n_vsources = circuit
        .components
        .iter()
        .filter(|c| c.kind == "vsource")
        .count();

    let mut sys = MnaSystem::new(n_nodes, n_vsources);
    let mut vs_idx = 0usize;

    for comp in &circuit.components {
        match comp.kind.as_str() {
            "resistor" => {
                let n1 = comp.n1.ok_or("resistor missing field 'n1'")?;
                let n2 = comp.n2.ok_or("resistor missing field 'n2'")?;
                sys.stamp_resistor(&Resistor { n1, n2, value: comp.value })?;
            }
            "vsource" => {
                let pos = comp.pos.ok_or("vsource missing field 'pos'")?;
                let neg = comp.neg.ok_or("vsource missing field 'neg'")?;
                sys.stamp_vsource(&VSource { pos, neg, value: comp.value }, vs_idx)?;
                vs_idx += 1;
            }
            "isource" => {
                let pos = comp.pos.ok_or("isource missing field 'pos'")?;
                let neg = comp.neg.ok_or("isource missing field 'neg'")?;
                sys.stamp_isource(&ISource { pos, neg, value: comp.value })?;
            }
            other => {
                return Err(format!("unknown component type: '{}'", other));
            }
        }
    }

    // After building the full MNA matrix, add ground constraint:
    // Set row 0 to identity: G[0][0] = 1, all other G[0][j] = 0, b[0] = 0
    // This forces V_0 = 0 (ground)
    add_ground_constraint(&mut sys.a, &mut sys.b);

    // Solve the assembled MNA system A·x = b.
    let x = solve(&sys.a, &sys.b)?;

    // Reconstruct node voltages: x[0..=n_nodes] = V[0], V[1], …, V[n_nodes]
    let mut voltages = vec![0.0f64; n_nodes + 1];
    for i in 0..=n_nodes {
        voltages[i] = x[i];
    }

    // Branch currents: x[(n_nodes + 1)..] = j[0], j[1], …
    // MNA's j_k is the current entering the positive terminal from the external
    // network, which flows *into* the source — the source delivers -j_k to the
    // circuit. We negate so that a source supplying current reads positive.
    let currents: Vec<f64> = (0..n_vsources).map(|k| -x[n_nodes + 1 + k]).collect();

    Ok(SimResult { voltages, currents })
}

pub fn add_ground_constraint(matrix: &mut crate::mna::matrix::Matrix, rhs: &mut Vec<f64>) {
    let n = matrix.n;
    for j in 0..n {
        matrix.set(0, j, 0.0);
    }
    matrix.set(0, 0, 1.0);
    rhs[0] = 0.0;
}

// ---------------------------------------------------------------------------
// WASM entry point
// ---------------------------------------------------------------------------

/// Simulate a circuit described by a JSON string.
///
/// Returns a JSON string. On success: `{"voltages": [...], "currents": [...]}`.
/// On error:  `{"error": "..."}`.
///
/// This function **never panics** — all errors are captured and returned as
/// a JSON error object.
#[wasm_bindgen]
pub fn simulate(circuit_json: &str) -> String {
    let result: Result<SimResult, String> = (|| {
        let circuit: CircuitJson = serde_json::from_str(circuit_json)
            .map_err(|e| format!("JSON parse error: {}", e))?;
        simulate_inner(&circuit)
    })();

    match result {
        Ok(sim) => serde_json::to_string(&sim)
            .unwrap_or_else(|e| format!("{{\"error\":\"serialisation failed: {}\"}}", e)),
        Err(msg) => {
            let err = SimError { error: msg };
            serde_json::to_string(&err)
                .unwrap_or_else(|_| "{\"error\":\"unknown error\"}".into())
        }
    }
}

// ---------------------------------------------------------------------------
// Unit tests (run with `cargo test`)
// ---------------------------------------------------------------------------

#[cfg(test)]
mod tests {
    use super::*;

    fn run(json: &str) -> SimResult {
        let circuit: CircuitJson = serde_json::from_str(json).unwrap();
        simulate_inner(&circuit).unwrap()
    }

    /// 5 V source + 100 Ω resistor → I = 0.05 A
    #[test]
    fn test_5v_100ohm() {
        let result = run(r#"{
            "nodes": 1,
            "components": [
                {"type": "vsource", "value": 5.0, "pos": 1, "neg": 0},
                {"type": "resistor", "value": 100.0, "n1": 1, "n2": 0}
            ]
        }"#);
        assert!((result.voltages[1] - 5.0).abs() < 1e-9, "V1={}", result.voltages[1]);
        assert!((result.currents[0] - 0.05).abs() < 1e-9, "I={}", result.currents[0]);
    }

    /// 12 V source + 1 kΩ resistor → I = 0.012 A
    #[test]
    fn test_12v_1kohm() {
        let result = run(r#"{
            "nodes": 1,
            "components": [
                {"type": "vsource", "value": 12.0, "pos": 1, "neg": 0},
                {"type": "resistor", "value": 1000.0, "n1": 1, "n2": 0}
            ]
        }"#);
        assert!((result.voltages[1] - 12.0).abs() < 1e-9);
        assert!((result.currents[0] - 0.012).abs() < 1e-9, "I={}", result.currents[0]);
    }

    /// Voltage divider: 5 V, R1=100 Ω, R2=100 Ω → mid node = 2.5 V
    #[test]
    fn test_voltage_divider() {
        // Topology:
        //   node 0 = GND
        //   node 1 = V_source positive terminal (5 V)
        //   node 2 = mid-point between R1 and R2
        //   R1: node1 → node2 (100 Ω)
        //   R2: node2 → node0 (100 Ω)
        let result = run(r#"{
            "nodes": 2,
            "components": [
                {"type": "vsource", "value": 5.0, "pos": 1, "neg": 0},
                {"type": "resistor", "value": 100.0, "n1": 1, "n2": 2},
                {"type": "resistor", "value": 100.0, "n1": 2, "n2": 0}
            ]
        }"#);
        assert!((result.voltages[1] - 5.0).abs() < 1e-9, "V1={}", result.voltages[1]);
        assert!((result.voltages[2] - 2.5).abs() < 1e-9, "V2={}", result.voltages[2]);
        // Total current = 5 / 200 = 0.025 A
        assert!((result.currents[0] - 0.025).abs() < 1e-9, "I={}", result.currents[0]);
    }

    /// Bad JSON returns an error string (not a panic).
    #[test]
    fn test_bad_json_no_panic() {
        let out = simulate("not valid json {{");
        assert!(out.contains("\"error\""), "output: {}", out);
    }

    /// Unknown component type returns an error (not a panic).
    #[test]
    fn test_unknown_component() {
        let out = simulate(r#"{"nodes":1,"components":[{"type":"inductor","value":1e-3,"n1":1,"n2":0}]}"#);
        assert!(out.contains("\"error\""), "output: {}", out);
    }

    /// Zero-resistance resistor → error (not a panic).
    #[test]
    fn test_zero_resistance() {
        let out = simulate(r#"{"nodes":1,"components":[
            {"type":"vsource","value":5.0,"pos":1,"neg":0},
            {"type":"resistor","value":0.0,"n1":1,"n2":0}
        ]}"#);
        assert!(out.contains("\"error\""), "output: {}", out);
    }

    /// 1 mA current source into 1 kΩ → V = 1 V
    #[test]
    fn test_isource_1ma_1kohm() {
        let result = run(r#"{
            "nodes": 1,
            "components": [
                {"type": "isource", "value": 0.001, "pos": 1, "neg": 0},
                {"type": "resistor", "value": 1000.0, "n1": 1, "n2": 0}
            ]
        }"#);
        // V1 = I * R = 0.001 * 1000 = 1.0 V
        assert!((result.voltages[1] - 1.0).abs() < 1e-9, "V1={}", result.voltages[1]);
    }

    /// Current divider: 2 mA isource, R1=1kΩ ∥ R2=1kΩ → V = 1 V
    #[test]
    fn test_isource_current_divider() {
        let result = run(r#"{
            "nodes": 1,
            "components": [
                {"type": "isource", "value": 0.002, "pos": 1, "neg": 0},
                {"type": "resistor", "value": 1000.0, "n1": 1, "n2": 0},
                {"type": "resistor", "value": 1000.0, "n1": 1, "n2": 0}
            ]
        }"#);
        // Parallel conductance = 2/1000 = 0.002 S; V = I/G = 1.0 V
        assert!((result.voltages[1] - 1.0).abs() < 1e-9, "V1={}", result.voltages[1]);
    }
}
