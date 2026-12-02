// Validator for agent-manifest.json, resolved network definitions and links.json
// (Worldwide Agentic Web MVP Profile 0.3). Pure functions, no I/O, browser-safe.
// Field names the spec leaves open are listed in docs/SPEC_NOTES.md ("assumptions").

const NAME_RE = /^[A-Za-z0-9_.-]{1,64}$/;
const SECRET_KEY_RE = /^(api[_-]?key|apikey|authorization|secret|client_secret|password|bearer|access_token)$/i;
const EXEC_KEYS = ['class', 'command', 'module', 'coded_tool', 'code', 'script'];
const LOOPBACK = new Set(['localhost', '127.0.0.1', '[::1]']);

export const isObj = (x) => x !== null && typeof x === 'object' && !Array.isArray(x);
export const isLoopbackHost = (h) => LOOPBACK.has(h) || h.endsWith('.localhost');

/** Returns an error code or null. HTTPS required, loopback HTTP allowed (spec 3.2 / 3.3). */
export function urlProblem(value) {
  let u;
  try { u = new URL(value); } catch { return 'invalid-url'; }
  if (u.protocol === 'https:') return null;
  if (u.protocol === 'http:') return isLoopbackHost(u.hostname) ? null : 'insecure-url';
  return 'invalid-url';
}

const hasScheme = (s) => /^[a-z][a-z0-9+.-]*:/i.test(s);

function report() {
  const errors = [];
  const warnings = [];
  return {
    errors,
    warnings,
    err: (code, path, message) => errors.push({ code, path, message }),
    warn: (code, path, message) => warnings.push({ code, path, message }),
    done: () => ({ valid: errors.length === 0, errors, warnings }),
  };
}

function scanSecrets(value, path, r) {
  if (Array.isArray(value)) return value.forEach((v, i) => scanSecrets(v, `${path}[${i}]`, r));
  if (!isObj(value)) return;
  for (const [k, v] of Object.entries(value)) {
    if (SECRET_KEY_RE.test(k)) r.err('secret-in-artifact', `${path}.${k}`, `Credential-like field "${k}" must never appear in a published artifact`);
    scanSecrets(v, `${path}.${k}`, r);
  }
}

/** Validate agent-manifest.json. */
export function validateManifest(m) {
  const r = report();
  if (!isObj(m)) { r.err('invalid-type', '$', 'Manifest must be a JSON object'); return r.done(); }
  scanSecrets(m, '$', r);

  if (!Array.isArray(m.networks) || m.networks.length === 0) {
    r.err('missing-networks', '$.networks', 'Manifest must list one or more networks');
  } else {
    const seen = new Set();
    m.networks.forEach((n, i) => {
      const p = `$.networks[${i}]`;
      if (!isObj(n)) return r.err('invalid-type', p, 'Network entry must be an object');
      if (typeof n.name !== 'string' || !NAME_RE.test(n.name)) r.err('invalid-name', `${p}.name`, 'name must match [A-Za-z0-9_.-]{1,64} (it is the last URL path component)');
      else if (seen.has(n.name)) r.err('duplicate-network', `${p}.name`, `Duplicate network name "${n.name}"`);
      else seen.add(n.name);
      if (typeof n.front_man !== 'string' || !n.front_man) r.err('missing-front-man', `${p}.front_man`, 'front_man (front agent name) is required');
      if (typeof n.hocon !== 'string' || !n.hocon) r.err('missing-hocon', `${p}.hocon`, 'hocon (network definition location) is required');
      else if (hasScheme(n.hocon)) {
        const prob = urlProblem(n.hocon);
        if (prob) r.err(prob, `${p}.hocon`, prob === 'insecure-url' ? 'Absolute hocon URL must be HTTPS (loopback HTTP allowed for development)' : 'hocon must be a relative path or an http(s) URL');
      }
    });
  }

  if (m.llm_router !== undefined) {
    const lr = m.llm_router;
    if (!isObj(lr)) r.err('invalid-router', '$.llm_router', 'llm_router must be an object');
    else {
      if (lr.base_url !== undefined) {
        const prob = typeof lr.base_url === 'string' ? urlProblem(lr.base_url) : 'invalid-url';
        if (prob) r.err(prob, '$.llm_router.base_url', 'Router base_url must be an HTTPS URL (loopback HTTP allowed)');
      }
      if (lr.model !== undefined && typeof lr.model !== 'string') r.err('invalid-router', '$.llm_router.model', 'model must be a string');
      if (lr.byok !== undefined && typeof lr.byok !== 'boolean') r.err('invalid-router', '$.llm_router.byok', 'byok must be a boolean');
    }
  }

  if (m.peer_policy !== undefined) {
    const pp = m.peer_policy;
    if (!isObj(pp)) r.err('invalid-peer-policy', '$.peer_policy', 'peer_policy must be an object');
    else if (pp.allowed_origins !== undefined) {
      if (!Array.isArray(pp.allowed_origins)) r.err('invalid-peer-policy', '$.peer_policy.allowed_origins', 'allowed_origins must be an array of origins');
      else pp.allowed_origins.forEach((o, i) => {
        let ok = false;
        try { ok = typeof o === 'string' && new URL(o).origin === o && !urlProblem(o); } catch { /* invalid */ }
        if (!ok) r.err('invalid-origin', `$.peer_policy.allowed_origins[${i}]`, `"${o}" is not a valid origin (e.g. https://peer.example)`);
      });
    }
  }
  return r.done();
}

