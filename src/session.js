import Papa from 'papaparse';
import {catalog} from './datasets.js';
import {ANSWER_BODY_MAX, ANSWER_TITLE_MAX} from './inquiry.js';

export const SESSION_FORMAT = 'netview-session';
export const SESSION_VERSION = 1;
export const SESSION_SLOT = 'netview.session.v1';
export const MAX_SESSION_BYTES = 12 * 1024 * 1024;
export const MAX_SESSION_ROWS = 10000;
export const RECIPE_FORMAT = 'netview-recipe';
export const MAX_RECIPE_BYTES = 1024 * 1024;
const MAX_TEXT = 16384;
const bytes = value => new TextEncoder().encode(value).byteLength;
const own = (value, key) => Object.hasOwn(value, key);
const fail = message => { throw new Error(message); };

function object(value, keys, name) {
  if (!value || typeof value !== 'object' || Array.isArray(value) ||
      ![Object.prototype, null].includes(Object.getPrototypeOf(value))) fail(`${name}: expected an object.`);
  if (Object.keys(value).some(key => !keys.includes(key))) fail(`${name}: unknown field.`);
  return value;
}

function text(value, name, max = MAX_TEXT, empty = true) {
  if (typeof value !== 'string' || value.length > max || (!empty && !value.trim()) ||
      /[\u0000-\u0008\u000b\u000c\u000e-\u001f\u007f]/.test(value)) fail(`${name}: invalid text.`);
  return value;
}

function list(value, name, max = MAX_SESSION_ROWS) {
  if (!Array.isArray(value) || value.length > max) fail(`${name}: too many or invalid entries.`);
  return value;
}

function boolean(value, name) {
  if (typeof value !== 'boolean') fail(`${name}: expected true or false.`);
  return value;
}

function number(value, name, limit = 1e9) {
  if (typeof value !== 'number' || !Number.isFinite(value) || Math.abs(value) > limit) fail(`${name}: invalid number.`);
  return value;
}

function row(value) {
  if (!Number.isSafeInteger(value) || value < 1 || value > 1e9) fail('CSV record: invalid number.');
  return value;
}

function attrs(value = {}) {
  if (!value || typeof value !== 'object' || Array.isArray(value) ||
      ![Object.prototype, null].includes(Object.getPrototypeOf(value))) fail('Attributes: expected an object.');
  const entries = Object.entries(value);
  if (entries.length > 100) fail('Attributes: at most 100 fields.');
  return Object.fromEntries(entries.map(([key, value]) => {
    text(key, 'Attribute name', 256, false);
    if (typeof value === 'string') text(value, 'Attribute');
    else if (typeof value === 'number') number(value, 'Attribute', Number.MAX_VALUE);
    else if (value !== null && typeof value !== 'boolean') fail('Attributes must be scalar values.');
    return [key, value];
  }));
}

function validatePlan(value) {
  object(value, ['op', 'yearFilter'], 'Answer plan');
  if (!['neighbors', 'incoming', 'outgoing', 'relations', 'twohop', 'attributes', 'unsupported'].includes(value.op)) fail('Invalid answer operation.');
  const plan = {op: value.op};
  if (own(value, 'yearFilter')) {
    const filter = object(value.yearFilter, ['target', 'operator', 'year'], 'Year filter');
    if (!['neighbors', 'incoming', 'outgoing'].includes(value.op) || !['peer', 'edge'].includes(filter.target) ||
        !['gte', 'gt', 'lte', 'lt', 'eq'].includes(filter.operator) || !Number.isInteger(filter.year) ||
        filter.year < 1000 || filter.year > 2999) fail('Invalid answer year filter.');
    plan.yearFilter = {target: filter.target, operator: filter.operator, year: filter.year};
  }
  return plan;
}

