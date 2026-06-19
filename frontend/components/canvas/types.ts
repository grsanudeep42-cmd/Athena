// ─── Core geometry ────────────────────────────────────────────────────────────
export interface Vec2 { x: number; y: number }

// ─── Component types ──────────────────────────────────────────────────────────
export type ComponentType = 'resistor' | 'vsource' | 'isource';

export interface CircuitComponent {
  id: string;
  type: ComponentType;
  /** Grid-snapped world position (centre of component) */
  x: number;
  y: number;
  /** 0 | 90 | 180 | 270 */
  rotation: number;
  value: number;
  selected: boolean;
}

// ─── Wires ────────────────────────────────────────────────────────────────────
export interface WireEndpoint {
  componentId: string;
  /** 0 = n1/positive, 1 = n2/negative */
  terminal: 0 | 1;
}

export interface Wire {
  id: string;
  from: WireEndpoint;
  to: WireEndpoint;
}

// ─── Full circuit state ───────────────────────────────────────────────────────
export interface CircuitState {
  components: CircuitComponent[];
  wires: Wire[];
  nextId: number;
}

// ─── View transform ───────────────────────────────────────────────────────────
export interface ViewTransform {
  panX: number;
  panY: number;
  zoom: number;
}

// ─── Simulation results ───────────────────────────────────────────────────────
export interface SimResult {
  voltages: number[];
  currents: number[];
}

export interface SimError {
  error: string;
}

// ─── Interaction state ────────────────────────────────────────────────────────
export type InteractionMode =
  | { kind: 'idle' }
  | { kind: 'panning'; lastX: number; lastY: number }
  | { kind: 'dragging'; componentId: string; startX: number; startY: number }
  | { kind: 'wiring'; fromComponentId: string; fromTerminal: 0 | 1; mouseWorld: Vec2 }
  | { kind: 'placing'; componentType: ComponentType; mouseWorld: Vec2 };

// ─── Terminal info ────────────────────────────────────────────────────────────
export interface TerminalHit {
  componentId: string;
  terminal: 0 | 1;
  worldPos: Vec2;
}
