'use client';

import dynamic from 'next/dynamic';
import { useState, useRef, useCallback } from 'react';
import ComponentSidebar from '../components/sidebar/ComponentSidebar';
import AthenaAI from '../components/ai/AthenaAI';
import type { ComponentType } from '../components/canvas/types';
import type { CircuitState } from '../components/canvas/types';
import type { SimResult } from '../components/canvas/types';

// Canvas must be client-only (uses WebGL + Canvas2D)
const AthenaCanvas = dynamic(
  () => import('../components/canvas/AthenaCanvas'),
  {
    ssr: false,
    loading: () => (
      <div style={{
        flex: 1, display: 'flex', alignItems: 'center',
        justifyContent: 'center', background: '#0a0a0a',
        color: '#333', fontFamily: 'monospace',
      }}>
        Initialising engine…
      </div>
    ),
  },
);

export default function HomePage() {
  const [pending, setPending] = useState<{ type: ComponentType; value: number } | null>(null);

  // Live circuit state + sim result — shared with AI panel
  const [circuitState, setCircuitState] = useState<CircuitState>({ components: [], wires: [], nextId: 1 });
  const [simResult, setSimResult] = useState<SimResult | null>(null);

  // The AI panel calls this ref to push a new CircuitState into the canvas
  const loadCircuitHandlerRef = useRef<((state: CircuitState) => void) | null>(null);

  // Canvas registers its "load" function here
  const handleRegisterLoad = useCallback((handler: (state: CircuitState) => void) => {
    loadCircuitHandlerRef.current = handler;
  }, []);

  // AI panel triggers a circuit load
  const handleLoadCircuit = useCallback((state: CircuitState) => {
    loadCircuitHandlerRef.current?.(state);
  }, []);

  // Resizing logic for AI Sidebar
  const [sidebarWidth, setSidebarWidth] = useState(320);
  const isResizing = useRef(false);

  const startResizing = useCallback((mouseDownEvent: React.MouseEvent) => {
    isResizing.current = true;
    mouseDownEvent.preventDefault();

    const handleMouseMove = (mouseMoveEvent: MouseEvent) => {
      if (!isResizing.current) return;
      const newWidth = window.innerWidth - mouseMoveEvent.clientX;
      // Constrain sidebar width between 260px and 600px
      if (newWidth >= 260 && newWidth <= 600) {
        setSidebarWidth(newWidth);
      }
    };

    const handleMouseUp = () => {
      isResizing.current = false;
      document.body.style.cursor = '';
      window.removeEventListener('mousemove', handleMouseMove);
      window.removeEventListener('mouseup', handleMouseUp);
    };

    document.body.style.cursor = 'col-resize';
    window.addEventListener('mousemove', handleMouseMove);
    window.addEventListener('mouseup', handleMouseUp);
  }, []);

  return (
    <>
      {/* Keyframe animations injected globally */}
      <style>{`
        @keyframes pulse {
          0%, 100% { opacity: 0.3; transform: scale(1); }
          50%       { opacity: 1;   transform: scale(1.4); }
        }
        @keyframes dotBounce {
          0%, 80%, 100% { transform: translateY(0); opacity: 0.4; }
          40%           { transform: translateY(-5px); opacity: 1; }
        }
        @keyframes msgIn {
          from { opacity: 0; transform: translateY(6px); }
          to   { opacity: 1; transform: translateY(0); }
        }
        * { box-sizing: border-box; }
        ::-webkit-scrollbar { width: 4px; height: 4px; }
        ::-webkit-scrollbar-track { background: transparent; }
        ::-webkit-scrollbar-thumb { background: #1e1e1e; border-radius: 2px; }
      `}</style>

      <div style={{
        width: '100vw', height: '100vh',
        display: 'flex', background: '#0a0a0a', overflow: 'hidden',
      }}>
        {/* Left sidebar — component palette */}
        <ComponentSidebar onPlace={(type, value) => setPending({ type, value })} />

        {/* Canvas area */}
        <div style={{ flex: 1, position: 'relative', minWidth: 0 }}>
          <AthenaCanvas
            pendingDrop={pending}
            onDropConsumed={() => setPending(null)}
            onCircuitChange={setCircuitState}
            onSimResult={setSimResult}
            onLoadCircuit={handleRegisterLoad}
          />
        </div>

        {/* Resizing Handle */}
        <div
          onMouseDown={startResizing}
          style={{
            width: '6px',
            cursor: 'col-resize',
            background: 'transparent',
            zIndex: 10,
            marginLeft: '-3px',
            marginRight: '-3px',
            display: 'flex',
            alignItems: 'center',
            justifyContent: 'center',
          }}
          onMouseEnter={e => {
            const innerLine = e.currentTarget.firstChild as HTMLElement;
            if (innerLine) innerLine.style.background = '#00ff88';
          }}
          onMouseLeave={e => {
            const innerLine = e.currentTarget.firstChild as HTMLElement;
            if (innerLine) innerLine.style.background = '#1a1a1a';
          }}
        >
          <div style={{
            width: '1px',
            height: '100%',
            background: '#1a1a1a',
            transition: 'background 0.2s',
          }} />
        </div>

        {/* Right panel — AI chat */}
        <AthenaAI
          circuitState={circuitState}
          simResult={simResult}
          onLoadCircuit={handleLoadCircuit}
          apiKey=""   // user enters key in the panel
          width={sidebarWidth}
        />
      </div>
    </>
  );
}
