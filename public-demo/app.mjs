import { AgentRuntime } from '../src/runtime.mjs';
import { mockRouter } from '../src/routers.mjs';
import { browserRouter } from '../src/browser-router.mjs';
import { validateManifest } from '../src/validator.mjs';

const base = new URL('./', import.meta.url);
const element = id => document.getElementById(id);
const scenario = element('scenario');
const inference = element('inference');
const focus = element('visit-focus');
const button = element('run');
const prompt = element('prompt');
const trace = element('trace');
const sampleRequest = 'When is the museum open, and how much is admission?';
const sampleContext = { locale: 'en', private_note: 'Fictional note for the context-policy walkthrough' };
const scenarios = {
  visit: 'Ask for venue hours, admission, and transit.',
  denied: 'Attempt to resolve a peer outside the configured origins.',
  invalid: 'Try a network definition with a missing agent.',
  cycle: 'Detect a peer that refers back to itself.',
  budget: 'Stop after two artifact requests.',
};

function displayPrompt(title, detail, allowLabel) {
  element('prompt-title').textContent = title;
  element('prompt-detail').textContent = detail;
  element('prompt-allow').textContent = allowLabel;
  prompt.returnValue = 'deny';
  return new Promise(resolve => {
    prompt.addEventListener('close', () => resolve(prompt.returnValue === 'allow'), { once: true });
    prompt.showModal();
  });
}

const actions = [
  {
    name: 'read_venue',
    description: 'Read the opening hours, admission, and stop displayed on this page.',
    effect: 'read',
    schema: { type: 'object', properties: {} },
    handler: () => `${element('venue-title').textContent} is open ${element('venue-hours').textContent}. Admission is ${element('venue-admission').textContent.toLowerCase()}. The tram stop is ${element('venue-stop').textContent}.`,
  },
  {
    name: 'save_visit',
    description: 'Add the fictional venue to the plan in this tab.',
    effect: 'write',
    schema: { type: 'object', properties: {} },
    handler: () => {
      element('saved-visit').textContent = `Added to this tab’s plan: ${element('venue-title').textContent}.`;
      element('saved-visit').hidden = false;
      return 'Sample visit added to this tab. No reservation was made.';
    },
  },
];

const eventPreview = {
  'run-start': event => ['Inference', [event.router.kind, event.router.model, event.router.device].filter(Boolean).join(' · ')],
  'network-loaded': event => ['Network loaded', `${event.name} · ${event.agents} agent${event.agents === 1 ? '' : 's'}`],
  'agent-start': event => ['Agent', event.agent],
  'consent': event => ['Consent', `${event.origin} · ${event.decision}`],
  'peer-invoke': event => ['Peer context', `Selected: ${event.privateContextForwarded.join(', ') || 'none'} · Withheld: ${event.privateContextWithheld.join(', ') || 'none'}`],
  'peer-router-ignored': event => ['Peer router ignored', event.origin],
  'confirmation': event => ['Write confirmation', `${event.action} · ${event.decision}`],
  'action-receipt': event => ['Local action', `${event.action} · ${event.status}`],
  'tool-result': event => ['Tool result', event.result],
  'origin-denied': event => ['Origin blocked', `${event.origin} · no request sent`],
  'error': event => [event.code, event.message],
};

function appendTrace(event) {
  if (event.type === 'tool-result' && event.tool === 'peer_transit' && !event.result.startsWith('{')) {
    element('transit-source').textContent = event.result;
    element('transit-facts').hidden = false;
  }
  if (!Object.hasOwn(eventPreview, event.type)) return;
  const [label, detail] = eventPreview[event.type](event);
  const item = document.createElement('li');
  const title = document.createElement('strong');
  item.className = 'event';
  item.dataset.kind = event.type;
  title.textContent = label;
  item.append(title, document.createTextNode(detail));
  trace.append(item);
  element('trace-empty').hidden = true;
  trace.scrollTop = trace.scrollHeight;
}

