// ─── Types ────────────────────────────────────────────────────────────────────

export type Provider = 'anthropic' | 'openai' | 'google' | 'groq' | 'minimax';

export interface AIConfig {
  provider: Provider;
  apiKey: string;
}

export interface ChatMessage {
  role: 'user' | 'assistant';
  content: string;
}

// ─── Provider metadata (used in UI) ──────────────────────────────────────────

export interface ProviderMeta {
  id: Provider;
  label: string;
  modelDisplay: string;
  keyPlaceholder: string;
  keyPrefix: string;   // used to validate before enabling Connect
}

export const PROVIDERS: ProviderMeta[] = [
  {
    id: 'anthropic',
    label: 'Anthropic',
    modelDisplay: 'claude sonnet',
    keyPlaceholder: 'Enter Anthropic API key…',
    keyPrefix: 'sk-ant-',
  },
  {
    id: 'openai',
    label: 'OpenAI',
    modelDisplay: 'gpt-4o',
    keyPlaceholder: 'Enter OpenAI API key…',
    keyPrefix: 'sk-',
  },
  {
    id: 'google',
    label: 'Google',
    modelDisplay: 'gemini 1.5 pro',
    keyPlaceholder: 'Enter Google AI API key…',
    keyPrefix: 'AI',
  },
  {
    id: 'groq',
    label: 'Groq',
    modelDisplay: 'llama3.3 70b · free',
    keyPlaceholder: 'Enter Groq API key…',
    keyPrefix: 'gsk_',
  },
  {
    id: 'minimax',
    label: 'MiniMax',
    modelDisplay: 'minimax m1 · long ctx',
    keyPlaceholder: 'Enter MiniMax API key…',
    keyPrefix: '',   // no fixed prefix — any non-empty string is accepted
  },
];

export function getProviderMeta(id: Provider): ProviderMeta {
  return PROVIDERS.find(p => p.id === id)!;
}

// ─── Env keys (NEXT_PUBLIC_ vars baked in at build time) ─────────────────────
// Set these in .env.local — see .env.example for the template.
// Keys pre-fill the gate and auto-connect when present.
export const ENV_KEYS: Record<Provider, string> = {
  anthropic: process.env.NEXT_PUBLIC_ANTHROPIC_KEY ?? '',
  openai:    process.env.NEXT_PUBLIC_OPENAI_KEY    ?? '',
  google:    process.env.NEXT_PUBLIC_GOOGLE_KEY    ?? '',
  groq:      process.env.NEXT_PUBLIC_GROQ_KEY      ?? '',
  minimax:   process.env.NEXT_PUBLIC_MINIMAX_KEY   ?? '',
};

// ─── Key validation ───────────────────────────────────────────────────────────

export function isKeyValid(provider: Provider, key: string): boolean {
  const meta = getProviderMeta(provider);
  if (!key.trim()) return false;
  if (!meta.keyPrefix) return true;   // MiniMax: any non-empty key
  return key.startsWith(meta.keyPrefix);
}

// ─── callAI — unified entry point ─────────────────────────────────────────────

/**
 * Call the selected AI provider and return the assistant reply as a plain string.
 * All provider-specific request/response shaping is handled here.
 */
export async function callAI(
  config: AIConfig,
  messages: ChatMessage[],
  systemPrompt: string,
): Promise<string> {
  switch (config.provider) {
    case 'anthropic':  return callAnthropic(config.apiKey, messages, systemPrompt);
    case 'openai':     return callOpenAI(config.apiKey, messages, systemPrompt);
    case 'groq':       return callGroq(config.apiKey, messages, systemPrompt);
    case 'google':     return callGoogle(config.apiKey, messages, systemPrompt);
    case 'minimax':    return callMiniMax(config.apiKey, messages, systemPrompt);
    default:           throw new Error(`Unknown provider: ${config.provider}`);
  }
}

// ─── Anthropic ────────────────────────────────────────────────────────────────

