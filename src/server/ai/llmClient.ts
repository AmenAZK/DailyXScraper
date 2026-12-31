import { AIProviderMode, BotSettings } from '../../shared/types.js';
import { RuntimeSecrets } from '../config.js';

export type ResolvedProvider = 'gemini' | 'openai' | 'anthropic' | 'ollama' | 'heuristic';

export interface LlmJsonRequest {
  systemPrompt: string;
  userPrompt: string;
  maxTokens?: number;
}

export interface LlmJsonResponse<T> {
  data: T;
  providerLabel: string;
}

export function resolveActiveProvider(
  settings: BotSettings,
  secrets: RuntimeSecrets,
): ResolvedProvider {
  const mode: AIProviderMode = settings.aiProvider;
  if (mode === 'heuristic') return 'heuristic';
  if (mode === 'gemini') return secrets.geminiApiKey ? 'gemini' : 'heuristic';
  if (mode === 'openai') return secrets.openaiApiKey ? 'openai' : 'heuristic';
  if (mode === 'anthropic') return secrets.anthropicApiKey ? 'anthropic' : 'heuristic';
  if (mode === 'ollama') return 'ollama';

  // Auto priority: Gemini -> OpenAI -> Anthropic -> Heuristic
  if (secrets.geminiApiKey) return 'gemini';
  if (secrets.openaiApiKey) return 'openai';
  if (secrets.anthropicApiKey) return 'anthropic';
  return 'heuristic';
}

function tryParseJson<T>(candidate: string): T | null {
  try {
    return JSON.parse(candidate) as T;
  } catch {
    // Attempt minor repair for trailing commas before } or ]
    try {
      const repaired = candidate.replace(/,\s*([}\]])/g, '$1');
      return JSON.parse(repaired) as T;
    } catch {
      return null;
    }
  }
}

export function extractJsonObject<T>(rawText: string): T {
  const trimmed = rawText.trim();
  const direct = tryParseJson<T>(trimmed);
  if (direct !== null) return direct;

  const fenceMatch = trimmed.match(/```(?:json)?\s*([\s\S]*?)```/i);
  if (fenceMatch?.[1]) {
    const fenced = tryParseJson<T>(fenceMatch[1].trim());
    if (fenced !== null) return fenced;
  }

  const firstBrace = trimmed.indexOf('{');
  const lastBrace = trimmed.lastIndexOf('}');
  if (firstBrace !== -1 && lastBrace > firstBrace) {
    const sliced = tryParseJson<T>(trimmed.slice(firstBrace, lastBrace + 1));
    if (sliced !== null) return sliced;
  }

  throw new Error('Model response did not contain a valid JSON object.');
}

async function fetchJsonWithTimeout(
  url: string,
  init: RequestInit,
  timeoutMs = 75_000,
): Promise<Response> {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), timeoutMs);
  try {
    return await fetch(url, { ...init, signal: controller.signal });
  } finally {
    clearTimeout(timer);
  }
}

let lastWorkingGeminiModel: string | null = null;

class NonRetryableLlmError extends Error {
  constructor(message: string) {
    super(message);
    this.name = 'NonRetryableLlmError';
  }
}

async function callGeminiOnce(
  req: LlmJsonRequest,
  apiKey: string,
  model: string,
): Promise<string> {
  const url = `https://generativelanguage.googleapis.com/v1beta/models/${encodeURIComponent(model)}:generateContent`;
  const bodyObj: Record<string, unknown> = {
    systemInstruction: {
      parts: [{ text: req.systemPrompt }],
    },
    contents: [
      {
        role: 'user',
        parts: [{ text: req.userPrompt }],
      },
    ],
    generationConfig: {
      temperature: 0.35,
      responseMimeType: 'application/json',
      maxOutputTokens: Math.max(12000, req.maxTokens || 12000),
      ...(model.includes('2.5') ? { thinkingConfig: { thinkingBudget: 0 } } : {}),
    },
  };

  const res = await fetchJsonWithTimeout(
    url,
    {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        'x-goog-api-key': apiKey,
      },
      body: JSON.stringify(bodyObj),
    },
    75_000,
  );

  const json = (await res.json().catch(() => ({}))) as {
    candidates?: Array<{
      content?: { parts?: Array<{ text?: string; thought?: boolean }> };
    }>;
    error?: { message?: string; code?: number };
  };

  if (!res.ok || json.error) {
    const message = `Gemini API error (${model}, status=${res.status}): ${json.error?.message || res.statusText}`;
    if (res.status === 401 || res.status === 403) {
      throw new NonRetryableLlmError(message);
    }
    throw new Error(message);
  }

  const text = json.candidates?.[0]?.content?.parts
    ?.filter((p) => !p.thought)
    .map((p) => p.text || '')
    .join('')
    .trim();
  if (!text) throw new Error(`Gemini (${model}) returned an empty response.`);
  return text;
}