/** Classify a tool reference found in an agent's `tools` list. */
export function classifyRef(ref, localNames) {
  if (typeof ref === 'string') {
    if (localNames.has(ref)) return { kind: 'agent', name: ref };
    if (/^https?:\/\//i.test(ref)) return { kind: 'peer', url: ref };
    if (NAME_RE.test(ref)) return { kind: 'symbolic', name: ref };
    return { kind: 'invalid' };
  }
  if (isObj(ref) && typeof ref.url === 'string') {
    if (ref.tools !== undefined && !(Array.isArray(ref.tools) && ref.tools.every((t) => typeof t === 'string'))) return { kind: 'invalid' };
    return { kind: 'mcp', url: ref.url, tools: ref.tools };
  }
  if (isObj(ref) && typeof ref.action === 'string' && ref.action) return { kind: 'action', name: ref.action };
  return { kind: 'invalid' };
}

function checkAllow(allow, path, r) {
  if (allow === undefined) return;
  if (!isObj(allow)) return r.err('invalid-allow', path, 'allow must be an object');
  for (const dir of ['to_downstream', 'from_downstream']) {
    const d = allow[dir];
    if (d === undefined) continue;
    const p = `${path}.${dir}`;
    if (!isObj(d)) { r.err('invalid-allow', p, `${dir} must be an object`); continue; }
    const sd = d.sly_data;
    if (sd === undefined) continue;
    const fields = (arr, ap) => {
      if (!Array.isArray(arr)) return r.err('invalid-allow', ap, 'sly_data allow list must be an array of field names');
      arr.forEach((f, i) => {
        if (f === '*') r.err('private-context-wildcard', `${ap}[${i}]`, 'Private context is deny-by-default: wildcards are not allowed, name each field');
        else if (typeof f !== 'string' || !f) r.err('invalid-allow', `${ap}[${i}]`, 'field names must be non-empty strings');
      });
    };
    if (sd === true) r.err('private-context-wildcard', `${p}.sly_data`, 'sly_data: true would allow everything; name each field');
    else if (Array.isArray(sd)) fields(sd, `${p}.sly_data`);
    else if (isObj(sd)) {
      for (const [dest, list] of Object.entries(sd)) {
        if (dest === '*') r.err('private-context-wildcard', `${p}.sly_data.*`, 'Bind permissions to a named destination, not "*"');
        else fields(list, `${p}.sly_data.${dest}`);
      }
    } else r.err('invalid-allow', `${p}.sly_data`, 'sly_data must be an array of fields or an object keyed by destination');
  }
}

/**
 * Validate a resolved network definition (JSON form of a Neuro SAN HOCON network).
 * opts.frontMan: name of the front agent declared in the manifest.
 * opts.externalNames: symbolic peer names resolvable through links.json.
 */
export function validateNetwork(n, opts = {}) {
  const r = report();
  const externalNames = new Set(opts.externalNames ?? []);
  if (!isObj(n)) { r.err('invalid-type', '$', 'Network definition must be a JSON object'); return r.done(); }
  scanSecrets(n, '$', r);

  if (!isObj(n.metadata) || typeof n.metadata.description !== 'string' || !n.metadata.description.trim()) {
    r.err('missing-description', '$.metadata.description', 'A short network description is required');
  }
  if (!Array.isArray(n.tools) || n.tools.length === 0) {
    r.err('missing-agents', '$.tools', 'Network must define at least one agent in "tools"');
    return r.done();
  }

  const names = new Set();
  n.tools.forEach((a, i) => {
    const p = `$.tools[${i}]`;
    if (!isObj(a)) return r.err('invalid-type', p, 'Agent definition must be an object');
    if (typeof a.name !== 'string' || !NAME_RE.test(a.name)) r.err('invalid-name', `${p}.name`, 'Agent name must match [A-Za-z0-9_.-]{1,64}');
    else if (names.has(a.name)) r.err('duplicate-agent', `${p}.name`, `Duplicate agent name "${a.name}"`);
    else names.add(a.name);
  });

  const edges = new Map();
  n.tools.forEach((a, i) => {
    const p = `$.tools[${i}]`;
    if (!isObj(a)) return;
    for (const k of EXEC_KEYS) {
      if (a[k] !== undefined) r.err('unsupported-executable', `${p}.${k}`, `Executable definition "${k}" is outside the portable data profile and is rejected before any model call`);
    }
    if (!isObj(a.function) || typeof a.function.description !== 'string' || !a.function.description.trim()) {
      r.err('missing-function-description', `${p}.function.description`, 'Each agent needs a function description');
    } else if (a.function.parameters !== undefined) {
      const ps = a.function.parameters;
      if (!isObj(ps) || ps.type !== 'object') r.err('invalid-schema', `${p}.function.parameters`, 'Invocation schema must be a JSON Schema object with type "object"');
    }
    if (typeof a.instructions !== 'string' || !a.instructions.trim()) {
      r.err('missing-instructions', `${p}.instructions`, 'Agents that use an LLM need instructions');
    }
    checkAllow(a.allow, `${p}.allow`, r);

    const out = [];
    if (a.tools !== undefined && !Array.isArray(a.tools)) r.err('invalid-tools', `${p}.tools`, 'tools must be an array');
    (Array.isArray(a.tools) ? a.tools : []).forEach((ref, j) => {
      const rp = `${p}.tools[${j}]`;
      const c = classifyRef(ref, names);
      if (c.kind === 'agent') out.push(c.name);
      else if (c.kind === 'symbolic' && !externalNames.has(c.name)) r.err('missing-agent', rp, `"${c.name}" is neither an agent of this network nor a named peer link`);
      else if (c.kind === 'peer' || c.kind === 'mcp') {
        const prob = urlProblem(c.url);
        if (prob) r.err(prob, rp, prob === 'insecure-url' ? 'External URLs must be HTTPS (loopback HTTP allowed for development)' : 'Invalid URL');
      } else if (c.kind === 'invalid') r.err('invalid-tool-ref', rp, 'Tool reference must be an agent name, a peer-network URL/link name, {url,tools} (MCP) or {action}');
    });
    if (typeof a.name === 'string') edges.set(a.name, out);
  });

  if (typeof opts.frontMan === 'string' && !names.has(opts.frontMan)) {
    r.err('invalid-front-agent', '$', `Front agent "${opts.frontMan}" is not defined in the network`);
  }

  // Composition cycle among local agents.
  const state = new Map();
  const stack = [];
  let cycle = null;
  const dfs = (u) => {
    if (cycle) return;
    state.set(u, 1); stack.push(u);
    for (const v of edges.get(u) ?? []) {
      if (state.get(v) === 1) { cycle = [...stack.slice(stack.indexOf(v)), v]; return; }
      if (!state.has(v)) dfs(v);
      if (cycle) return;
    }
    stack.pop(); state.set(u, 2);
  };
  for (const u of edges.keys()) if (!state.has(u) && !cycle) dfs(u);
  if (cycle) r.err('composition-cycle', '$.tools', `Composition cycle: ${cycle.join(' -> ')}`);

  if (typeof opts.frontMan === 'string' && names.has(opts.frontMan)) {
    const seen = new Set([opts.frontMan]);
    const todo = [opts.frontMan];
    while (todo.length) for (const v of edges.get(todo.pop()) ?? []) if (!seen.has(v)) { seen.add(v); todo.push(v); }
    for (const nm of names) if (!seen.has(nm)) r.warn('unreachable-agent', '$.tools', `Agent "${nm}" is not reachable from the front agent`);
  }
  return r.done();
}

/** Validate links.json (peer-network link map). */
export function validateLinks(l) {
  const r = report();
  if (!isObj(l)) { r.err('invalid-type', '$', 'links.json must be an object'); return r.done(); }
  if (l.version !== 1) r.err('invalid-version', '$.version', 'links.json version must be 1');
  if (!isObj(l.networks)) r.err('invalid-links', '$.networks', 'networks must be an object keyed by local network name');
  else for (const [net, map] of Object.entries(l.networks)) {
    if (!isObj(map)) { r.err('invalid-links', `$.networks.${net}`, 'must map symbolic names to URLs'); continue; }
    for (const [sym, url] of Object.entries(map)) {
      const prob = typeof url === 'string' ? urlProblem(url) : 'invalid-url';
      if (prob) r.err(prob, `$.networks.${net}.${sym}`, 'Link target must be an HTTPS URL (loopback HTTP allowed)');
    }
  }
  return r.done();
}

/** Minimal JSON Schema subset used to validate tool arguments before dispatch. */
export function validateArgs(schema, args) {
  const errs = [];
  if (!isObj(schema)) return errs;
  if (!isObj(args)) return ['arguments must be an object'];
  const props = isObj(schema.properties) ? schema.properties : {};
  for (const req of schema.required ?? []) if (!(req in args)) errs.push(`missing required argument "${req}"`);
  for (const [k, v] of Object.entries(args)) {
    const ps = props[k];
    if (!ps) { if (schema.additionalProperties === false) errs.push(`unexpected argument "${k}"`); continue; }
    const t = ps.type;
    const okType = t === undefined || (t === 'integer' ? Number.isInteger(v) : t === 'number' ? typeof v === 'number' && Number.isFinite(v) : t === 'array' ? Array.isArray(v) : t === 'object' ? isObj(v) : typeof v === t);
    if (!okType) errs.push(`argument "${k}" must be of type ${t}`);
    if (Array.isArray(ps.enum) && !ps.enum.includes(v)) errs.push(`argument "${k}" must be one of ${ps.enum.join(', ')}`);
  }
  return errs;
}