// Rebuild only known fields. Neither renderer properties nor executable markup are restored.
export function validateGraph(value) {
  object(value, ['name', 'directed', 'nodes', 'edges'], 'Graph');
  const ids = new Set();
  const nodes = list(value.nodes, 'Nodes').map(value => {
    object(value, ['id', 'label', 'type', 'attrs', 'row', 'rowSource'], 'Node');
    const id = text(value.id, 'Node ID', 1024, false);
    if (ids.has(id)) fail('Duplicate node ID.');
    ids.add(id);
    if (own(value, 'rowSource') && !['nodes', 'edges'].includes(value.rowSource)) fail('Invalid node row source.');
    return {id, label: text(value.label, 'Node label'), type: text(value.type, 'Node type', 1024),
      attrs: attrs(value.attrs), ...(own(value, 'row') ? {row: row(value.row)} : {}),
      ...(own(value, 'rowSource') ? {rowSource: value.rowSource} : {})};
  });
  if (!nodes.length) fail('Graph needs at least one node.');
  const edgeIds = new Set();
  const edges = list(value.edges, 'Edges').map(value => {
    object(value, ['id', 'source', 'target', 'relation', 'weight', 'year', 'time', 'directed', 'attrs', 'row'], 'Edge');
    const source = text(value.source, 'Edge source', 1024, false);
    const target = text(value.target, 'Edge target', 1024, false);
    if (!ids.has(source) || !ids.has(target)) fail('Edge endpoint is not in the graph.');
    const edge = {source, target, relation: text(value.relation, 'Relationship')};
    if (own(value, 'id')) {
      edge.id = text(value.id, 'Edge ID', 1024, false);
      if (edgeIds.has(edge.id)) fail('Duplicate edge ID.');
      edgeIds.add(edge.id);
    }
    if (own(value, 'row')) edge.row = row(value.row);
    if (own(value, 'weight')) edge.weight = number(value.weight, 'Weight', Number.MAX_VALUE);
    if (own(value, 'year')) {
      if (!Number.isSafeInteger(value.year)) fail('Year must be a safe integer.');
      edge.year = value.year;
    }
    if (own(value, 'time')) edge.time = text(value.time, 'Time');
    if (own(value, 'directed')) edge.directed = boolean(value.directed, 'Edge directed');
    if (own(value, 'attrs')) edge.attrs = attrs(value.attrs);
    return edge;
  });
  return {name: text(value.name, 'Graph name', 1024, false), directed: boolean(value.directed, 'Directed'), nodes, edges};
}

function validateView(value, graph) {
  object(value, ['path', 'scope', 'mode', 'frozen', 'labels', 'expanded', 'answers', 'layout', 'relation', 'aiAllowed', 'history'], 'View');
  const ids = new Set(graph.nodes.map(node => node.id));
  const id = value => {
    text(value, 'View node ID', 1024, false);
    if (!ids.has(value)) fail('View node is not in the graph.');
    return value;
  };
  const uniqueIds = (value, name) => {
    const result = list(value, name).map(id);
    if (new Set(result).size !== result.length) fail(`${name}: duplicate node.`);
    return result;
  };
  const path = list(value.path, 'Path', 1000).map(id);
  if (!path.length) fail('Path must contain a selected node.');
  if (!['all', 'ego'].includes(value.scope)) fail('Invalid scope.');
  if (!['force', 'circle', 'columns'].includes(value.mode)) fail('Invalid layout mode.');
  const rows = new Set(graph.edges.flatMap(edge => own(edge, 'row') ? [edge.row] : []));
  const seenAnswers = new Set();
  const answers = list(value.answers ?? [], 'Answers', 500).map(pair => {
    if (!Array.isArray(pair) || pair.length !== 2) fail('Invalid saved answer.');
    const key = id(pair[0]);
    if (seenAnswers.has(key)) fail('Duplicate saved answer.');
    seenAnswers.add(key);
    const answer = object(pair[1], ['q', 'title', 'body', 'refs', 'rowIds', 'plan'], 'Answer');
    const rowIds = list(answer.rowIds ?? [], 'Answer records', 1000).map(value => {
      row(value);
      if (!rows.has(value)) fail('Answer record is not in the graph.');
      return value;
    });
    return [key, {q: text(answer.q, 'Question', 400), title: text(answer.title, 'Answer title', ANSWER_TITLE_MAX),
      body: text(answer.body, 'Answer body', ANSWER_BODY_MAX), refs: list(answer.refs, 'Answer references', 1000)
        .map(value => text(value, 'Answer reference', 2048)), rowIds,
      ...(own(answer, 'plan') ? {plan: validatePlan(answer.plan)} : {})}];
  });
  let layout = null;
  if (value.layout != null) {
    const saved = object(value.layout, ['version', 'nodes', 'camera'], 'Layout');
    if (saved.version !== 1) fail('Unsupported layout version.');
    const seen = new Set();
    const nodes = list(saved.nodes, 'Positions').map(value => {
      object(value, ['id', 'x', 'y', 'pinned', 'forceX', 'forceY'], 'Position');
      const key = id(value.id);
      if (seen.has(key)) fail('Positions: duplicate node.');
      seen.add(key);
      const node = {id: key, x: number(value.x, 'Position x', 1e6), y: number(value.y, 'Position y', 1e6),
        pinned: boolean(value.pinned, 'Pinned')};
      if (own(value, 'forceX') || own(value, 'forceY')) {
        node.forceX = number(value.forceX, 'Force x', 1e6);
        node.forceY = number(value.forceY, 'Force y', 1e6);
      }
      return node;
    });
    layout = {version: 1, nodes, camera: validateCamera(saved.camera)};
  }
  // One entry per earlier step of the path (null when that step's view is unknown), so Back
  // behaves the same before and after a save.
  const history = own(value, 'history') ? list(value.history, 'History', Math.max(0, path.length - 1)).map(entry => {
    if (entry === null) return null;
    object(entry, ['scope', 'mode', 'frozen', 'labels', 'expanded', 'relation', 'camera'], 'History entry');
    if (!['all', 'ego'].includes(entry.scope)) fail('Invalid history scope.');
    if (!['force', 'circle', 'columns'].includes(entry.mode)) fail('Invalid history layout mode.');
    return {scope: entry.scope, mode: entry.mode, frozen: boolean(entry.frozen, 'History frozen'), labels: boolean(entry.labels, 'History labels'),
      expanded: uniqueIds(entry.expanded, 'History expanded nodes'), relation: text(entry.relation, 'History relationship filter'),
      camera: validateCamera(entry.camera)};
  }) : null;
  return {path, scope: value.scope, mode: value.mode, frozen: boolean(value.frozen, 'Frozen'),
    labels: boolean(value.labels, 'Labels'), expanded: uniqueIds(value.expanded ?? [], 'Expanded nodes'), answers, layout,
    ...(own(value, 'relation') ? {relation: text(value.relation, 'Relationship filter')} : {}),
    ...(own(value, 'aiAllowed') ? {aiAllowed: boolean(value.aiAllowed, 'AI allowed')} : {}),
    ...(history ? {history} : {})};
}

