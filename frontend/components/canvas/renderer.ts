/**
 * AthenaRenderer — hybrid WebGL (grid) + Canvas2D (components/wires/labels)
 *
 * Architecture:
 *  • glCanvas  — WebGL, renders the dot-grid background via GLSL shader
 *  • ctx2d     — Canvas 2D overlay, renders all circuit elements
 *
 * This is the correct professional approach: WebGL handles the infinite
 * grid shader efficiently; Canvas 2D handles crisp 2D vector graphics.
 */

import type {
  CircuitComponent, Wire, Vec2, ViewTransform, SimResult,
} from './types';

// ─── Constants ────────────────────────────────────────────────────────────────
const GRID = 20;           // world units per grid cell
const COMP_HALF = 40;      // half-length of a component along its axis
const TERM_R = 5;          // terminal circle radius (screen px)
const DOT_COLOUR = 'rgba(80,80,80,0.6)';

// ─── Colours ──────────────────────────────────────────────────────────────────
const C = {
  bg: '#0a0a0a',
  comp: '#e0e0e0',
  wire: '#00ff88',
  wireGlow: 'rgba(0,255,136,0.3)',
  selected: '#00aaff',
  selGlow: 'rgba(0,170,255,0.25)',
  terminal: '#555',
  termHover: '#00ff88',
  volt: '#ffaa00',
  curr: '#ff6666',
  placing: 'rgba(224,224,224,0.4)',
};

// ─── WebGL grid shader ────────────────────────────────────────────────────────
const VERT_SRC = `
attribute vec2 a_pos;
void main(){ gl_Position = vec4(a_pos, 0.0, 1.0); }
`;
const FRAG_SRC = `
precision highp float;
uniform vec2  u_res;
uniform vec2  u_pan;
uniform float u_zoom;
uniform float u_grid;
void main(){
  vec2 world = (gl_FragCoord.xy - u_pan) / u_zoom;
  vec2 nearest = floor(world / u_grid + 0.5) * u_grid;
  float d = length(world - nearest);
  float r = 0.9 / u_zoom;
  float a = 1.0 - smoothstep(r*0.5, r, d);
  gl_FragColor = mix(vec4(0.039,0.039,0.039,1.0), vec4(0.28,0.28,0.28,1.0), a);
}
`;

function compileShader(gl: WebGLRenderingContext, type: number, src: string) {
  const s = gl.createShader(type)!;
  gl.shaderSource(s, src);
  gl.compileShader(s);
  return s;
}

function buildProgram(gl: WebGLRenderingContext) {
  const prog = gl.createProgram()!;
  gl.attachShader(prog, compileShader(gl, gl.VERTEX_SHADER, VERT_SRC));
  gl.attachShader(prog, compileShader(gl, gl.FRAGMENT_SHADER, FRAG_SRC));
  gl.linkProgram(prog);
  return prog;
}

// ─── Renderer class ───────────────────────────────────────────────────────────
export class AthenaRenderer {
  private glCanvas: HTMLCanvasElement;
  private gl: WebGLRenderingContext;
  private glProg: WebGLProgram;
  private glBuf: WebGLBuffer;

  private overlayCanvas: HTMLCanvasElement;
  private ctx: CanvasRenderingContext2D;

  // Hovering terminal for wire-drawing affordance
  public hoveredTerminal: { componentId: string; terminal: 0 | 1 } | null = null;
  public wiringFrom: { componentId: string; terminal: 0 | 1; mouseWorld: Vec2 } | null = null;
  public ghostComponent: { type: string; x: number; y: number } | null = null;

  constructor(glCanvas: HTMLCanvasElement, overlayCanvas: HTMLCanvasElement) {
    this.glCanvas = glCanvas;
    this.overlayCanvas = overlayCanvas;

    const gl = glCanvas.getContext('webgl', { antialias: false });
    if (!gl) throw new Error('WebGL not supported');
    this.gl = gl;

    this.glProg = buildProgram(gl);
    this.glBuf = gl.createBuffer()!;
    gl.bindBuffer(gl.ARRAY_BUFFER, this.glBuf);
    // Full-screen quad (two triangles)
    gl.bufferData(
      gl.ARRAY_BUFFER,
      new Float32Array([-1,-1, 1,-1, -1,1, -1,1, 1,-1, 1,1]),
      gl.STATIC_DRAW,
    );

    const ctx = overlayCanvas.getContext('2d');
    if (!ctx) throw new Error('Canvas2D not supported');
    this.ctx = ctx;
  }