function showResult(run) {
  const lines = run.ok ? [run.content] : [`${run.error.code}: ${run.error.message}`];
  if (run.ok && run.errors.length) {
    lines.push('', `Stopped steps: ${run.errors.filter(event => event.code).map(event => event.code).join(', ')}`);
  }
  element('result').textContent = lines.join('\n');
}

const localModel = browserRouter({
  onProgress: event => {
    if (event.status === 'progress_total' && Number.isFinite(event.progress)) {
      element('status').textContent = `Loading model… ${Math.floor(event.progress)}%`;
    }
  },
});

function updateInferenceOptions() {
  const visit = scenario.value === 'visit';
  inference.disabled = !visit;
  focus.disabled = !visit || inference.value !== 'model';
  element('focus-field').hidden = focus.disabled;
  element('scenario-summary').textContent = scenarios[scenario.value];
  element('inference-summary').textContent = !visit
    ? 'This diagnostic uses the simulator.'
    : inference.value === 'model'
      ? 'Uses a 23 MB model to rank the source details in this browser.'
      : 'Runs the same consent and validation checks with predictable responses. No model download.';
}

scenario.addEventListener('change', updateInferenceOptions);
inference.addEventListener('change', updateInferenceOptions);

async function initialize() {
  const response = await fetch(new URL('agent-manifest.json', base), { credentials: 'omit', redirect: 'error' });
  if (!response.ok) throw new Error('Public manifest unavailable.');
  const manifest = await response.json();
  if (!validateManifest(manifest).valid) throw new Error('Public manifest invalid.');

  element('run-form').addEventListener('submit', async event => {
    event.preventDefault();
    const selected = scenario.value;
    const useModel = selected === 'visit' && inference.value === 'model';
    const network = selected === 'budget' ? 'visit' : selected;
    const question = useModel ? focus.value.trim() || sampleRequest : sampleRequest;
    button.disabled = true;
    scenario.disabled = true;
    inference.disabled = true;
    focus.disabled = true;
    trace.replaceChildren();
    element('trace-empty').hidden = false;
    element('saved-visit').hidden = true;
    element('transit-facts').hidden = true;
    element('status').textContent = 'Running…';
    element('result').textContent = 'Waiting for the network…';
    element('result-title').textContent = useModel ? 'Visit details ranked for your question' : 'Simulator result';

    try {
      if (useModel) {
        element('status').textContent = 'Loading browser model…';
        await localModel.prepare();
      }
      element('status').textContent = useModel ? 'Running with local model…' : 'Running with simulator…';
      const runtime = new AgentRuntime({
        fetch: window.fetch.bind(window),
        router: useModel ? localModel : mockRouter(),
        siteOrigin: base.origin,
        peerPolicy: manifest.peer_policy,
        actions,
        onEvent: appendTrace,
        consent: async ({ origin, purpose }) => ({
          allow: await displayPrompt('Contact a peer origin?', `${origin}\n${purpose}`, 'Allow this run'),
          remember: true,
        }),
        confirm: ({ origin }) => displayPrompt(
          'Add this visit to the plan?',
          `Add ${element('venue-title').textContent} to the plan in this tab.\n${origin}`,
          'Add to plan',
        ),
      });
      const request = new URL(network, base).href;
      const run = await runtime.run(request, question, {
        slyData: sampleContext,
        limits: { timeoutMs: 90000, maxRemoteCalls: selected === 'budget' ? 2 : 12 },
      });
      showResult(run);
      const failed = !run.ok || run.errors.length > 0;
      element('status').textContent = failed ? 'Finished with blocked steps' : 'Finished';
    } catch (error) {
      element('result').textContent = error.message;
      element('status').textContent = 'The run could not complete';
    } finally {
      scenario.disabled = false;
      updateInferenceOptions();
      button.disabled = false;
    }
  });

  element('status').textContent = '';
  button.disabled = false;
}

initialize().catch(error => { element('status').textContent = error.message; });