function validateCamera(value) {
  if (value == null) return null;
  const camera = object(value, ['x', 'y', 'k'], 'Camera');
  if (number(camera.k, 'Camera zoom', 1000) < 0.01) fail('Invalid camera zoom.');
  return {x: number(camera.x, 'Camera x', 1e6), y: number(camera.y, 'Camera y', 1e6), k: camera.k};
}

export function createSession(graph, view) {
  const safeGraph = validateGraph(graph);
  const session = {format: SESSION_FORMAT, version: SESSION_VERSION, graph: safeGraph, view: validateView(view, safeGraph), sourceKey: canonicalSourceKey(safeGraph)};
  if (bytes(JSON.stringify(session)) > MAX_SESSION_BYTES) fail('Replay must be 12 MiB or smaller.');
  return session;
}

export function stringifySession(graph, view) {
  return JSON.stringify(createSession(graph, view));
}

export function parseSession(source) {
  if (typeof source !== 'string' || source.length > MAX_SESSION_BYTES || bytes(source) > MAX_SESSION_BYTES) {
    fail('Replay must be text, 12 MiB or smaller.');
  }
  let value;
  try { value = JSON.parse(source); } catch { fail('Replay is not valid JSON.'); }
  if (value?.format === RECIPE_FORMAT) throw new RecipeError('recipe');
  object(value, ['format', 'version', 'graph', 'view', 'sourceKey'], 'Replay');
  if (value.format !== SESSION_FORMAT || value.version !== SESSION_VERSION) fail('Unsupported replay format or version.');
  if (value.sourceKey != null) text(value.sourceKey, 'Source key', 128, false);
  return createSession(value.graph, value.view);
}

function stable(value) {
  if (Array.isArray(value)) return `[${value.map(stable).join(',')}]`;
  if (value && typeof value === 'object') return `{${Object.keys(value).sort().map(key => `${JSON.stringify(key)}:${stable(value[key])}`).join(',')}}`;
  return JSON.stringify(value);
}