  // ── Coordinate helpers ──────────────────────────────────────────────────────
  worldToScreen(world: Vec2, t: ViewTransform): Vec2 {
    return {
      x: world.x * t.zoom + t.panX,
      y: world.y * t.zoom + t.panY,
    };
  }
  screenToWorld(screen: Vec2, t: ViewTransform): Vec2 {
    return {
      x: (screen.x - t.panX) / t.zoom,
      y: (screen.y - t.panY) / t.zoom,
    };
  }
  snapToGrid(world: Vec2): Vec2 {
    return {
      x: Math.round(world.x / GRID) * GRID,
      y: Math.round(world.y / GRID) * GRID,
    };
  }

  // ── Terminal world position ─────────────────────────────────────────────────
  terminalWorldPos(comp: CircuitComponent, terminal: 0 | 1): Vec2 {
    const sign = terminal === 0 ? -1 : 1;
    const rad = (comp.rotation * Math.PI) / 180;
    const cos = Math.cos(rad), sin = Math.sin(rad);
    const lx = sign * COMP_HALF, ly = 0;
    return {
      x: comp.x + lx * cos - ly * sin,
      y: comp.y + lx * sin + ly * cos,
    };
  }

  // Hit-test: is screen point near a terminal?
  hitTerminal(
    sx: number, sy: number,
    components: CircuitComponent[],
    t: ViewTransform,
  ): { componentId: string; terminal: 0 | 1; worldPos: Vec2 } | null {
    const RADIUS = 10 / t.zoom;
    for (const c of components) {
      for (const term of [0, 1] as const) {
        const wp = this.terminalWorldPos(c, term);
        const sp = this.worldToScreen(wp, t);
        const dx = sx - sp.x, dy = sy - sp.y;
        if (Math.sqrt(dx * dx + dy * dy) < RADIUS * t.zoom) {
          return { componentId: c.id, terminal: term, worldPos: wp };
        }
      }
    }
    return null;
  }

  // Hit-test: component body
  hitComponent(
    sx: number, sy: number,
    components: CircuitComponent[],
    t: ViewTransform,
  ): CircuitComponent | null {
    for (const c of [...components].reverse()) {
      const sp = this.worldToScreen({ x: c.x, y: c.y }, t);
      const dx = sx - sp.x, dy = sy - sp.y;
      if (Math.sqrt(dx * dx + dy * dy) < COMP_HALF * t.zoom) return c;
    }
    return null;
  }

  // ── Resize ──────────────────────────────────────────────────────────────────
  resize(w: number, h: number) {
    this.glCanvas.width = w; this.glCanvas.height = h;
    this.overlayCanvas.width = w; this.overlayCanvas.height = h;
    this.gl.viewport(0, 0, w, h);
  }

  // ── Main render ─────────────────────────────────────────────────────────────
  render(
    components: CircuitComponent[],
    wires: Wire[],
    transform: ViewTransform,
    simResult: SimResult | null,
    nodeMap: Map<string, number>,
  ) {
    this._renderGrid(transform);
    this._renderOverlay(components, wires, transform, simResult, nodeMap);
  }

  // ── WebGL grid ──────────────────────────────────────────────────────────────
  private _renderGrid(t: ViewTransform) {
    const gl = this.gl;
    const w = this.glCanvas.width, h = this.glCanvas.height;
    gl.clearColor(0.039, 0.039, 0.039, 1);
    gl.clear(gl.COLOR_BUFFER_BIT);
    gl.useProgram(this.glProg);
    gl.bindBuffer(gl.ARRAY_BUFFER, this.glBuf);
    const aPos = gl.getAttribLocation(this.glProg, 'a_pos');
    gl.enableVertexAttribArray(aPos);
    gl.vertexAttribPointer(aPos, 2, gl.FLOAT, false, 0, 0);
    gl.uniform2f(gl.getUniformLocation(this.glProg, 'u_res'), w, h);
    gl.uniform2f(gl.getUniformLocation(this.glProg, 'u_pan'), t.panX, h - t.panY);
    gl.uniform1f(gl.getUniformLocation(this.glProg, 'u_zoom'), t.zoom);
    gl.uniform1f(gl.getUniformLocation(this.glProg, 'u_grid'), GRID);
    gl.drawArrays(gl.TRIANGLES, 0, 6);
  }

