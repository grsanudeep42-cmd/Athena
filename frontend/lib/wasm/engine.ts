'use client';

/**
 * WASM Engine Loader — direct instantiation approach
 *
 * The wasm-bindgen `--target web` glue uses `import.meta.url` to resolve
 * the .wasm binary, which breaks when the glue is loaded via a blob URL or
 * dynamic import from a non-module context.
 *
 * We bypass this entirely by:
 *  1. Fetching the .wasm binary ourselves from /wasm-pkg/
 *  2. Re-implementing the minimal wasm-bindgen runtime inline
 *  3. Instantiating directly with WebAssembly.instantiate()
 *
 * This guarantees the WASM engine is live regardless of bundler/Next.js quirks.
 */

import type { SimResult, SimError } from '../../components/canvas/types';

// ─── Internal state ──────────────────────────────────────────────────────────

let wasm: WasmExports | null = null;
let initPromise: Promise<void> | null = null;

interface WasmExports {
  memory: WebAssembly.Memory;
  simulate: (ptr: number, len: number) => [number, number];
  __wbindgen_externrefs: WebAssembly.Table;
  __wbindgen_malloc: (size: number, align: number) => number;
  __wbindgen_realloc: (ptr: number, oldSize: number, newSize: number, align: number) => number;
  __wbindgen_free: (ptr: number, size: number, align: number) => void;
  __wbindgen_start: () => void;
}

// ─── Text codec helpers ───────────────────────────────────────────────────────

const encoder = new TextEncoder();
const decoder = new TextDecoder('utf-8', { ignoreBOM: true, fatal: true });

function getMemory(): Uint8Array {
  return new Uint8Array(wasm!.memory.buffer);
}

function passStringToWasm(str: string): [number, number] {
  const w = wasm!;
  const encoded = encoder.encode(str);
  const ptr = w.__wbindgen_malloc(encoded.length, 1) >>> 0;
  getMemory().set(encoded, ptr);
  return [ptr, encoded.length];
}

function getStringFromWasm(ptr: number, len: number): string {
  return decoder.decode(getMemory().subarray(ptr >>> 0, (ptr >>> 0) + len));
}

// ─── Init ─────────────────────────────────────────────────────────────────────

/**
 * Build the imports object that wasm-bindgen expects.
 * The only import the engine uses is `__wbindgen_init_externref_table`.
 */
function buildImports(): WebAssembly.Imports {
  return {
    './athena_engine_bg.js': {
      __wbindgen_init_externref_table() {
        const table = wasm!.__wbindgen_externrefs;
        const offset = table.grow(4);
        table.set(0, undefined);
        table.set(offset + 0, undefined);
        table.set(offset + 1, null);
        table.set(offset + 2, true);
        table.set(offset + 3, false);
      },
    },
  };
}

export async function initEngine(): Promise<void> {
  if (wasm) return;
  if (initPromise) return initPromise;

  initPromise = (async () => {
    try {
      console.log('[Athena] Fetching WASM binary…');
      const wasmUrl = '/wasm-pkg/athena_engine_bg.wasm';
      const response = await fetch(wasmUrl);
      if (!response.ok) throw new Error(`HTTP ${response.status} fetching ${wasmUrl}`);

      // We need a placeholder `wasm` to build imports (externref table init
      // references wasm!.__wbindgen_externrefs), so we instantiate in two steps.
      const bytes = await response.arrayBuffer();

      // First-pass: compile the module so we can inspect its import needs
      const imports = buildImports();

      const { instance } = await WebAssembly.instantiate(bytes, imports);
      wasm = instance.exports as unknown as WasmExports;

      // Run wasm-bindgen startup (sets up externref table etc.)
      wasm.__wbindgen_start();

      console.log('[Athena] WASM engine ready ✓');
    } catch (err) {
      console.error('[Athena] WASM init failed:', err);
      // Install a no-op fallback so callers don't crash
      wasm = null;
    }
  })();

  return initPromise;
}

// ─── Simulate ─────────────────────────────────────────────────────────────────

export function simulateCircuit(circuitJson: string): SimResult | SimError {
  if (!wasm) return { error: 'WASM engine not initialised' };

  let ptr = 0;
  let retPtr0 = 0;
  let retPtr1 = 0;

  try {
    const [p, len] = passStringToWasm(circuitJson);
    ptr = p;
    const ret = wasm.simulate(ptr, len);
    retPtr0 = ret[0];
    retPtr1 = ret[1];
    const raw = getStringFromWasm(retPtr0, retPtr1);
    const result = JSON.parse(raw) as SimResult | SimError;

    // Expose for debugging: window.__athenaSimResult
    if (typeof window !== 'undefined') {
      (window as any).__athenaSimResult = result;
    }

    return result;
  } catch (e) {
    console.error('[Athena] simulate() threw:', e);
    return { error: String(e) };
  } finally {
    if (retPtr0 && retPtr1) {
      try { wasm.__wbindgen_free(retPtr0, retPtr1, 1); } catch (_) {}
    }
  }
}

export function isEngineReady(): boolean {
  return wasm !== null;
}