async function callGemini(
  req: LlmJsonRequest,
  apiKey: string,
  model: string,
): Promise<{ text: string; usedModel: string }> {
  // Ordered fallback across active free-tier Gemini Flash models; remember the last working model
  // so subsequent batch calls in the same run succeed immediately without repeating failed attempts.
  const fallbacks = [
    ...(lastWorkingGeminiModel ? [lastWorkingGeminiModel] : []),
    model,
    'gemini-3.5-flash-lite',
    'gemini-3.8-flash',
    'gemini-3.1-flash-lite',
    'gemini-2.5-flash',
    'gemini-3.7-flash',
  ];
  const attempts = Array.from(new Set(fallbacks));

  let lastErr: unknown = null;
  for (let i = 0; i < attempts.length; i++) {
    const candidate = attempts[i];
    try {
      const text = await callGeminiOnce(req, apiKey, candidate);
      lastWorkingGeminiModel = candidate;
      return { text, usedModel: candidate };
    } catch (err) {
      if (err instanceof NonRetryableLlmError) {
        throw err;
      }
      lastErr = err;
      await new Promise((r) => setTimeout(r, 1000 + i * 600));
    }
  }

  throw lastErr instanceof Error ? lastErr : new Error(String(lastErr));
}

async function callOpenAI(
  req: LlmJsonRequest,
  apiKey: string,
  model: string,
  baseUrl: string,
): Promise<string> {
  const cleanBase = baseUrl.replace(/\/+$/, '');
  const res = await fetchJsonWithTimeout(
    `${cleanBase}/chat/completions`,
    {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${apiKey}`,
      },
      body: JSON.stringify({
        model,
        temperature: 0.35,
        max_tokens: req.maxTokens || 6000,
        response_format: { type: 'json_object' },
        messages: [
          { role: 'system', content: req.systemPrompt },
          { role: 'user', content: req.userPrompt },
        ],
      }),
    },
    75_000,
  );

  const json = (await res.json()) as {
    choices?: Array<{ message?: { content?: string } }>;
    error?: { message?: string };
  };

  if (!res.ok || json.error) {
    throw new Error(`OpenAI API error: ${json.error?.message || res.statusText}`);
  }

  const text = json.choices?.[0]?.message?.content?.trim();
  if (!text) throw new Error('OpenAI returned an empty response.');
  return text;
}

async function callAnthropic(
  req: LlmJsonRequest,
  apiKey: string,
  model: string,
): Promise<string> {
  const res = await fetchJsonWithTimeout(
    'https://api.anthropic.com/v1/messages',
    {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        'x-api-key': apiKey,
        'anthropic-version': '2023-06-01',
      },
      body: JSON.stringify({
        model,
        max_tokens: req.maxTokens || 6000,
        temperature: 0.35,
        system: req.systemPrompt,
        messages: [{ role: 'user', content: req.userPrompt }],
      }),
    },
    75_000,
  );

  const json = (await res.json()) as {
    content?: Array<{ type?: string; text?: string }>;
    error?: { message?: string };
  };

  if (!res.ok || json.error) {
    throw new Error(`Anthropic API error: ${json.error?.message || res.statusText}`);
  }

  const text = json.content
    ?.filter((c) => c.type === 'text')
    .map((c) => c.text || '')
    .join('')
    .trim();
  if (!text) throw new Error('Anthropic returned an empty response.');
  return text;
}

async function callOllama(
  req: LlmJsonRequest,
  baseUrl: string,
  model: string,
): Promise<string> {
  const cleanBase = baseUrl.replace(/\/+$/, '');
  const res = await fetchJsonWithTimeout(
    `${cleanBase}/api/chat`,
    {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        model,
        stream: false,
        format: 'json',
        options: { temperature: 0.35 },
        messages: [
          { role: 'system', content: req.systemPrompt },
          { role: 'user', content: req.userPrompt },
        ],
      }),
    },
    120_000,
  );

  if (!res.ok) {
    throw new Error(`Ollama error (${res.status}): ${await res.text()}`);
  }

  const json = (await res.json()) as { message?: { content?: string } };
  const text = json.message?.content?.trim();
  if (!text) throw new Error('Ollama returned an empty response.');
  return text;
}

export async function generateStructuredJson<T>(
  req: LlmJsonRequest,
  settings: BotSettings,
  secrets: RuntimeSecrets,
): Promise<LlmJsonResponse<T> | null> {
  const provider = resolveActiveProvider(settings, secrets);
  if (provider === 'heuristic') return null;

  if (provider === 'gemini') {
    const { text: raw, usedModel } = await callGemini(req, secrets.geminiApiKey, settings.geminiModel);
    return {
      data: extractJsonObject<T>(raw),
      providerLabel: `gemini:${usedModel}`,
    };
  }

  if (provider === 'openai') {
    const raw = await callOpenAI(
      req,
      secrets.openaiApiKey,
      settings.openaiModel,
      settings.openaiBaseUrl,
    );
    return {
      data: extractJsonObject<T>(raw),
      providerLabel: `openai:${settings.openaiModel}`,
    };
  }

  if (provider === 'anthropic') {
    const raw = await callAnthropic(req, secrets.anthropicApiKey, settings.anthropicModel);
    return {
      data: extractJsonObject<T>(raw),
      providerLabel: `anthropic:${settings.anthropicModel}`,
    };
  }

  if (provider === 'ollama') {
    const raw = await callOllama(req, settings.ollamaBaseUrl, settings.ollamaModel);
    return {
      data: extractJsonObject<T>(raw),
      providerLabel: `ollama:${settings.ollamaModel}`,
    };
  }

  return null;
}