  // ── Canvas2D overlay ────────────────────────────────────────────────────────
  private _renderOverlay(
    components: CircuitComponent[],
    wires: Wire[],
    t: ViewTransform,
    simResult: SimResult | null,
    nodeMap: Map<string, number>,
  ) {
    const ctx = this.ctx;
    const w = this.overlayCanvas.width, h = this.overlayCanvas.height;
    ctx.clearRect(0, 0, w, h);
    ctx.save();
    ctx.translate(t.panX, t.panY);
    ctx.scale(t.zoom, t.zoom);

    // Draw wires
    for (const wire of wires) {
      const fromComp = components.find(c => c.id === wire.from.componentId);
      const toComp = components.find(c => c.id === wire.to.componentId);
      if (!fromComp || !toComp) continue;
      const p1 = this.terminalWorldPos(fromComp, wire.from.terminal);
      const p2 = this.terminalWorldPos(toComp, wire.to.terminal);
      this._drawWire(ctx, p1, p2);
    }

    // Active wiring ghost
    if (this.wiringFrom) {
      const fromComp = components.find(c => c.id === this.wiringFrom!.componentId);
      if (fromComp) {
        const p1 = this.terminalWorldPos(fromComp, this.wiringFrom.terminal);
        this._drawWire(ctx, p1, this.wiringFrom.mouseWorld, true);
      }
    }

    // Draw components
    for (const comp of components) {
      this._drawComponent(ctx, comp, simResult, nodeMap, components, t.zoom);
    }

    // Ghost placement
    if (this.ghostComponent) {
      ctx.save();
      ctx.globalAlpha = 0.45;
      const fake: CircuitComponent = {
        id: '__ghost__',
        type: this.ghostComponent.type as any,
        x: this.ghostComponent.x,
        y: this.ghostComponent.y,
        rotation: 0,
        value: 0,
        selected: false,
      };
      this._drawComponent(ctx, fake, null, new Map(), components, t.zoom);
      ctx.restore();
    }

    ctx.restore();
  }

  // ── Wire ────────────────────────────────────────────────────────────────────
  private _drawWire(ctx: CanvasRenderingContext2D, p1: Vec2, p2: Vec2, ghost = false) {
    ctx.save();
    ctx.lineCap = 'round';
    if (!ghost) {
      // Glow pass
      ctx.strokeStyle = C.wireGlow;
      ctx.lineWidth = 6;
      ctx.beginPath();
      ctx.moveTo(p1.x, p1.y);
      ctx.lineTo(p2.x, p2.y);
      ctx.stroke();
    }
    ctx.strokeStyle = ghost ? 'rgba(0,255,136,0.5)' : C.wire;
    ctx.lineWidth = ghost ? 1.5 : 2;
    ctx.setLineDash(ghost ? [4, 4] : []);
    ctx.beginPath();
    ctx.moveTo(p1.x, p1.y);
    ctx.lineTo(p2.x, p2.y);
    ctx.stroke();
    ctx.restore();
  }

  // ── Component dispatch ──────────────────────────────────────────────────────
  private _drawComponent(
    ctx: CanvasRenderingContext2D,
    comp: CircuitComponent,
    simResult: SimResult | null,
    nodeMap: Map<string, number>,
    components: CircuitComponent[],
    zoom: number,
  ) {
    ctx.save();
    ctx.translate(comp.x, comp.y);
    ctx.rotate((comp.rotation * Math.PI) / 180);

    const colour = comp.selected ? C.selected : C.comp;

    if (comp.selected) {
      ctx.save();
      ctx.fillStyle = C.selGlow;
      ctx.beginPath();
      ctx.ellipse(0, 0, COMP_HALF + 12, 20, 0, 0, Math.PI * 2);
      ctx.fill();
      ctx.restore();
    }

    if (comp.type === 'resistor') {
      this._drawResistor(ctx, colour, comp.value);
    } else if (comp.type === 'vsource') {
      this._drawVSource(ctx, colour, comp.value);
    }

    // Terminal dots
    for (const term of [0, 1] as const) {
      const isHovered =
        this.hoveredTerminal?.componentId === comp.id &&
        this.hoveredTerminal.terminal === term;
      const tx = term === 0 ? -COMP_HALF : COMP_HALF;
      ctx.beginPath();
      ctx.arc(tx, 0, TERM_R / zoom, 0, Math.PI * 2);
      ctx.fillStyle = isHovered ? C.termHover : (comp.selected ? C.selected : C.terminal);
      ctx.fill();
    }

    ctx.restore();

    // Labels (not rotated)
    if (simResult) {
      this._drawLabels(ctx, comp, simResult, nodeMap, components);
    }
  }

  // ── Resistor zigzag ─────────────────────────────────────────────────────────
  private _drawResistor(ctx: CanvasRenderingContext2D, colour: string, value: number) {
    const pts = [
      [-40, 0], [-25, 0], [-20, -10], [-10, 10],
      [0, -10], [10, 10], [20, -10], [25, 0], [40, 0],
    ];
    ctx.beginPath();
    ctx.moveTo(pts[0][0], pts[0][1]);
    for (let i = 1; i < pts.length; i++) ctx.lineTo(pts[i][0], pts[i][1]);
    ctx.strokeStyle = colour;
    ctx.lineWidth = 2;
    ctx.lineJoin = 'round';
    ctx.lineCap = 'round';
    ctx.stroke();

    // Value label
    ctx.font = '9px "JetBrains Mono", monospace';
    ctx.fillStyle = colour;
    ctx.textAlign = 'center';
    ctx.fillText(this._fmtVal('Ω', value), 0, 22);
  }