// Public-source identity is derived from all graph data, never from imported claims.
export function canonicalSourceKey(graph) {
  const safe = validateGraph(graph);
  const candidates = catalog.filter(entry => entry.graph.nodes.length === safe.nodes.length && entry.graph.edges.length === safe.edges.length && entry.graph.name === safe.name);
  if (!candidates.length) return null;
  const source = stable(safe);
  return candidates.find(entry => stable(validateGraph(entry.graph)) === source)?.key ?? null;
}

export class RecipeError extends Error {
  constructor(code) {
    const messages = {
      mismatch: 'This recipe does not match the open graph or an exact built-in dataset.',
      crypto: 'SHA-256 requires WebCrypto in a secure browser context.',
      invalid: 'Invalid graph-omitted recipe.',
      size: 'Graph-omitted recipe must be 1 MiB or smaller.',
      recipe: 'Use the graph-omitted recipe loader for this file.',
    };
    super(messages[code] ?? messages.invalid);
    this.name = 'RecipeError';
    this.code = code;
  }
}

export async function graphFingerprint(graph) {
  const source = stable(validateGraph(graph));
  if (bytes(source) > MAX_SESSION_BYTES) fail('Graph must be 12 MiB or smaller.');
  if (!globalThis.crypto?.subtle) throw new RecipeError('crypto');
  let digest;
  try { digest = await globalThis.crypto.subtle.digest('SHA-256', new TextEncoder().encode(source)); }
  catch { throw new RecipeError('crypto'); }
  return [...new Uint8Array(digest)].map(value => value.toString(16).padStart(2, '0')).join('');
}

const recipeKeys = ['path', 'scope', 'mode', 'frozen', 'labels', 'expanded'];

function recipeView(value, graph) {
  object(value, recipeKeys, 'Recipe view');
  return validateView({...value, answers: [], layout: null, relation: '', aiAllowed: false}, graph);
}

export async function createRecipe(graph, view) {
  const safeGraph = validateGraph(graph);
  const subset = Object.fromEntries(recipeKeys.map(key => [key, view[key] ?? (key === 'expanded' ? [] : undefined)]));
  const safeView = recipeView(subset, safeGraph);
  const recipe = {format: RECIPE_FORMAT, version: 1,
    fingerprint: {algorithm: 'SHA-256', value: await graphFingerprint(safeGraph)},
    sourceKey: canonicalSourceKey(safeGraph), view: Object.fromEntries(recipeKeys.map(key => [key, safeView[key]]))};
  if (bytes(JSON.stringify(recipe)) > MAX_RECIPE_BYTES) throw new RecipeError('size');
  return recipe;
}

export async function stringifyRecipe(graph, view) {
  return JSON.stringify(await createRecipe(graph, view));
}

// The file supplies neither data nor authority to fetch data. Verify a local candidate first.
export async function parseRecipe(source, currentGraph = null) {
  if (typeof source !== 'string' || source.length > MAX_RECIPE_BYTES || bytes(source) > MAX_RECIPE_BYTES) throw new RecipeError('size');
  let value;
  try { value = JSON.parse(source); } catch { throw new RecipeError('invalid'); }
  if (value?.format !== RECIPE_FORMAT || value.version !== 1) throw new RecipeError('invalid');
  object(value, ['format', 'version', 'fingerprint', 'sourceKey', 'view'], 'Recipe');
  const fingerprint = object(value.fingerprint, ['algorithm', 'value'], 'Fingerprint');
  if (fingerprint.algorithm !== 'SHA-256' || typeof fingerprint.value !== 'string' || !/^[a-f0-9]{64}$/.test(fingerprint.value)) throw new RecipeError('invalid');
  if (value.sourceKey != null) text(value.sourceKey, 'Source key', 128, false);
  let graph = currentGraph == null ? null : validateGraph(currentGraph);
  if (!graph || await graphFingerprint(graph) !== fingerprint.value) {
    const entry = catalog.find(entry => entry.key === value.sourceKey);
    // Built-ins whose display data changed keep accepting recipes made from the earlier version.
    const known = entry ? [entry.graph, ...(entry.legacyGraphs ?? [])] : [];
    let match = false;
    for (const candidate of known) if (await graphFingerprint(candidate) === fingerprint.value) { match = true; break; }
    graph = match ? validateGraph(entry.graph) : null;
  }
  if (!graph) throw new RecipeError('mismatch');
  return {graph, view: recipeView(value.view, graph), sourceKey: canonicalSourceKey(graph)};
}

