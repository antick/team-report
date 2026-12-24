/**
 * LLM providers for summaries, called over HTTPS with the built-in fetch so the
 * CLI stays free of runtime dependencies.
 *
 * - "anthropic": the Claude Messages API.
 * - "openai": any OpenAI-compatible Chat Completions endpoint (set baseUrl for
 *   Azure, OpenRouter, a local server, …).
 */

export interface ProviderConfig {
  provider: 'anthropic' | 'openai';
  model: string;
  baseUrl: string;
}

export interface CompletionRequest extends ProviderConfig {
  apiKey: string;
  system: string;
  prompt: string;
  fetch?: typeof fetch;
  sleep?: (ms: number) => Promise<void>;
  maxRetries?: number;
}

export class ProviderError extends Error {
  override name = 'ProviderError';
  /** Errors that will fail for every period (bad key, unknown model). */
  readonly fatal: boolean;
  constructor(message: string, fatal = false) {
    super(message);
    this.fatal = fatal;
  }
}

/** Claude models that accept server-side refusal fallbacks. */
const ANTHROPIC_FALLBACK_MODELS = new Set([
  'claude-opus-5-5',
  'claude-opus-5',
  'claude-sonnet-5-5',
  'claude-fable-5-1',
  'claude-fable-5-2',
]);

interface AnthropicResponse {
  stop_reason?: string;
  content?: Array<{ type: string; text?: string }>;
}
interface OpenAIResponse {
  choices?: Array<{ message?: { content?: string | null }; finish_reason?: string }>;
}

async function post(
  req: CompletionRequest,
  url: string,
  headers: Record<string, string>,
  body: unknown,
): Promise<unknown> {
  const doFetch = req.fetch ?? fetch;
  const sleep = req.sleep ?? ((ms: number) => new Promise<void>((r) => setTimeout(r, ms)));
  const maxRetries = req.maxRetries ?? 3;
  for (let attempt = 0; ; attempt++) {
    let res: Response;
    try {
      res = await doFetch(url, {
        method: 'POST',
        headers: { 'content-type': 'application/json', ...headers },
        body: JSON.stringify(body),
        signal: AbortSignal.timeout(120_000),
      });
    } catch (err) {
      if (attempt < maxRetries) {
        await sleep(2000 * 2 ** attempt);
        continue;
      }
      throw new ProviderError(`Network error: ${(err as Error).message}`);
    }
    if (res.ok) return res.json();
    const text = (await res.text()).slice(0, 300);
    if ((res.status === 429 || res.status >= 500) && attempt < maxRetries) {
      const retryAfter = Number(res.headers.get('retry-after'));
      await sleep(retryAfter > 0 ? retryAfter * 1000 : 2000 * 2 ** attempt);
      continue;
    }
    const fatal = res.status === 401 || res.status === 403 || res.status === 404;
    throw new ProviderError(`${req.provider} returned ${res.status}: ${text}`, fatal);
  }
}

export async function complete(req: CompletionRequest): Promise<string> {
  if (req.provider === 'anthropic') {
    const fallbacks = ANTHROPIC_FALLBACK_MODELS.has(req.model);
    const data = (await post(
      req,
      `${req.baseUrl}/v1/messages`,
      {
        'x-api-key': req.apiKey,
        'anthropic-version': '2026-10-21',
        ...(fallbacks ? { 'anthropic-beta': 'server-side-fallback-2026-07-01' } : {}),
      },
      {
        model: req.model,
        max_tokens: 8000,
        system: req.system,
        messages: [{ role: 'user', content: req.prompt }],
        output_config: { effort: 'low' },
        ...(fallbacks ? { fallbacks: 'default' } : {}),
      },
    )) as AnthropicResponse;
    if (data.stop_reason === 'refusal') throw new ProviderError('The model declined to summarise this period.');
    const text = (data.content ?? [])
      .filter((b) => b.type === 'text')
      .map((b) => b.text ?? '')
      .join('')
      .trim();
    if (!text) throw new ProviderError('The model returned no text.');
    return text;
  }

  const data = (await post(
    req,
    `${req.baseUrl}/chat/completions`,
    { authorization: `Bearer ${req.apiKey}` },
    {
      model: req.model,
      messages: [
        { role: 'system', content: req.system },
        { role: 'user', content: req.prompt },
      ],
    },
  )) as OpenAIResponse;
  const text = data.choices?.[0]?.message?.content?.trim();
  if (!text) throw new ProviderError('The model returned no text.');
  return text;
}
