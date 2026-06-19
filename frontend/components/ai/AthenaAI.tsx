'use client';

import React, {
  useState, useRef, useEffect, useCallback, useId,
} from 'react';
import AIMessage, { type Message } from './AIMessage';
import { parseAIResponse } from './circuitParser';
import {
  callAI, isKeyValid, PROVIDERS, ENV_KEYS,
  type Provider, type AIConfig, type ProviderMeta,
} from '../../lib/ai/providers';
import type { CircuitState } from '../canvas/types';

// ─── System prompt ────────────────────────────────────────────────────────────
const ATHENA_SYSTEM_PROMPT = `You are Athena, an AI circuit design assistant embedded in a circuit simulator.
You have access to the user's current circuit state as JSON.
You can suggest circuits, debug problems, explain concepts, and generate circuit JSON.

When generating a circuit, always respond with:
1. A brief explanation in plain text
2. A JSON block wrapped in \`\`\`circuit tags with this format:
{
  "nodes": N,
  "components": [
    {"type": "vsource", "value": 5.0, "pos": 1, "neg": 0},
    {"type": "resistor", "value": 1000.0, "n1": 1, "n2": 0}
  ]
}

Component types available: vsource, resistor
Always ground node is 0. Number other nodes from 1.
Keep explanations short and technical. You are talking to engineers.`;

// ─── Suggested prompts ────────────────────────────────────────────────────────
const SUGGESTED_PROMPTS = [
  'Build me a voltage divider',
  'Why is my current wrong?',
  'What resistor do I need for a 5V LED?',
  "Explain what's happening in my circuit",
];

// ─── Props ────────────────────────────────────────────────────────────────────
interface Props {
  circuitState: CircuitState;
  simResult: { voltages: number[]; currents: number[] } | null;
  onLoadCircuit: (state: CircuitState) => void;
  apiKey?: string;
  width?: number;
}