export async function readRecipeFile(file, currentGraph) {
  if (!file || file.size > MAX_RECIPE_BYTES) throw new RecipeError('size');
  return parseRecipe(await file.text(), currentGraph);
}

export async function readSessionFile(file) {
  if (!file || file.size > MAX_SESSION_BYTES) fail('Replay must be 12 MiB or smaller.');
  return parseSession(await file.text());
}

export function saveSession(storage, graph, view) {
  const source = stringifySession(graph, view);
  storage.setItem(SESSION_SLOT, source);
}

export function loadSession(storage) {
  const source = storage.getItem(SESSION_SLOT);
  if (source === null) fail('No replay is saved in this browser.');
  return parseSession(source);
}

export function clearSession(storage) { storage.removeItem(SESSION_SLOT); }

// Quote every cell and neutralize spreadsheet formulas, including leading whitespace/control bypasses.
export function safeCsvCell(value) {
  const source = value == null ? '' : String(value);
  return /^[\s\u0000-\u001f\u007f]*[=+\-@]/u.test(source) || /^[\t\r\n]/.test(source) ? `'${source}` : source;
}

export function graphCsv(graph, kind) {
  const safe = validateGraph(graph);
  if (!['nodes', 'edges'].includes(kind)) fail('Invalid CSV kind.');
  const records = safe[kind];
  const core = kind === 'nodes' ? ['id', 'label', 'type', 'row', 'rowSource'] : ['id', 'source', 'target', 'relation', 'weight', 'year', 'time', 'directed', 'row'];
  const keys = [...new Set(records.flatMap(record => Object.keys(record.attrs ?? {})))].sort();
  if (keys.length > 100) fail('CSV export supports at most 100 distinct attribute columns.');
  const data = [core.concat(keys.map(key => `attrs.${key}`)), ...records.map(record =>
    core.map(key => record[key] ?? '').concat(keys.map(key => (record.attrs && own(record.attrs, key) ? record.attrs[key] : null) ?? '')))];
  const source = '\ufeff' + Papa.unparse(data.map(record => record.map(safeCsvCell)), {quotes: true, newline: '\r\n'});
  if (bytes(source) > MAX_SESSION_BYTES * 2) fail('CSV export is too large.');
  return source;
}

export function visibleCanvas(root = document) {
  return [...root.querySelectorAll('.plot canvas')].find(canvas => {
    const bounds = canvas.getBoundingClientRect();
    const style = getComputedStyle(canvas);
    return !canvas.closest('[hidden], [aria-hidden="true"]') && canvas.width > 0 && canvas.height > 0 &&
      bounds.width > 0 && bounds.height > 0 && style.visibility !== 'hidden' && style.display !== 'none' && style.opacity !== '0';
  }) ?? null;
}

export function canvasPng(canvas, background = '') {
  if (!canvas || canvas.width <= 0 || canvas.height <= 0) return Promise.reject(new Error('Open the graph view before exporting PNG.'));
  if (canvas.width * canvas.height > 32 * 1024 * 1024) return Promise.reject(new Error('Canvas is too large to export.'));
  return new Promise((resolve, reject) => {
    try {
      // The live canvas is transparent; flatten it onto the themed background when one is given.
      if (background) {
        const flat = canvas.ownerDocument.createElement('canvas');
        flat.width = canvas.width; flat.height = canvas.height;
        const ctx = flat.getContext('2d');
        ctx.fillStyle = background; ctx.fillRect(0, 0, flat.width, flat.height);
        ctx.drawImage(canvas, 0, 0);
        canvas = flat;
      }
      canvas.toBlob(blob => blob ? resolve(blob) : reject(new Error('PNG export failed.')), 'image/png');
    } catch { reject(new Error('The visible canvas cannot be exported.')); }
  });
}

export function downloadBlob(blob, filename) {
  const url = URL.createObjectURL(blob);
  const link = document.createElement('a');
  link.href = url;
  link.download = filename;
  link.hidden = true;
  document.body.append(link);
  try { link.click(); } finally {
    link.remove();
    setTimeout(() => URL.revokeObjectURL(url), 1000);
  }
}
