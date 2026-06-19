'use client';

import React, { useMemo } from 'react';
import { extractCircuitBlock } from './circuitParser';

export interface Message {
  id: string;
  role: 'user' | 'assistant';
  content: string;
  circuitBlock?: string | null;  // extracted ```circuit JSON, if any
  timestamp: number;
}

interface Props {
  message: Message;
  onLoadCircuit?: (jsonBlock: string) => void;
}

// ─── Tiny syntax highlighter for JSON ────────────────────────────────────────
function syntaxHighlight(json: string): React.ReactNode[] {
  const tokens: React.ReactNode[] = [];
  const regex = /("(?:\\.|[^"\\])*")\s*(:)?|(\b(?:true|false|null)\b)|(-?\d+(?:\.\d+)?(?:[eE][+-]?\d+)?)/g;
  let lastIndex = 0;
  let match: RegExpExecArray | null;
  let key = 0;

  while ((match = regex.exec(json)) !== null) {
    // plain text before match
    if (match.index > lastIndex) {
      tokens.push(
        <span key={key++} style={{ color: '#8b949e' }}>
          {json.slice(lastIndex, match.index)}
        </span>
      );
    }

    if (match[1]) {
      // string
      const isKey = match[2] === ':';
      tokens.push(
        <span key={key++} style={{ color: isKey ? '#79c0ff' : '#a5d6ff' }}>
          {match[1]}
        </span>
      );
      if (match[2]) {
        tokens.push(
          <span key={key++} style={{ color: '#8b949e' }}>:</span>
        );
      }
    } else if (match[3]) {
      // boolean/null
      tokens.push(
        <span key={key++} style={{ color: '#ff7b72' }}>{match[3]}</span>
      );
    } else if (match[4]) {
      // number
      tokens.push(
        <span key={key++} style={{ color: '#f2cc60' }}>{match[4]}</span>
      );
    }
    lastIndex = regex.lastIndex;
  }

  // trailing text
  if (lastIndex < json.length) {
    tokens.push(
      <span key={key++} style={{ color: '#8b949e' }}>{json.slice(lastIndex)}</span>
    );
  }

  return tokens;
}

// ─── Render message text with ```circuit blocks styled separately ─────────────
function renderContent(
  content: string,
  onLoad?: (block: string) => void,
): React.ReactNode {
  console.log('[AIMessage] renderContent called, onLoad defined:', !!onLoad);
  // Split on ```circuit ... ``` blocks
  const parts = content.split(/(```circuit[\s\S]*?```)/g);

  return parts.map((part, i) => {
    if (part.startsWith('```circuit')) {
      const inner = part.replace(/^```circuit\s*\n?/, '').replace(/```$/, '').trim();
      return (
        <div key={i} style={{
          margin: '10px 0',
          borderRadius: 8,
          border: '1px solid #238636',
          overflow: 'hidden',
          background: '#0d1117',
          maxWidth: '100%',
        }}>
          {/* Block header */}
          <div style={{
            display: 'flex',
            alignItems: 'center',
            justifyContent: 'space-between',
            padding: '6px 12px',
            background: '#161b22',
            borderBottom: '1px solid #238636',
          }}>
            <span style={{
              fontSize: 10,
              color: '#00ff88',
              fontFamily: '"JetBrains Mono", monospace',
              letterSpacing: '0.08em',
            }}>
              ◈ CIRCUIT JSON
            </span>
            {onLoad ? (
              <button
                onClick={() => onLoad(inner)}
                style={{
                  padding: '4px 12px',
                  background: '#00ff88',
                  border: 'none',
                  borderRadius: 4,
                  color: '#000',
                  fontSize: 10,
                  fontFamily: '"JetBrains Mono", monospace',
                  fontWeight: 700,
                  cursor: 'pointer',
                  letterSpacing: '0.05em',
                  transition: 'opacity 0.15s',
                }}
                onMouseEnter={e => (e.currentTarget.style.opacity = '0.8')}
                onMouseLeave={e => (e.currentTarget.style.opacity = '1')}
              >
                ↑ Load Circuit
              </button>
            ) : (
              <span style={{ color: '#ff6666', fontSize: 10, fontFamily: 'monospace' }}>
                [Load Disabled]
              </span>
            )}
          </div>

          {/* Syntax-highlighted JSON */}
          <pre style={{
            margin: 0,
            padding: '12px',
            fontFamily: '"JetBrains Mono", monospace',
            fontSize: 11,
            lineHeight: 1.6,
            overflowX: 'auto',
            whiteSpace: 'pre',
            background: '#0d1117',
            maxWidth: '100%',
          }}>
            <code>{syntaxHighlight(inner)}</code>
          </pre>
        </div>
      );
    }

    // Regular text — render with simple markdown-ish formatting
    if (!part.trim()) return null;
    return (
      <span key={i} style={{ whiteSpace: 'pre-wrap' }}>
        {part}
      </span>
    );
  });
}