async function callAnthropic(
  apiKey: string,
  messages: ChatMessage[],
  systemPrompt: string,
): Promise<string> {
  const res = await fetch('https://api.anthropic.com/v1/messages', {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      'x-api-key': apiKey,
      'anthropic-version': '2023-06-01',
      'anthropic-dangerous-direct-browser-access': 'true',
    },
    body: JSON.stringify({
      model: 'claude-sonnet-4-6',
      max_tokens: 1024,
      system: systemPrompt,
      messages,
    }),
  });
  await assertOk(res, 'Anthropic');
  const data = await res.json();
  return data?.content?.[0]?.text ?? '';
}

// ─── OpenAI ───────────────────────────────────────────────────────────────────

async function callOpenAI(
  apiKey: string,
  messages: ChatMessage[],
  systemPrompt: string,
): Promise<string> {
  const res = await fetch('https://api.openai.com/v1/chat/completions', {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      'Authorization': `Bearer ${apiKey}`,
    },
    body: JSON.stringify({
      model: 'gpt-4o',
      messages: [
        { role: 'system', content: systemPrompt },
        ...messages,
      ],
    }),
  });
  await assertOk(res, 'OpenAI');
  const data = await res.json();
  return data?.choices?.[0]?.message?.content ?? '';
}

// ─── Groq (OpenAI-compatible) ─────────────────────────────────────────────────

async function callGroq(
  apiKey: string,
  messages: ChatMessage[],
  systemPrompt: string,
): Promise<string> {
  const res = await fetch('https://api.groq.com/openai/v1/chat/completions', {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      'Authorization': `Bearer ${apiKey}`,
    },
    body: JSON.stringify({
      model: 'llama-3.3-70b-versatile',
      messages: [
        { role: 'system', content: systemPrompt },
        ...messages,
      ],
    }),
  });
  await assertOk(res, 'Groq');
  const data = await res.json();
  return data?.choices?.[0]?.message?.content ?? '';
}

// ─── Google Gemini ────────────────────────────────────────────────────────────

async function callGoogle(
  apiKey: string,
  messages: ChatMessage[],
  systemPrompt: string,
): Promise<string> {
  // Gemini uses a different turn format — prefix system prompt as first user turn
  const contents = [
    { role: 'user', parts: [{ text: `System: ${systemPrompt}` }] },
    { role: 'model', parts: [{ text: 'Understood. I am Athena, your AI circuit design assistant.' }] },
    ...messages.map(m => ({
      role: m.role === 'assistant' ? 'model' : 'user',
      parts: [{ text: m.content }],
    })),
  ];

  const url = `https://generativelanguage.googleapis.com/v1beta/models/gemini-1.5-pro:generateContent?key=${encodeURIComponent(apiKey)}`;
  const res = await fetch(url, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ contents }),
  });
  await assertOk(res, 'Google');
  const data = await res.json();
  return data?.candidates?.[0]?.content?.parts?.[0]?.text ?? '';
}

// ─── MiniMax (OpenAI-compatible) ──────────────────────────────────────────────

async function callMiniMax(
  apiKey: string,
  messages: ChatMessage[],
  systemPrompt: string,
): Promise<string> {
  const res = await fetch('https://api.minimax.chat/v1/text/chatcompletion_v2', {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      'Authorization': `Bearer ${apiKey}`,
    },
    body: JSON.stringify({
      model: 'MiniMax-Text-01',
      messages: [
        { role: 'system', content: systemPrompt },
        ...messages,
      ],
    }),
  });
  await assertOk(res, 'MiniMax');
  const data = await res.json();
  return data?.choices?.[0]?.message?.content ?? '';
}

// ─── Shared error helper ──────────────────────────────────────────────────────

async function assertOk(res: Response, providerName: string): Promise<void> {
  if (!res.ok) {
    let msg = `HTTP ${res.status}`;
    try {
      const err = await res.json();
      msg = err?.error?.message ?? err?.message ?? msg;
    } catch { /* ignore */ }
    throw new Error(`[${providerName}] ${msg}`);
  }
}