// ─── Component ────────────────────────────────────────────────────────────────
export default function AthenaAI({
  circuitState, simResult, onLoadCircuit, width = 320,
}: Props) {
  const [messages, setMessages] = useState<Message[]>([]);
  const [input, setInput] = useState('');
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);

  // Gate state
  const [aiConfig, setAiConfig] = useState<AIConfig | null>(null);
  const [selectedProvider, setSelectedProvider] = useState<Provider>('anthropic');
  // Pre-fill from env if available
  const [keyInput, setKeyInput] = useState(ENV_KEYS['anthropic']);

  // Auto-connect on mount if an env key is set for the default provider
  useEffect(() => {
    const envKey = ENV_KEYS[selectedProvider];
    if (envKey && isKeyValid(selectedProvider, envKey) && !aiConfig) {
      setAiConfig({ provider: selectedProvider, apiKey: envKey });
    }
  // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  // Update keyInput when selectedProvider changes
  useEffect(() => {
    setKeyInput(ENV_KEYS[selectedProvider]);
  }, [selectedProvider]);

  const scrollRef = useRef<HTMLDivElement>(null);
  const inputRef = useRef<HTMLTextAreaElement>(null);
  const uid = useId();

  // Auto-scroll on new messages
  useEffect(() => {
    const el = scrollRef.current;
    if (el) el.scrollTop = el.scrollHeight;
  }, [messages, loading]);

  // ── Send message ──────────────────────────────────────────────────────────
  const sendMessage = useCallback(async (userText: string) => {
    if (!userText.trim() || loading || !aiConfig) return;
    setError(null);

    const userMsg: Message = {
      id: `u-${Date.now()}`,
      role: 'user',
      content: userText.trim(),
      timestamp: Date.now(),
    };

    setMessages(prev => [...prev, userMsg]);
    setInput('');
    setLoading(true);

    // Keep last 10 turns for context
    const history = [...messages, userMsg].slice(-10).map(m => ({
      role: m.role as 'user' | 'assistant',
      content: m.content,
    }));

    const lastUser = history.pop()!;

    try {
      const reply = await callAI(
        aiConfig,
        [
          ...history,
          {
            role: 'user',
            content: `Current circuit: ${JSON.stringify(circuitState)}\n\nUser: ${lastUser.content}`,
          },
        ],
        ATHENA_SYSTEM_PROMPT,
      );

      if (!reply.trim()) {
        throw new Error('Model returned an empty response. Check your API key and try again.');
      }

      setMessages(prev => [
        ...prev,
        {
          id: `a-${Date.now()}`,
          role: 'assistant',
          content: reply,
          timestamp: Date.now(),
        },
      ]);
    } catch (err: unknown) {
      setError(err instanceof Error ? err.message : 'Unknown error');
    } finally {
      setLoading(false);
    }
  }, [messages, loading, aiConfig, circuitState]);

  // ── Debug circuit ─────────────────────────────────────────────────────────
  const debugCircuit = useCallback(() => {
    const hasComponents = circuitState.components.length > 0;
    const simInfo = simResult
      ? `Simulation results: voltages=${JSON.stringify(simResult.voltages)}, currents=${JSON.stringify(simResult.currents)}`
      : 'No simulation results (circuit may be incomplete or disconnected).';
    sendMessage(
      hasComponents
        ? `Debug my circuit. ${simInfo}. Tell me what's wrong or confirm it's correct.`
        : 'My canvas is empty. How should I start building a circuit?',
    );
  }, [circuitState, simResult, sendMessage]);

  // ── Load Circuit from AI response ─────────────────────────────────────────
  const handleLoadCircuit = useCallback((jsonBlock: string) => {
    try {
      const state = parseAIResponse(`\`\`\`circuit\n${jsonBlock}\n\`\`\``);
      if (state) onLoadCircuit(state);
    } catch {
      setError('Failed to parse circuit JSON.');
    }
  }, [onLoadCircuit]);

  // ── Keyboard submit ───────────────────────────────────────────────────────
  const handleKeyDown = (e: React.KeyboardEvent<HTMLTextAreaElement>) => {
    if (e.key === 'Enter' && !e.shiftKey) {
      e.preventDefault();
      sendMessage(input);
    }
  };

  const meta = PROVIDERS.find(p => p.id === selectedProvider)!;
  const keyValid = isKeyValid(selectedProvider, keyInput);

  // ── API key / provider gate ───────────────────────────────────────────────
  if (!aiConfig) {
    return (
      <aside style={{ ...panelStyle, width }}>
        <StaticHeader modelDisplay="" />
        <div style={{
          flex: 1, display: 'flex', flexDirection: 'column',
          padding: '20px 16px', gap: 14, overflowY: 'auto',
        }}>
          {/* Title */}
          <div style={{
            textAlign: 'center', paddingTop: 12,
            fontSize: 11, color: '#00ff88',
            fontFamily: '"JetBrains Mono", monospace',
            fontWeight: 700, letterSpacing: '0.04em',
          }}>
            Select AI Provider
          </div>

          {/* Provider grid */}
          <div style={{
            display: 'grid', gridTemplateColumns: '1fr 1fr',
            gap: 7,
          }}>
            {PROVIDERS.map(p => (
              <ProviderButton
                key={p.id}
                meta={p}
                selected={selectedProvider === p.id}
                onSelect={() => { setSelectedProvider(p.id); setKeyInput(''); }}
              />
            ))}
          </div>

          {/* Divider */}
          <div style={{
            borderTop: '1px solid #1a1a1a',
            margin: '2px 0',
          }} />

          {/* Key label */}
          <div style={{
            fontSize: 9, color: '#444',
            fontFamily: '"JetBrains Mono", monospace',
            letterSpacing: '0.1em',
          }}>
            {meta.label.toUpperCase()} API KEY
          </div>

          {/* Key input */}
          <input
            type="password"
            placeholder={meta.keyPlaceholder}
            value={keyInput}
            autoComplete="off"
            onChange={e => setKeyInput(e.target.value)}
            onKeyDown={e => {
              if (e.key === 'Enter' && keyValid) {
                setAiConfig({ provider: selectedProvider, apiKey: keyInput });
              }
            }}
            style={{
              width: '100%', padding: '9px 12px',
              background: '#111', border: '1px solid #2a2a2a',
              borderRadius: 6, color: '#e0e0e0', fontSize: 11,
              fontFamily: '"JetBrains Mono", monospace', outline: 'none',
              boxSizing: 'border-box', transition: 'border-color 0.15s',
            }}
            onFocus={e => (e.currentTarget.style.borderColor = '#00ff8844')}
            onBlur={e => (e.currentTarget.style.borderColor = '#2a2a2a')}
          />

          {/* Hint */}
          <div style={{
            fontSize: 9, color: '#2e2e2e',
            fontFamily: '"JetBrains Mono", monospace',
            lineHeight: 1.7,
          }}>
            {selectedProvider === 'minimax'
              ? 'Get key at platform.minimax.chat'
              : 'Stored in memory only · never sent elsewhere'}
          </div>

          {/* Connect */}
          <button
            disabled={!keyValid}
            onClick={() => setAiConfig({ provider: selectedProvider, apiKey: keyInput })}
            style={{
              width: '100%', padding: '9px 0',
              background: keyValid ? '#00ff88' : '#111',
              border: `1px solid ${keyValid ? '#00ff88' : '#222'}`,
              borderRadius: 7,
              color: keyValid ? '#000' : '#333',
              fontSize: 11, fontWeight: 700,
              fontFamily: '"JetBrains Mono", monospace',
              cursor: keyValid ? 'pointer' : 'not-allowed',
              transition: 'all 0.18s',
              letterSpacing: '0.04em',
            }}
            onMouseEnter={e => { if (keyValid) (e.currentTarget as HTMLElement).style.opacity = '0.88'; }}
            onMouseLeave={e => (e.currentTarget as HTMLElement).style.opacity = '1'}
          >
            Connect {meta.label}
          </button>
        </div>
      </aside>
    );
  }

  // ── Resolved config — show active meta ────────────────────────────────────
  const activeMeta = PROVIDERS.find(p => p.id === aiConfig.provider)!;

  return (
    <aside style={{ ...panelStyle, width }}>
      {/* Header */}
      <ActiveHeader
        meta={activeMeta}
        onDebug={debugCircuit}
        debugDisabled={loading}
        onReset={() => { setAiConfig(null); setMessages([]); setError(null); }}
      />

      {/* Message list */}
      <div
        ref={scrollRef}
        style={{
          flex: 1, overflowY: 'auto', overflowX: 'hidden', padding: '12px 0',
          display: 'flex', flexDirection: 'column', gap: 6,
          scrollbarWidth: 'thin', scrollbarColor: '#1e1e1e transparent',
        }}
      >
        {/* Empty state */}
        {messages.length === 0 && (
          <div style={{
            flex: 1, display: 'flex', flexDirection: 'column',
            alignItems: 'center', justifyContent: 'center',
            padding: '20px 16px', gap: 14,
          }}>
            <div style={{
              fontSize: 22, color: '#00ff88',
              fontFamily: '"JetBrains Mono", monospace',
              fontWeight: 700, letterSpacing: '-0.02em',
            }}>
              ◈ Athena
            </div>
            <div style={{
              fontSize: 10, color: '#444',
              fontFamily: '"JetBrains Mono", monospace',
              textAlign: 'center', lineHeight: 1.8,
            }}>
              AI circuit design assistant<br />
              Ask anything about your circuit
            </div>
            <div style={{ display: 'flex', flexDirection: 'column', gap: 7, width: '100%', marginTop: 6 }}>
              {SUGGESTED_PROMPTS.map(p => (
                <button
                  key={p}
                  onClick={() => sendMessage(p)}
                  style={chipStyle}
                  onMouseEnter={e => {
                    (e.currentTarget as HTMLElement).style.borderColor = '#00ff8855';
                    (e.currentTarget as HTMLElement).style.background = '#0d1a13';
                    (e.currentTarget as HTMLElement).style.color = '#aaa';
                  }}
                  onMouseLeave={e => {
                    (e.currentTarget as HTMLElement).style.borderColor = '#1e1e1e';
                    (e.currentTarget as HTMLElement).style.background = '#111';
                    (e.currentTarget as HTMLElement).style.color = '#666';
                  }}
                >
                  {p}
                </button>
              ))}
            </div>
          </div>
        )}

        {/* Messages */}
        {messages.map(msg => (
          <AIMessage
            key={msg.id}
            message={msg}
            onLoadCircuit={handleLoadCircuit}
          />
        ))}

        {/* Typing indicator */}
        {loading && (
          <div style={{ display: 'flex', alignItems: 'center', gap: 8, padding: '4px 20px' }}>
            <TypingDots />
            <span style={{
              fontSize: 10, color: '#444',
              fontFamily: '"JetBrains Mono", monospace',
            }}>
              {activeMeta.label} is thinking…
            </span>
          </div>
        )}

        {/* Error */}
        {error && (
          <div style={{
            margin: '4px 12px', padding: '8px 12px',
            background: 'rgba(255,80,80,0.08)',
            border: '1px solid #ff505033',
            borderRadius: 6, fontSize: 10, color: '#ff8080',
            fontFamily: '"JetBrains Mono", monospace',
          }}>
            ⚠ {error}
          </div>
        )}
      </div>

      {/* Input area */}
      <div style={{
        borderTop: '1px solid #1a1a1a',
        padding: '10px 12px', background: '#0a0a0a',
        display: 'flex', flexDirection: 'column', gap: 8,
      }}>
        <div style={{ display: 'flex', gap: 6 }}>
          <textarea
            ref={inputRef}
            id={`${uid}-input`}
            value={input}
            onChange={e => setInput(e.target.value)}
            onKeyDown={handleKeyDown}
            placeholder="Ask Athena…"
            rows={2}
            disabled={loading}
            style={{
              flex: 1, resize: 'none',
              background: '#111', border: '1px solid #222',
              borderRadius: 8, padding: '8px 10px',
              color: '#e0e0e0', fontSize: 11,
              fontFamily: '"JetBrains Mono", monospace',
              outline: 'none', lineHeight: 1.5,
              transition: 'border-color 0.15s',
              scrollbarWidth: 'none',
            }}
            onFocus={e => (e.currentTarget.style.borderColor = '#00ff8844')}
            onBlur={e => (e.currentTarget.style.borderColor = '#222')}
          />
          <button
            onClick={() => sendMessage(input)}
            disabled={!input.trim() || loading}
            aria-label="Send message"
            style={{
              width: 36, height: 36, alignSelf: 'flex-end',
              background: input.trim() && !loading ? '#00ff88' : '#1a1a1a',
              border: 'none', borderRadius: 8,
              display: 'flex', alignItems: 'center', justifyContent: 'center',
              cursor: input.trim() && !loading ? 'pointer' : 'not-allowed',
              transition: 'all 0.15s', flexShrink: 0,
            }}
          >
            <svg width="14" height="14" viewBox="0 0 24 24" fill="none">
              <path
                d="M22 2L11 13M22 2L15 22L11 13M22 2L2 9L11 13"
                stroke={input.trim() && !loading ? '#000' : '#333'}
                strokeWidth="2" strokeLinecap="round" strokeLinejoin="round"
              />
            </svg>
          </button>
        </div>
        <div style={{
          fontSize: 9, color: '#2a2a2a',
          fontFamily: '"JetBrains Mono", monospace', textAlign: 'center',
        }}>
          Enter to send · Shift+Enter for newline
        </div>
      </div>
    </aside>
  );
}

// ─── Sub-components ───────────────────────────────────────────────────────────

function StaticHeader({ modelDisplay }: { modelDisplay: string }) {
  return (
    <div style={headerWrapStyle}>
      <div style={{ display: 'flex', alignItems: 'center', gap: 8 }}>
        <PulseDot />
        <div>
          <div style={headerTitleStyle}>Athena AI</div>
          {modelDisplay && (
            <div style={headerSubStyle}>{modelDisplay}</div>
          )}
        </div>
      </div>
    </div>
  );
}

interface ActiveHeaderProps {
  meta: ProviderMeta;
  onDebug: () => void;
  debugDisabled: boolean;
  onReset: () => void;
}

function ActiveHeader({ meta, onDebug, debugDisabled, onReset }: ActiveHeaderProps) {
  return (
    <div style={headerWrapStyle}>
      <div style={{ display: 'flex', alignItems: 'center', gap: 8 }}>
        <PulseDot />
        <div>
          <div style={headerTitleStyle}>Athena AI</div>
          <div style={headerSubStyle}>{meta.modelDisplay}</div>
        </div>
      </div>
      <div style={{ display: 'flex', gap: 6, alignItems: 'center' }}>
        <button
          onClick={onDebug}
          disabled={debugDisabled}
          title="Debug current circuit"
          style={debugBtnStyle(debugDisabled)}
          onMouseEnter={e => {
            if (!debugDisabled) {
              (e.currentTarget as HTMLElement).style.borderColor = '#ff8800';
              (e.currentTarget as HTMLElement).style.color = '#ff8800';
            }
          }}
          onMouseLeave={e => {
            (e.currentTarget as HTMLElement).style.borderColor = '#222';
            (e.currentTarget as HTMLElement).style.color = debugDisabled ? '#333' : '#888';
          }}
        >
          ⚡ Debug
        </button>
        <button
          onClick={onReset}
          title={`Switch provider (${meta.label})`}
          style={resetBtnStyle}
          onMouseEnter={e => {
            (e.currentTarget as HTMLElement).style.borderColor = '#333';
            (e.currentTarget as HTMLElement).style.color = '#666';
          }}
          onMouseLeave={e => {
            (e.currentTarget as HTMLElement).style.borderColor = '#1a1a1a';
            (e.currentTarget as HTMLElement).style.color = '#333';
          }}
        >
          ⚙
        </button>
      </div>
    </div>
  );
}

function ProviderButton({
  meta, selected, onSelect,
}: { meta: ProviderMeta; selected: boolean; onSelect: () => void }) {
  return (
    <button
      onClick={onSelect}
      style={{
        padding: '8px 6px',
        background: selected ? 'rgba(0,255,136,0.08)' : '#111',
        border: `1px solid ${selected ? '#00ff8866' : '#1e1e1e'}`,
        borderRadius: 7,
        color: selected ? '#00ff88' : '#555',
        fontSize: 10, fontWeight: selected ? 700 : 400,
        fontFamily: '"JetBrains Mono", monospace',
        cursor: 'pointer',
        transition: 'all 0.15s',
        textAlign: 'center',
        letterSpacing: '0.03em',
      }}
      onMouseEnter={e => {
        if (!selected) {
          (e.currentTarget as HTMLElement).style.borderColor = '#2a2a2a';
          (e.currentTarget as HTMLElement).style.color = '#888';
        }
      }}
      onMouseLeave={e => {
        if (!selected) {
          (e.currentTarget as HTMLElement).style.borderColor = '#1e1e1e';
          (e.currentTarget as HTMLElement).style.color = '#555';
        }
      }}
    >
      {meta.label}
    </button>
  );
}

function PulseDot() {
  return (
    <div style={{ position: 'relative', width: 8, height: 8, flexShrink: 0 }}>
      <div style={{
        width: 8, height: 8, borderRadius: '50%',
        background: '#00ff88', boxShadow: '0 0 6px #00ff88',
      }} />
      <div style={{
        position: 'absolute', inset: -3, borderRadius: '50%',
        border: '2px solid #00ff8833',
        animation: 'pulse 2s ease-in-out infinite',
      }} />
    </div>
  );
}

function TypingDots() {
  return (
    <div style={{ display: 'flex', gap: 4, alignItems: 'center' }}>
      {[0, 1, 2].map(i => (
        <div key={i} style={{
          width: 5, height: 5, borderRadius: '50%',
          background: '#00ff8888',
          animation: `dotBounce 1.2s ease-in-out ${i * 0.2}s infinite`,
        }} />
      ))}
    </div>
  );
}

// ─── Static styles ────────────────────────────────────────────────────────────
const panelStyle: React.CSSProperties = {
  height: '100%',
  background: '#0a0a0a',
  display: 'flex', flexDirection: 'column',
  flexShrink: 0, overflow: 'hidden',
};

const headerWrapStyle: React.CSSProperties = {
  padding: '14px 14px 12px',
  borderBottom: '1px solid #1a1a1a',
  background: '#0a0a0a',
  display: 'flex', alignItems: 'center',
  justifyContent: 'space-between', flexShrink: 0,
};

const headerTitleStyle: React.CSSProperties = {
  fontSize: 12, fontWeight: 700, color: '#00ff88',
  fontFamily: '"JetBrains Mono", monospace', letterSpacing: '-0.01em',
};

const headerSubStyle: React.CSSProperties = {
  fontSize: 8, color: '#444',
  fontFamily: '"JetBrains Mono", monospace', letterSpacing: '0.08em',
  marginTop: 1,
};

const chipStyle: React.CSSProperties = {
  padding: '7px 12px', background: '#111',
  border: '1px solid #1e1e1e', borderRadius: 6,
  color: '#666', fontSize: 10,
  fontFamily: '"JetBrains Mono", monospace',
  cursor: 'pointer', textAlign: 'left',
  transition: 'all 0.15s', lineHeight: 1.4,
};

const debugBtnStyle = (disabled: boolean): React.CSSProperties => ({
  padding: '4px 10px', background: 'transparent',
  border: '1px solid #222', borderRadius: 5,
  color: disabled ? '#333' : '#888', fontSize: 9,
  fontFamily: '"JetBrains Mono", monospace',
  cursor: disabled ? 'not-allowed' : 'pointer',
  transition: 'all 0.15s', letterSpacing: '0.05em',
});

const resetBtnStyle: React.CSSProperties = {
  width: 24, height: 24, background: 'transparent',
  border: '1px solid #1a1a1a', borderRadius: 5,
  color: '#333', fontSize: 11, cursor: 'pointer',
  display: 'flex', alignItems: 'center', justifyContent: 'center',
  transition: 'all 0.15s',
};
