import { AgentRuntime } from '../src/runtime.mjs';
import { mockRouter } from '../src/routers.mjs';
import { validateManifest } from '../src/validator.mjs';

const base = new URL('./', import.meta.url);
const element = id => document.getElementById(id);
const scenario = element('scenario');
const button = element('run');
const prompt = element('prompt');
const trace = element('trace');
const sampleRequest = 'Plan a visit using venue hours, admission, and transit.';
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
    handler: () => [
      element('venue-title').textContent,
      element('venue-hours').textContent,
      `${element('venue-admission').textContent} admission`,
      element('venue-stop').textContent,
    ].join(' · '),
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
  'network-loaded': event => ['Network loaded', `${event.name} · ${event.agents} agent${event.agents === 1 ? '' : 's'}`],
  'agent-start': event => ['Agent', event.agent],
  'consent': event => ['Consent', `${event.origin} · ${event.decision}`],
  'peer-invoke': event => ['Peer context', `Selected: ${event.privateContextForwarded.join(', ') || 'none'} · Withheld: ${event.privateContextWithheld.join(', ') || 'none'}`],
  'peer-router-ignored': event => ['Peer router ignored', event.origin],
  'confirmation': event => ['Write confirmation', `${event.action} · ${event.decision}`],
  'action-receipt': event => ['Local action', `${event.action} · ${event.status}`],
  'origin-denied': event => ['Origin blocked', `${event.origin} · no request sent`],
  'error': event => [event.code, event.message],
};

function appendTrace(event) {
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

scenario.addEventListener('change', () => {
  element('scenario-summary').textContent = scenarios[scenario.value];
});

async function initialize() {
  const response = await fetch(new URL('agent-manifest.json', base), { credentials: 'omit', redirect: 'error' });
  if (!response.ok) throw new Error('Public manifest unavailable.');
  const manifest = await response.json();
  if (!validateManifest(manifest).valid) throw new Error('Public manifest invalid.');

  element('run-form').addEventListener('submit', async event => {
    event.preventDefault();
    const selected = scenario.value;
    button.disabled = true;
    scenario.disabled = true;
    trace.replaceChildren();
    element('trace-empty').hidden = false;
    element('saved-visit').hidden = true;
    element('status').textContent = 'Running…';
    element('result').textContent = 'Waiting for the network…';

    const runtime = new AgentRuntime({
      fetch: window.fetch.bind(window),
      router: mockRouter({ model: manifest.llm_router.model }),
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

    try {
      const request = new URL(selected === 'budget' ? 'visit' : selected, base).href;
      const run = await runtime.run(request, sampleRequest, {
        slyData: sampleContext,
        limits: { timeoutMs: 45000, maxRemoteCalls: selected === 'budget' ? 2 : 12 },
      });
      showResult(run);
      const failed = !run.ok || run.errors.length > 0;
      element('status').textContent = failed ? 'Finished with blocked steps' : 'Finished';
    } catch (error) {
      element('result').textContent = error.message;
      element('status').textContent = 'The run could not complete';
    } finally {
      scenario.disabled = false;
      button.disabled = false;
    }
  });

  element('status').textContent = '';
  button.disabled = false;
}

initialize().catch(error => { element('status').textContent = error.message; });
