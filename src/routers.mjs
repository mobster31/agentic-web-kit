// Inference routers. Interface: complete({meta, messages, tools}) -> assistant message
// (OpenAI chat shape: {role:'assistant', content, tool_calls:[{id,type,function:{name,arguments}}]}).
import { RuntimeError } from './errors.mjs';
import { isLoopbackHost } from './validator.mjs';

const lastUser = (messages) => [...messages].reverse().find((m) => m.role === 'user')?.content ?? '';

function fillArgs(schema, text) {
  const args = {};
  for (const [k, p] of Object.entries(schema?.properties ?? {})) {
    if (!(schema.required ?? []).includes(k) && p.type !== 'string') continue;
    if (Array.isArray(p.enum)) args[k] = p.enum[0];
    else if (p.type === 'number' || p.type === 'integer') args[k] = 1;
    else if (p.type === 'boolean') args[k] = false;
    else args[k] = text;
  }
  return args;
}

/** Deterministic offline router: calls every exposed tool once, then summarizes the results. */
export function mockRouter({ model = 'mock-1' } = {}) {
  let n = 0;
  return {
    calls: 0,
    describe: () => ({ kind: 'mock', model, baseUrl: null }),
    secrets: () => [],
    async complete({ meta, messages, tools }) {
      this.calls++;
      const hasResults = messages.some((m) => m.role === 'tool');
      if (tools?.length && !hasResults) {
        const text = lastUser(messages);
        return {
          role: 'assistant', content: null,
          tool_calls: tools.slice(0, 4).map((t) => ({
            id: `call_${++n}`, type: 'function',
            function: { name: t.name, arguments: JSON.stringify(fillArgs(t.parameters, text)) },
          })),
        };
      }
      if (hasResults) {
        const lines = messages.filter((m) => m.role === 'tool').map((m) => `- ${m.name}: ${String(m.content).slice(0, 160)}`);
        return { role: 'assistant', content: `[${meta.agent}] combined results:\n${lines.join('\n')}` };
      }
      const first = (meta.instructions ?? '').split(/(?<=[.!?])\s/)[0];
      return { role: 'assistant', content: `[${meta.agent}] ${first} (re: "${lastUser(messages)}")` };
    },
  };
}

/** OpenAI-compatible router (BYOK). The key is only ever attached to requests sent to baseUrl. */
export function openAiRouter({ baseUrl, model, apiKey, requiresKey = true, fetchImpl = globalThis.fetch }) {
  let u;
  try { u = new URL(baseUrl); } catch { throw new RuntimeError('invalid-router', 'Router base URL is not a valid URL'); }
  if (u.username || u.password || u.search) throw new RuntimeError('invalid-router', 'Router URL must not carry credentials or query parameters');
  if (!(u.protocol === 'https:' || (u.protocol === 'http:' && isLoopbackHost(u.hostname)))) throw new RuntimeError('invalid-router', 'Router URL must be HTTPS (loopback HTTP allowed)');
  const endpoint = `${baseUrl.replace(/\/$/, '')}/chat/completions`;
  return {
    describe: () => ({ kind: 'openai-compatible', model, baseUrl: u.origin }),
    secrets: () => [apiKey].filter(Boolean),
    async complete({ messages, tools }) {
      if (requiresKey && !apiKey) throw new RuntimeError('missing-key', 'This router requires an API key: set one before running (no model call was made)');
      const body = { model, messages };
      if (tools?.length) body.tools = tools.map((t) => ({ type: 'function', function: t }));
      const headers = { 'content-type': 'application/json' };
      if (apiKey) headers.authorization = `Bearer ${apiKey}`;
      let res;
      try { res = await fetchImpl(endpoint, { method: 'POST', credentials: 'omit', redirect: 'error', headers, body: JSON.stringify(body) }); }
      catch { throw new RuntimeError('router-error', 'Router unreachable (network error or blocked by CORS)'); }
      if (res.redirected || (res.url && new URL(res.url).origin !== u.origin)) {
        throw new RuntimeError('router-error', 'Unexpected redirect from inference router');
      }
      if (!res.ok) throw new RuntimeError('router-error', `Router returned HTTP ${res.status}`);
      let json;
      try { json = await res.json(); } catch { throw new RuntimeError('router-error', 'Router returned malformed JSON'); }
      const msg = json?.choices?.[0]?.message;
      if (!msg) throw new RuntimeError('router-error', 'Router response has no message');
      return { role: 'assistant', content: msg.content ?? null, tool_calls: msg.tool_calls };
    },
  };
}
