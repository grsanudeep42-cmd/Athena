'use client';

import React, {
  useCallback, useEffect, useLayoutEffect, useRef, useState,
} from 'react';
import { AthenaRenderer, GRID, COMP_HALF } from './renderer';
import type {
  CircuitState, ViewTransform, CircuitComponent, Wire,
  InteractionMode, TerminalHit, SimResult, ComponentType,
} from './types';
import { initEngine, simulateCircuit } from '../../lib/wasm/engine';

// ─── Node mapping ──────────────────────────────────────────────────────────────
// Build a mapping from terminal keys → MNA node index
// Connected terminals share a node number. Ground = node 0.

interface BuildResult {
  nodeMap: Map<string, number>;  // "compId-term" → node index
  totalNodes: number;
}

function buildNodeMap(components: CircuitComponent[], wires: Wire[]): BuildResult {
  // Union-Find
  const parent = new Map<string, string>();
  const find = (k: string): string => {
    if (!parent.has(k)) parent.set(k, k);
    if (parent.get(k) === k) return k;
    const root = find(parent.get(k)!);
    parent.set(k, root);
    return root;
  };
  const union = (a: string, b: string) => {
    const ra = find(a), rb = find(b);
    if (ra !== rb) parent.set(ra, rb);
  };

  for (const w of wires) {
    const a = `${w.from.componentId}-${w.from.terminal}`;
    const b = `${w.to.componentId}-${w.to.terminal}`;
    union(a, b);
  }

  // Assign node indices; ground = first node touched (lowest y terminal)
  const roots = new Set<string>();
  for (const c of components) {
    for (const t of [0, 1] as const) roots.add(find(`${c.id}-${t}`));
  }

  const rootArr = Array.from(roots);
  // Heuristic: ground is the node with the highest Y (bottom)
  let groundRoot = rootArr[0];
  let maxY = -Infinity;
  for (const c of components) {
    for (const t of [0, 1] as const) {
      const key = `${c.id}-${t}`;
      if (c.y > maxY) { maxY = c.y; groundRoot = find(key); }
    }
  }

  const nodeIdx = new Map<string, number>();
  let idx = 1;
  for (const r of rootArr) {
    nodeIdx.set(r, r === groundRoot ? 0 : idx++);
  }

  const nodeMap = new Map<string, number>();
  for (const c of components) {
    for (const t of [0, 1] as const) {
      const key = `${c.id}-${t}`;
      nodeMap.set(key, nodeIdx.get(find(key))!);
    }
  }

  return { nodeMap, totalNodes: idx - 1 };
}

// Build the engine JSON from circuit state + node map
function buildEngineJson(
  components: CircuitComponent[],
  wires: Wire[],
  nodeMap: Map<string, number>,
  totalNodes: number,
): string {
  const comps: object[] = [];
  for (const c of components) {
    const n1 = nodeMap.get(`${c.id}-0`) ?? 0;
    const n2 = nodeMap.get(`${c.id}-1`) ?? 0;
    if (c.type === 'resistor') {
      comps.push({ type: 'resistor', value: c.value, n1, n2 });
    } else if (c.type === 'vsource') {
      const pos = n1 > n2 ? n1 : n2;
      const neg = n1 > n2 ? n2 : n1;
      comps.push({ type: 'vsource', value: c.value, pos, neg });
    } else if (c.type === 'isource') {
      comps.push({ type: 'isource', value: c.value, pos: n2, neg: n1 });
    }
  }
  return JSON.stringify({ nodes: totalNodes, components: comps });
}

// ─── Default state ─────────────────────────────────────────────────────────────
const DEFAULT_STATE: CircuitState = { components: [], wires: [], nextId: 1 };
const DEFAULT_TRANSFORM: ViewTransform = { panX: 0, panY: 0, zoom: 1 };

// ─── Component ─────────────────────────────────────────────────────────────────
interface Props {
  pendingDrop: { type: ComponentType; value: number } | null;
  onDropConsumed: () => void;
  /** Called whenever circuit state changes (for AI panel context) */
  onCircuitChange?: (state: CircuitState) => void;
  /** Called whenever a simulation result is produced */
  onSimResult?: (result: SimResult | null) => void;
  /** Load a full circuit state from AI panel */
  onLoadCircuit?: (handler: (state: CircuitState) => void) => void;
}

