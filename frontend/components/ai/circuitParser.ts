/**
 * circuitParser.ts
 * Converts AI-generated circuit JSON (from ```circuit blocks) into
 * the CircuitState format used by AthenaCanvas.
 */

import type { CircuitState, CircuitComponent, Wire, ComponentType } from '../canvas/types';

// ─── AI Circuit JSON format ───────────────────────────────────────────────────
export interface AICircuitComponent {
  type: ComponentType;
  value: number;
  // resistor uses n1/n2
  n1?: number;
  n2?: number;
  // vsource uses pos/neg
  pos?: number;
  neg?: number;
}

export interface AICircuitJSON {
  nodes: number;
  components: AICircuitComponent[];
}

// ─── Layout config ────────────────────────────────────────────────────────────
const GRID = 40;         // must match canvas GRID constant

// ─── Topology helpers ─────────────────────────────────────────────────────────

/**
 * Returns the two node indices for any AI component.
 * For vsource: [pos, neg]  (pos = terminal-0, neg = terminal-1)
 * For resistor: [n1, n2]   (n1 = terminal-0, n2 = terminal-1)
 */
function getNodes(c: AICircuitComponent): [number, number] {
  if (c.type === 'vsource') return [c.pos ?? 0, c.neg ?? 0];
  return [c.n1 ?? 0, c.n2 ?? 0];
}

/**
 * Sort the AI components so that:
 *   1. vsource comes first
 *   2. remaining components are chained in series order starting from the
 *      vsource's positive node, following shared nodes.
 *
 * Falls back to original order if topology cannot be resolved.
 */
function sortComponentsByTopology(components: AICircuitComponent[]): AICircuitComponent[] {
  const vsourceIdx = components.findIndex(c => c.type === 'vsource');
  if (vsourceIdx === -1) return components;               // no vsource — leave as-is

  const vsource = components[vsourceIdx];
  const rest = components.filter((_, i) => i !== vsourceIdx);

  const ordered: AICircuitComponent[] = [vsource];
  const [vsPos] = getNodes(vsource);                      // positive terminal of vsource
  let currentNode = vsPos;

  const remaining = [...rest];
  while (remaining.length > 0) {
    const idx = remaining.findIndex(c => {
      const [n1, n2] = getNodes(c);
      return n1 === currentNode || n2 === currentNode;
    });
    if (idx === -1) {
      // topology gap — append whatever is left in original order
      ordered.push(...remaining);
      break;
    }
    const next = remaining.splice(idx, 1)[0];
    // normalise: ensure the shared node is terminal-0 (left side)
    const [n1, n2] = getNodes(next);
    if (n2 === currentNode) {
      // swap n1/n2 so the shared node is on the left
      if (next.type === 'resistor') {
        ordered.push({ ...next, n1: n2, n2: n1 });
      } else if (next.type === 'vsource') {
        ordered.push({ ...next, pos: next.neg, neg: next.pos });
      } else {
        ordered.push(next);
      }
      // advance to the other terminal
      currentNode = n1;
    } else {
      ordered.push(next);
      currentNode = n2;
    }
  }

  return ordered;
}

/**
 * Parse a raw string extracted from a ```circuit block.
 * Returns null if parsing fails.
 */
export function parseCircuitJSON(raw: string): AICircuitJSON | null {
  try {
    const parsed = JSON.parse(raw.trim());
    if (typeof parsed.nodes !== 'number') return null;
    if (!Array.isArray(parsed.components)) return null;

    // Normalise vsource components: pos = non-ground node (> 0), neg = ground node (0)
    parsed.components = parsed.components.map((c: any) => {
      if (c.type === 'vsource') {
        const p = c.pos ?? 0;
        const n = c.neg ?? 0;
        return {
          ...c,
          pos: p > n ? p : n,
          neg: p > n ? n : p,
        };
      }
      return c;
    });

    return parsed as AICircuitJSON;
  } catch {
    return null;
  }
}

/**
 * Extract the first ```circuit block from a markdown string.
 * Returns the raw JSON string inside, or null if not found.
 */
export function extractCircuitBlock(text: string): string | null {
  const match = text.match(/```circuit\s*\n([\s\S]*?)```/);
  return match ? match[1] : null;
}

/**
 * Convert an AICircuitJSON into a full CircuitState with positions and wires.
 *
 * Layout strategy (topology-aware):
 *  - vsource is placed leftmost; resistors follow in series order.
 *  - All components are centred on the same horizontal row.
 *  - Spacing: COMP_SPACING px between component centres.
 *  - Wires are generated for every shared node between adjacent components.
 *  - The ground return path closes the loop (last component → vsource neg).
 */
export function buildCircuitState(ai: AICircuitJSON): CircuitState {
  const COMP_SPACING = 120;   // px between component centres
  const CY = 360;             // centre Y for all components

  // ── 1. Sort components into left-to-right series order ──────────────────────
  const sorted = sortComponentsByTopology(ai.components);

  // ── 2. Assign pixel positions ────────────────────────────────────────────────
  // Snap to GRID; centre the whole chain around x=400
  const totalWidth = (sorted.length - 1) * COMP_SPACING;
  const originX = Math.round((400 - totalWidth / 2) / GRID) * GRID;

  const components: CircuitComponent[] = [];
  const wires: Wire[] = [];
  let nextId = 1;

  // Map from sorted-array-index → assigned component id
  const idByIdx: string[] = [];

  for (let i = 0; i < sorted.length; i++) {
    const aiComp = sorted[i];
    const cx = originX + i * COMP_SPACING;
    const cy = CY;

    const id = String(nextId++);
    idByIdx.push(id);

    components.push({
      id,
      type: aiComp.type,
      x: Math.round(cx / GRID) * GRID,
      y: Math.round(cy / GRID) * GRID,
      rotation: 0,
      value: aiComp.value,
      selected: false,
    });
  }

  // ── 3. Generate wires between adjacent components ────────────────────────────
  // terminal 0 = left terminal (n1 / pos)
  // terminal 1 = right terminal (n2 / neg)
  for (let i = 0; i < sorted.length - 1; i++) {
    wires.push({
      id: String(nextId++),
      from: { componentId: idByIdx[i],     terminal: 1 as const },   // right terminal of comp i
      to:   { componentId: idByIdx[i + 1], terminal: 0 as const },   // left terminal of comp i+1
    });
  }

  // ── 4. Ground return wire: last component right-terminal → vsource neg-terminal ──
  // This closes the series loop back to ground (node 0).
  if (sorted.length >= 2) {
    wires.push({
      id: String(nextId++),
      from: { componentId: idByIdx[sorted.length - 1], terminal: 1 as const },  // last comp right
      to:   { componentId: idByIdx[0],                 terminal: 0 as const },  // vsource neg (terminal 0 is negative/left)
    });
  }

  return { components, wires, nextId };
}

/**
 * Full pipeline: text → CircuitState or null
 */
export function parseAIResponse(text: string): CircuitState | null {
  const raw = extractCircuitBlock(text);
  if (!raw) return null;
  const ai = parseCircuitJSON(raw);
  if (!ai) return null;
  return buildCircuitState(ai);
}
