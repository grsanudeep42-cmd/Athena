'use client';

import React, { useState } from 'react';
import type { ComponentType } from '../canvas/types';

interface ComponentDef {
  type: ComponentType;
  label: string;
  defaultValue: number;
  unit: string;
  icon: React.ReactNode;
  description: string;
}

const COMPONENTS: ComponentDef[] = [
  {
    type: 'resistor',
    label: 'Resistor',
    defaultValue: 1000,
    unit: 'Ω',
    icon: (
      <svg width="52" height="24" viewBox="0 0 52 24" fill="none">
        <polyline
          points="2,12 10,12 13,4 18,20 23,4 28,20 33,4 38,20 41,12 50,12"
          stroke="#e0e0e0" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round"
          fill="none"
        />
      </svg>
    ),
    description: 'Ideal resistor',
  },
  {
    type: 'vsource',
    label: 'V Source',
    defaultValue: 5,
    unit: 'V',
    icon: (
      <svg width="52" height="40" viewBox="0 0 52 40" fill="none">
        <line x1="2" y1="20" x2="16" y2="20" stroke="#e0e0e0" strokeWidth="2" strokeLinecap="round"/>
        <circle cx="26" cy="20" r="10" stroke="#e0e0e0" strokeWidth="2"/>
        <line x1="36" y1="20" x2="50" y2="20" stroke="#e0e0e0" strokeWidth="2" strokeLinecap="round"/>
        <line x1="18" y1="20" x2="22" y2="20" stroke="#e0e0e0" strokeWidth="1.5" strokeLinecap="round"/>
        <line x1="20" y1="18" x2="20" y2="22" stroke="#e0e0e0" strokeWidth="1.5" strokeLinecap="round"/>
        <line x1="30" y1="20" x2="34" y2="20" stroke="#e0e0e0" strokeWidth="1.5" strokeLinecap="round"/>
      </svg>
    ),
    description: 'Ideal voltage source',
  },
];

interface Props {
  onPlace: (type: ComponentType, value: number) => void;
}

export default function ComponentSidebar({ onPlace }: Props) {
  const [values, setValues] = useState<Record<string, number>>(
    Object.fromEntries(COMPONENTS.map(c => [c.type, c.defaultValue])),
  );

  return (
    <aside style={{
      width: 200,
      height: '100%',
      background: '#111',
      borderRight: '1px solid #1e1e1e',
      display: 'flex',
      flexDirection: 'column',
      fontFamily: '"JetBrains Mono", monospace',
      userSelect: 'none',
      flexShrink: 0,
    }}>
      {/* Header */}
      <div style={{
        padding: '18px 16px 12px',
        borderBottom: '1px solid #1e1e1e',
      }}>
        <div style={{ fontSize: 10, color: '#444', letterSpacing: '0.12em', marginBottom: 4 }}>
          COMPONENTS
        </div>
        <div style={{ fontSize: 18, fontWeight: 700, color: '#e0e0e0', letterSpacing: '-0.02em' }}>
          Athena
        </div>
        <div style={{ fontSize: 10, color: '#00ff88', marginTop: 2 }}>
          circuit simulator
        </div>
      </div>

      {/* Component list */}
      <div style={{ padding: '12px 10px', flex: 1, overflowY: 'auto' }}>
        {COMPONENTS.map(comp => (
          <div
            key={comp.type}
            style={{
              background: '#161616',
              border: '1px solid #222',
              borderRadius: 8,
              padding: '12px',
              marginBottom: 10,
              cursor: 'pointer',
              transition: 'border-color 0.15s, background 0.15s',
            }}
            onMouseEnter={e => {
              (e.currentTarget as HTMLElement).style.borderColor = '#333';
              (e.currentTarget as HTMLElement).style.background = '#1a1a1a';
            }}
            onMouseLeave={e => {
              (e.currentTarget as HTMLElement).style.borderColor = '#222';
              (e.currentTarget as HTMLElement).style.background = '#161616';
            }}
          >
            {/* Symbol preview */}
            <div style={{
              display: 'flex', justifyContent: 'center',
              marginBottom: 8, minHeight: 40, alignItems: 'center',
            }}>
              {comp.icon}
            </div>

            {/* Label */}
            <div style={{ fontSize: 11, color: '#aaa', marginBottom: 8, textAlign: 'center' }}>
              {comp.label}
            </div>

            {/* Value input */}
            <div style={{ display: 'flex', alignItems: 'center', gap: 4, marginBottom: 10 }}>
              <input
                type="number"
                value={values[comp.type]}
                onClick={e => e.stopPropagation()}
                onChange={e => {
                  const v = parseFloat(e.target.value);
                  if (!isNaN(v) && v > 0) {
                    setValues(prev => ({ ...prev, [comp.type]: v }));
                  }
                }}
                style={{
                  flex: 1, background: '#0d0d0d', border: '1px solid #2a2a2a',
                  borderRadius: 4, padding: '4px 6px',
                  color: '#e0e0e0', fontSize: 11,
                  fontFamily: 'inherit', outline: 'none', width: 0,
                  MozAppearance: 'textfield',
                } as React.CSSProperties}
              />
              <span style={{ fontSize: 10, color: '#555', whiteSpace: 'nowrap' }}>
                {comp.unit}
              </span>
            </div>

            {/* Place button */}
            <button
              onClick={() => onPlace(comp.type, values[comp.type])}
              style={{
                width: '100%', padding: '6px 0',
                background: 'transparent',
                border: '1px solid #2a2a2a', borderRadius: 4,
                color: '#888', fontSize: 10,
                fontFamily: 'inherit', cursor: 'pointer',
                transition: 'all 0.15s',
              }}
              onMouseEnter={e => {
                (e.currentTarget as HTMLElement).style.borderColor = '#00ff88';
                (e.currentTarget as HTMLElement).style.color = '#00ff88';
              }}
              onMouseLeave={e => {
                (e.currentTarget as HTMLElement).style.borderColor = '#2a2a2a';
                (e.currentTarget as HTMLElement).style.color = '#888';
              }}
            >
              + Place
            </button>
          </div>
        ))}
      </div>

      {/* Footer tips */}
      <div style={{
        padding: '12px 14px',
        borderTop: '1px solid #1a1a1a',
        fontSize: 9, color: '#333', lineHeight: 1.8,
      }}>
        <div>Click terminal → wire</div>
        <div>R → rotate selected</div>
        <div>Del → delete selected</div>
        <div>Alt+drag → pan</div>
        <div>Scroll → zoom</div>
      </div>
    </aside>
  );
}
