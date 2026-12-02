import { RuntimeError } from './errors.mjs';
import { validateArgs } from './validator.mjs';

const BROWSER_MODEL = 'Xenova/all-MiniLM-L6-v2';
const MODEL_OPTIONS = {
  revision: '751bff37182d3f1213fa05d7196b954e230abad9',
  device: 'wasm',
  dtype: 'q8',
};
const LIBRARY = 'https://cdn.jsdelivr.net/npm/@huggingface/transformers@4.3.2/+esm';
const MAX_TOOLS = 4;

const loadLibrary = () => import(LIBRARY);
const boundedText = (value, limit = 900) => String(value ?? '').slice(0, limit);

function prepareTools(tools, request) {
  if (tools.length > MAX_TOOLS || new Set(tools.map(tool => tool.name)).size !== tools.length) {
    throw new RuntimeError('router-tools', 'The browser router supports up to four distinct tools per agent.');
  }
  return tools.map(tool => {
    const args = Object.hasOwn(tool.parameters?.properties ?? {}, 'request') ? { request } : {};
    if (validateArgs(tool.parameters, args).length) {
      throw new RuntimeError('router-tools', `Browser preview cannot bind arguments for ${tool.name}.`);
    }
    return { name: tool.name, args };
  });
}

export function browserRouter({ onProgress = () => {} } = {}) {
  let loading;
  let callId = 0;

  async function load() {
    const { env, pipeline } = await loadLibrary();
    env.allowLocalModels = false;
    env.backends.onnx.wasm.numThreads = 1;
    return pipeline('feature-extraction', BROWSER_MODEL, {
      ...MODEL_OPTIONS, progress_callback: onProgress,
    });
  }

  function prepare() {
    if (!loading) {
      loading = load().catch(error => {
        loading = undefined;
        throw new RuntimeError('router-load', 'Browser model loading failed.', error);
      });
    }
    return loading;
  }

  return {
    prepare,
    describe: () => ({
      kind: 'browser-model', model: BROWSER_MODEL, device: MODEL_OPTIONS.device, baseUrl: null,
    }),
    secrets: () => [],

    async complete({ meta, messages, tools = [] }) {
      const request = boundedText(messages.findLast(message => message.role === 'user')?.content);
      const results = messages.filter(message => message.role === 'tool').map(message => ({
        tool: message.name,
        result: boundedText(message.content, 900),
      }));

      if (tools.length && !results.length) {
        // These demo graphs declare their steps in order. Only the runtime can dispatch them.
        return { role: 'assistant', content: null, tool_calls: prepareTools(tools, request).map(({ name, args }) => ({
          id: `browser_call_${++callId}`,
          type: 'function',
          function: { name, arguments: JSON.stringify(args) },
        })) };
      }

      // The publisher's sample timetable and the page read are source records for the visit guide.
      if (meta.network === 'transit' && meta.agent === 'transit_desk') {
        return { role: 'assistant', content: boundedText(meta.instructions, 900) };
      }
      if (meta.agent === 'venue_desk') {
        return { role: 'assistant', content: results.find(({ tool }) => tool === 'action_read_venue')?.result ?? '' };
      }

      const observations = results.filter(({ tool, result }) =>
        (tool === 'venue_desk' || tool === 'peer_transit') && result && !result.startsWith('{')
      ).map(({ result }) => result);
      if (!observations.length) return { role: 'assistant', content: 'No visit details were available.' };

      const embed = await prepare();
      const vectors = await embed([request, ...observations], { pooling: 'mean', normalize: true });
      const [query, ...records] = vectors.tolist();
      vectors.dispose();
      const ranked = observations.map((result, index) => ({
        result,
        // The vectors have unit length, so their dot product is cosine similarity.
        score: records[index].reduce((sum, value, dimension) => sum + value * query[dimension], 0),
      })).sort((left, right) => right.score - left.score);
      return { role: 'assistant', content: ranked.map(({ result }) => result).join('\n\n') };
    },
  };
}