export default function AthenaCanvas({
  pendingDrop, onDropConsumed,
  onCircuitChange, onSimResult, onLoadCircuit,
}: Props) {
  const glRef = useRef<HTMLCanvasElement>(null);
  const overlayRef = useRef<HTMLCanvasElement>(null);
  const rendererRef = useRef<AthenaRenderer | null>(null);
  const rafRef = useRef<number>(0);

  const [circuit, setCircuit] = useState<CircuitState>(DEFAULT_STATE);
  const [transform, setTransform] = useState<ViewTransform>(DEFAULT_TRANSFORM);
  const [mode, setMode] = useState<InteractionMode>({ kind: 'idle' });
  const [simResult, setSimResult] = useState<SimResult | null>(null);
  const [nodeMap, setNodeMap] = useState<Map<string, number>>(new Map());
  const [engineReady, setEngineReady] = useState(false);

  // Refs for use inside event handlers (avoid stale closures)
  const circuitRef = useRef(circuit);
  const transformRef = useRef(transform);
  const modeRef = useRef(mode);
  circuitRef.current = circuit;
  transformRef.current = transform;
  modeRef.current = mode;

  // ── Init engine ──────────────────────────────────────────────────────────────
  useEffect(() => {
    initEngine().then(() => {
      console.log('[Athena] Engine initialised — setEngineReady(true)');
      setEngineReady(true);
    }).catch(err => console.error('[Athena] initEngine() rejected:', err));
  }, []);

  // ── Init renderer ─────────────────────────────────────────────────────────────
  useLayoutEffect(() => {
    if (!glRef.current || !overlayRef.current) return;
    try {
      rendererRef.current = new AthenaRenderer(glRef.current, overlayRef.current);
    } catch (e) {
      console.error('[Athena] Renderer init failed:', e);
    }
  }, []);

  // ── Resize observer ──────────────────────────────────────────────────────────
  useLayoutEffect(() => {
    const el = glRef.current?.parentElement;
    if (!el) return;
    const ro = new ResizeObserver(entries => {
      for (const e of entries) {
        const { width, height } = e.contentRect;
        rendererRef.current?.resize(width, height);
      }
    });
    ro.observe(el);
    return () => ro.disconnect();
  }, []);

  // ── Notify parent of circuit changes ─────────────────────────────────────────
  useEffect(() => {
    onCircuitChange?.(circuit);
  }, [circuit, onCircuitChange]);

  // ── Simulate whenever circuit changes ────────────────────────────────────────
  // NOTE: onSimResult is intentionally excluded from deps — it's called as a
  // side-effect callback, not a dependency. Including it causes infinite re-runs
  // when the parent passes an inline function.
  const onSimResultRef = useRef(onSimResult);
  onSimResultRef.current = onSimResult;

  useEffect(() => {
    if (!engineReady || circuit.components.length === 0) {
      setSimResult(null);
      setNodeMap(new Map());
      onSimResultRef.current?.(null);
      return;
    }

    const { nodeMap: nm, totalNodes } = buildNodeMap(circuit.components, circuit.wires);
    setNodeMap(nm);

    const json = buildEngineJson(circuit.components, circuit.wires, nm, totalNodes);
    console.log('[Athena] Running simulation — input:', json);

    const result = simulateCircuit(json);
    console.log('[Athena] Simulation result:', result);

    if ('error' in result) {
      console.warn('[Athena] Simulation error:', (result as { error: string }).error);
      setSimResult(null);
      onSimResultRef.current?.(null);
    } else {
      const sr = result as SimResult;
      // Also expose on window for quick DevTools inspection
      if (typeof window !== 'undefined') {
        (window as any).__athenaSimResult = sr;
      }
      setSimResult(sr);
      onSimResultRef.current?.(sr);
    }
  // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [circuit, engineReady]);

  // ── Render loop ──────────────────────────────────────────────────────────────
  useEffect(() => {
    const loop = () => {
      const r = rendererRef.current;
      if (r) r.render(circuit.components, circuit.wires, transform, simResult, nodeMap);
      rafRef.current = requestAnimationFrame(loop);
    };
    rafRef.current = requestAnimationFrame(loop);
    return () => cancelAnimationFrame(rafRef.current);
  }, [circuit, transform, simResult, nodeMap]);

  // ── Handle AI circuit load ────────────────────────────────────────────────────
  useEffect(() => {
    if (!onLoadCircuit) return;
    onLoadCircuit((state: CircuitState) => {
      setCircuit(state);
      setSimResult(null);
    });
  }, [onLoadCircuit]);

  // ── Handle sidebar drop ──────────────────────────────────────────────────────
  useEffect(() => {
    if (!pendingDrop) return;
    const t = transformRef.current;
    const w = glRef.current?.parentElement?.offsetWidth ?? 800;
    const h = glRef.current?.parentElement?.offsetHeight ?? 600;
    const worldCenter = rendererRef.current?.screenToWorld({ x: w / 2, y: h / 2 }, t) ??
      { x: 0, y: 0 };
    const snapped = rendererRef.current?.snapToGrid(worldCenter) ?? worldCenter;
    const id = String(circuit.nextId);
    setCircuit(prev => ({
      ...prev,
      nextId: prev.nextId + 1,
      components: [
        ...prev.components.map(c => ({ ...c, selected: false })),
        {
          id,
          type: pendingDrop.type,
          x: snapped.x,
          y: snapped.y,
          rotation: 0,
          value: pendingDrop.value,
          selected: true,
        },
      ],
    }));
    onDropConsumed();
  }, [pendingDrop]);

  // ── Pointer helpers ──────────────────────────────────────────────────────────
  const getCanvas = () => glRef.current!;

  const screenPt = (e: React.MouseEvent | MouseEvent): { sx: number; sy: number } => {
    const rect = getCanvas().getBoundingClientRect();
    return { sx: e.clientX - rect.left, sy: e.clientY - rect.top };
  };

  // ── Mouse down ───────────────────────────────────────────────────────────────
  const onMouseDown = useCallback((e: React.MouseEvent) => {
    const r = rendererRef.current; if (!r) return;
    const { sx, sy } = screenPt(e);
    const t = transformRef.current;
    const circ = circuitRef.current;
    const cur = modeRef.current;

    // Middle mouse or Space+drag → pan
    if (e.button === 1 || (e.button === 0 && e.altKey)) {
      setMode({ kind: 'panning', lastX: sx, lastY: sy });
      return;
    }

    if (e.button === 0) {
      // Wiring mode: check terminal hit
      if (cur.kind === 'wiring') {
        // Try to complete wire
        const hit = r.hitTerminal(sx, sy, circ.components, t);
        if (hit && !(hit.componentId === cur.fromComponentId && hit.terminal === cur.fromTerminal)) {
          const id = String(circ.nextId);
          setCircuit(prev => ({
            ...prev,
            nextId: prev.nextId + 1,
            wires: [...prev.wires, {
              id,
              from: { componentId: cur.fromComponentId, terminal: cur.fromTerminal },
              to: { componentId: hit.componentId, terminal: hit.terminal },
            }],
          }));
        }
        r.wiringFrom = null;
        setMode({ kind: 'idle' });
        return;
      }

      // Check terminal hit → start wiring
      const termHit = r.hitTerminal(sx, sy, circ.components, t);
      if (termHit) {
        const worldMouse = r.screenToWorld({ x: sx, y: sy }, t);
        r.wiringFrom = { componentId: termHit.componentId, terminal: termHit.terminal, mouseWorld: worldMouse };
        setMode({ kind: 'wiring', fromComponentId: termHit.componentId, fromTerminal: termHit.terminal, mouseWorld: worldMouse });
        return;
      }

      // Check component hit → select + drag
      const compHit = r.hitComponent(sx, sy, circ.components, t);
      if (compHit) {
        setCircuit(prev => ({
          ...prev,
          components: prev.components.map(c => ({ ...c, selected: c.id === compHit.id })),
        }));
        const ww = r.screenToWorld({ x: sx, y: sy }, t);
        setMode({ kind: 'dragging', componentId: compHit.id, startX: ww.x, startY: ww.y });
        return;
      }

      // Click empty → deselect
      setCircuit(prev => ({
        ...prev,
        components: prev.components.map(c => ({ ...c, selected: false })),
      }));
    }
  }, []);

  // ── Mouse move ───────────────────────────────────────────────────────────────
  const onMouseMove = useCallback((e: React.MouseEvent) => {
    const r = rendererRef.current; if (!r) return;
    const { sx, sy } = screenPt(e);
    const t = transformRef.current;
    const cur = modeRef.current;

    // Update hovered terminal
    r.hoveredTerminal = r.hitTerminal(sx, sy, circuitRef.current.components, t);

    if (cur.kind === 'panning') {
      const dx = sx - cur.lastX, dy = sy - cur.lastY;
      setTransform(prev => ({ ...prev, panX: prev.panX + dx, panY: prev.panY + dy }));
      setMode({ kind: 'panning', lastX: sx, lastY: sy });
      return;
    }

    if (cur.kind === 'dragging') {
      const ww = r.screenToWorld({ x: sx, y: sy }, t);
      const snapped = r.snapToGrid(ww);
      setCircuit(prev => ({
        ...prev,
        components: prev.components.map(c =>
          c.id === cur.componentId ? { ...c, x: snapped.x, y: snapped.y } : c,
        ),
      }));
      return;
    }

    if (cur.kind === 'wiring') {
      const ww = r.snapToGrid(r.screenToWorld({ x: sx, y: sy }, t));
      r.wiringFrom = { componentId: cur.fromComponentId, terminal: cur.fromTerminal, mouseWorld: ww };
      setMode({ ...cur, mouseWorld: ww });
      return;
    }
  }, []);

  // ── Mouse up ─────────────────────────────────────────────────────────────────
  const onMouseUp = useCallback((e: React.MouseEvent) => {
    const cur = modeRef.current;
    if (cur.kind === 'panning' || cur.kind === 'dragging') {
      setMode({ kind: 'idle' });
    }
  }, []);

  // ── Scroll zoom ──────────────────────────────────────────────────────────────
  const onWheel = useCallback((e: React.WheelEvent) => {
    e.preventDefault();
    const { sx, sy } = screenPt(e);
    const factor = e.deltaY < 0 ? 1.1 : 1 / 1.1;
    setTransform(prev => {
      const newZoom = Math.max(0.1, Math.min(10, prev.zoom * factor));
      const wx = (sx - prev.panX) / prev.zoom;
      const wy = (sy - prev.panY) / prev.zoom;
      return {
        zoom: newZoom,
        panX: sx - wx * newZoom,
        panY: sy - wy * newZoom,
      };
    });
  }, []);

  // ── Keyboard (Delete/Backspace) ───────────────────────────────────────────────
  useEffect(() => {
    const handler = (e: KeyboardEvent) => {
      if (e.key === 'Delete' || e.key === 'Backspace') {
        setCircuit(prev => {
          const selIds = new Set(prev.components.filter(c => c.selected).map(c => c.id));
          if (selIds.size === 0) return prev;
          return {
            ...prev,
            components: prev.components.filter(c => !selIds.has(c.id)),
            wires: prev.wires.filter(
              w => !selIds.has(w.from.componentId) && !selIds.has(w.to.componentId),
            ),
          };
        });
      }
      if (e.key === 'Escape') {
        const r = rendererRef.current;
        if (r) r.wiringFrom = null;
        setMode({ kind: 'idle' });
      }
      // 'R' to rotate selected
      if (e.key === 'r' || e.key === 'R') {
        setCircuit(prev => ({
          ...prev,
          components: prev.components.map(c =>
            c.selected ? { ...c, rotation: (c.rotation + 90) % 360 } : c,
          ),
        }));
      }
    };
    window.addEventListener('keydown', handler);
    return () => window.removeEventListener('keydown', handler);
  }, []);

  const cursor =
    mode.kind === 'panning' ? 'grabbing' :
    mode.kind === 'wiring' ? 'crosshair' :
    mode.kind === 'dragging' ? 'move' : 'default';

  return (
    <div style={{ position: 'relative', width: '100%', height: '100%' }}>
      {/* WebGL canvas — grid background */}
      <canvas
        ref={glRef}
        style={{ position: 'absolute', inset: 0, width: '100%', height: '100%' }}
      />
      {/* Canvas2D overlay — components, wires, labels */}
      <canvas
        ref={overlayRef}
        style={{
          position: 'absolute', inset: 0,
          width: '100%', height: '100%',
          cursor,
        }}
        onMouseDown={onMouseDown}
        onMouseMove={onMouseMove}
        onMouseUp={onMouseUp}
        onWheel={onWheel}
        onContextMenu={e => e.preventDefault()}
      />

      {/* HUD: sim result */}
      {simResult && (
        <div style={{
          position: 'absolute', bottom: 16, right: 16,
          background: 'rgba(10,10,10,0.85)',
          border: '1px solid #222',
          borderRadius: 8,
          padding: '10px 16px',
          fontFamily: '"JetBrains Mono", monospace',
          fontSize: 12,
          color: '#888',
          backdropFilter: 'blur(8px)',
          userSelect: 'none',
        }}>
          <div style={{ color: '#ffaa00', marginBottom: 6, fontWeight: 600 }}>Simulation ✓</div>
          {simResult.voltages.map((v, i) => (
            <div key={i} style={{ color: '#ffaa00' }}>V[{i}] = {v.toFixed(4)} V</div>
          ))}
          {simResult.currents.map((c, i) => (
            <div key={i} style={{ color: '#ff6666' }}>I[{i}] = {(c * 1000).toFixed(3)} mA</div>
          ))}
        </div>
      )}

      {/* Mode badge */}
      {mode.kind === 'wiring' && (
        <div style={{
          position: 'absolute', top: 16, left: '50%', transform: 'translateX(-50%)',
          background: 'rgba(0,255,136,0.12)',
          border: '1px solid #00ff88',
          borderRadius: 6, padding: '6px 14px',
          color: '#00ff88', fontSize: 12,
          fontFamily: '"JetBrains Mono", monospace',
        }}>
          Click a terminal to complete wire — Esc to cancel
        </div>
      )}

      {/* Controls hint */}
      <div style={{
        position: 'absolute', bottom: 16, left: 16,
        color: '#333', fontSize: 11,
        fontFamily: '"JetBrains Mono", monospace',
        lineHeight: 1.7,
        userSelect: 'none',
      }}>
        <div>Scroll → zoom</div>
        <div>Alt+drag → pan</div>
        <div>R → rotate</div>
        <div>Del → delete</div>
      </div>
    </div>
  );
}