  // ── Voltage source circle ────────────────────────────────────────────────────
  private _drawVSource(ctx: CanvasRenderingContext2D, colour: string, value: number) {
    const R = 20;
    // Lead lines
    ctx.beginPath();
    ctx.moveTo(-COMP_HALF, 0);
    ctx.lineTo(-R, 0);
    ctx.moveTo(R, 0);
    ctx.lineTo(COMP_HALF, 0);
    ctx.strokeStyle = colour;
    ctx.lineWidth = 2;
    ctx.stroke();

    // Circle body
    ctx.beginPath();
    ctx.arc(0, 0, R, 0, Math.PI * 2);
    ctx.strokeStyle = colour;
    ctx.lineWidth = 2;
    ctx.stroke();

    // + symbol (left = positive terminal side)
    ctx.strokeStyle = colour;
    ctx.lineWidth = 1.5;
    ctx.beginPath();
    ctx.moveTo(-10, 0); ctx.lineTo(-6, 0);
    ctx.moveTo(-8, -2); ctx.lineTo(-8, 2);
    ctx.stroke();
    // − symbol
    ctx.beginPath();
    ctx.moveTo(6, 0); ctx.lineTo(10, 0);
    ctx.stroke();

    // Value
    ctx.font = '9px "JetBrains Mono", monospace';
    ctx.fillStyle = colour;
    ctx.textAlign = 'center';
    ctx.fillText(this._fmtVal('V', value), 0, R + 13);
  }

  // ── Simulation labels ────────────────────────────────────────────────────────
  private _drawLabels(
    ctx: CanvasRenderingContext2D,
    comp: CircuitComponent,
    sim: SimResult,
    nodeMap: Map<string, number>,
    components: CircuitComponent[],
  ) {
    ctx.save();
    ctx.font = '10px "JetBrains Mono", monospace';

    // 1. Voltages
    ctx.textAlign = 'left';
    for (const term of [0, 1] as const) {
      const nodeKey = `${comp.id}-${term}`;
      const nodeIdx = nodeMap.get(nodeKey);
      if (nodeIdx !== undefined && sim.voltages[nodeIdx] !== undefined) {
        const wp = this.terminalWorldPos(comp, term);
        const v = sim.voltages[nodeIdx];
        ctx.fillStyle = C.volt;
        ctx.fillText(`${v.toFixed(2)}V`, wp.x + 7, wp.y - 4);
      }
    }

    // 2. Currents
    let currentStr = '';
    if (comp.type === 'resistor') {
      const n0 = nodeMap.get(`${comp.id}-0`);
      const n1 = nodeMap.get(`${comp.id}-1`);
      if (n0 !== undefined && n1 !== undefined) {
        const v0 = sim.voltages[n0] ?? 0;
        const v1 = sim.voltages[n1] ?? 0;
        const i = (v0 - v1) / comp.value;
        currentStr = this._fmtCurrent(i);
      }
    } else if (comp.type === 'vsource') {
      const vsourceIndex = components
        .filter(c => c.type === 'vsource')
        .findIndex(c => c.id === comp.id);
      if (vsourceIndex !== -1 && sim.currents && sim.currents[vsourceIndex] !== undefined) {
        const i = sim.currents[vsourceIndex];
        currentStr = this._fmtCurrent(i);
      }
    }

    if (currentStr) {
      ctx.fillStyle = C.curr;
      const isVertical = (comp.rotation % 180) !== 0;
      if (isVertical) {
        ctx.textAlign = 'left';
        ctx.fillText(currentStr, comp.x + 24, comp.y + 3);
      } else {
        ctx.textAlign = 'center';
        ctx.fillText(currentStr, comp.x, comp.y - 15);
      }
    }

    ctx.restore();
  }

  private _fmtVal(unit: string, v: number): string {
    if (v >= 1e6) {
      return `${(v / 1e6).toFixed(1).replace(/\.0$/, '')}M${unit}`;
    }
    if (v >= 1e3) {
      return `${(v / 1e3).toFixed(1).replace(/\.0$/, '')}k${unit}`;
    }
    return `${v}${unit}`;
  }

  private _fmtCurrent(iA: number): string {
    const absI = Math.abs(iA);
    const sign = iA < 0 ? '-' : '';
    if (absI < 1e-6) return '0.00 μA';
    if (absI < 1e-3) return `${sign}${(absI * 1e6).toFixed(2)} μA`;
    if (absI < 1) return `${sign}${(absI * 1e3).toFixed(2)} mA`;
    return `${sign}${absI.toFixed(3)} A`;
  }
}

export { GRID, COMP_HALF };