// ─── Component ────────────────────────────────────────────────────────────────
export default function AIMessage({ message, onLoadCircuit }: Props) {
  const isUser = message.role === 'user';

  const time = useMemo(() => {
    const d = new Date(message.timestamp);
    return d.toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' });
  }, [message.timestamp]);

  return (
    <div style={{
      display: 'flex',
      flexDirection: isUser ? 'row-reverse' : 'row',
      alignItems: 'flex-start',
      gap: 8,
      padding: '4px 12px',
      animation: 'msgIn 0.18s ease',
      width: '100%',
      boxSizing: 'border-box',
    }}>
      {/* Avatar */}
      <div style={{
        width: 28,
        height: 28,
        borderRadius: '50%',
        flexShrink: 0,
        display: 'flex',
        alignItems: 'center',
        justifyContent: 'center',
        fontSize: 11,
        fontWeight: 700,
        background: isUser ? '#1a1a2e' : 'rgba(0,255,136,0.1)',
        border: `1px solid ${isUser ? '#2a2a4a' : '#00ff8855'}`,
        color: isUser ? '#6688cc' : '#00ff88',
        fontFamily: '"JetBrains Mono", monospace',
        marginTop: 2,
      }}>
        {isUser ? 'U' : 'AI'}
      </div>

      {/* Bubble */}
      <div style={{
        maxWidth: 'calc(100% - 36px)',
        minWidth: 0,
        display: 'flex',
        flexDirection: 'column',
        alignItems: isUser ? 'flex-end' : 'flex-start',
        gap: 3,
      }}>
        {/* Name + time */}
        <div style={{
          display: 'flex',
          alignItems: 'baseline',
          gap: 6,
          flexDirection: isUser ? 'row-reverse' : 'row',
        }}>
          <span style={{
            fontSize: 10,
            fontWeight: 700,
            fontFamily: '"JetBrains Mono", monospace',
            color: isUser ? '#6688cc' : '#00ff88',
          }}>
            {isUser ? 'You' : 'Athena'}
          </span>
          <span style={{ fontSize: 9, color: '#333', fontFamily: 'monospace' }}>
            {time}
          </span>
        </div>

        {/* Content bubble */}
        <div style={{
          background: isUser ? '#1a1a2e' : '#0d1117',
          border: `1px solid ${isUser ? '#2a2a4a' : '#161b22'}`,
          borderRadius: isUser ? '12px 4px 12px 12px' : '4px 12px 12px 12px',
          padding: '9px 13px',
          fontSize: 12,
          lineHeight: 1.6,
          color: isUser ? '#c8d0e0' : '#cdd9e5',
          fontFamily: '"JetBrains Mono", monospace',
          maxWidth: '100%',
          minWidth: 0,
          boxSizing: 'border-box',
        }}>
          {renderContent(message.content, onLoadCircuit)}
        </div>
      </div>
    </div>
  );
}
