import Papa from 'papaparse';

export const MAX_CSV_BYTES = 5 * 1024 * 1024;
export const MAX_CSV_ROWS = 10000;
export const MAX_CSV_COLUMNS = 100;

const aliases = {
  id: ['id', 'node_id', 'node', 'identifier'],
  label: ['label', 'name', 'title'],
  type: ['type', 'category', 'group'],
  source: ['source', 'from', 'source_id'],
  target: ['target', 'to', 'target_id'],
  relation: ['relation', 'relationship', 'edge_type', 'label'],
};

export class ImportError extends Error {
  constructor(issues) {
    super(issues.join('\n'));
    this.name = 'ImportError';
    this.issues = issues;
  }
}

function fail(message) {
  throw new ImportError([message]);
}

// Record numbers include the header and blank records, not physical text lines.
export function parseCsv(text) {
  if (typeof text !== 'string') fail('CSV contents must be text.');
  if (new TextEncoder().encode(text).byteLength > MAX_CSV_BYTES) {
    fail('Each CSV file must be 5 MiB or smaller.');
  }
  if (!text.trim()) fail('The CSV file is empty.');

  const parsed = Papa.parse(text, { skipEmptyLines: false, dynamicTyping: false });
  const errors = parsed.errors.filter((error) => error.code !== 'UndetectableDelimiter');
  if (errors.length) {
    throw new ImportError(errors.slice(0, 20).map((error) =>
      `CSV record ${(error.row ?? 0) + 1}: ${error.message}`));
  }

  const [header, ...records] = parsed.data;
  const columns = header.map((column) => column.trim());
  if (columns.length > MAX_CSV_COLUMNS) fail('CSV files may have at most 100 columns.');
  if (columns.some((column) => !column)) fail('Every CSV column needs a header.');
  if (new Set(columns).size !== columns.length) fail('CSV column headers must be unique.');

  const rows = [];
  for (let index = 0; index < records.length; index += 1) {
    const record = records[index];
    if (record.every((value) => !value.trim())) continue;
    const row = index + 2;
    if (record.length !== columns.length) {
      fail(`CSV record ${row}: expected ${columns.length} fields, found ${record.length}.`);
    }
    if (rows.length >= MAX_CSV_ROWS) fail('Each CSV file may have at most 10,000 data records.');
    rows.push({ row, values: Object.fromEntries(columns.map((column, i) => [column, record[i]])) });
  }
  return { columns, rows };
}

export function inferMapping(columns, kind) {
  const fields = kind === 'nodes' ? ['id', 'label', 'type'] : ['source', 'target', 'relation'];
  return Object.fromEntries(fields.map((field) => [field,
    aliases[field].map((alias) => columns.find((column) => column.toLowerCase() === alias))
      .find(Boolean) || '',
  ]));
}

function validateTable(table, mapping, fields, required, kind) {
  if (!table || !Array.isArray(table.columns) || !Array.isArray(table.rows)) {
    fail(`Choose a ${kind} CSV file.`);
  }
  if (table.rows.length > MAX_CSV_ROWS) fail('Each CSV file may have at most 10,000 data records.');
  for (const field of fields) {
    const column = mapping[field];
    if (required.includes(field) && !column) fail(`Map the ${kind} ${field} column.`);
    if (column && !table.columns.includes(column)) fail(`The ${kind} ${field} column does not exist.`);
  }
}

export function buildGraph({ name = 'Imported network', directed = false, nodeTable,
  edgeTable = null, nodeMapping = {}, edgeMapping = {} }) {
  validateTable(nodeTable, nodeMapping, ['id', 'label', 'type'], ['id'], 'nodes');
  if (!nodeTable.rows.length) fail('The nodes CSV needs at least one data record.');
  if (edgeTable) {
    validateTable(edgeTable, edgeMapping, ['source', 'target', 'relation'], ['source', 'target'], 'edges');
  }

  const issues = [];
  const issue = (message) => { if (issues.length < 20) issues.push(message); };
  const value = (record, column) => column ? String(record.values[column] ?? '').trim() : '';
  const usedColumns = new Set(Object.values(nodeMapping).filter(Boolean));
  const ids = new Map();
  const nodes = nodeTable.rows.map((record) => {
    const id = value(record, nodeMapping.id);
    if (!id) issue(`Nodes CSV record ${record.row}: id is empty.`);
    else if (ids.has(id)) {
      issue(`Nodes CSV record ${record.row}: duplicate id "${id}" (first seen at record ${ids.get(id)}).`);
    } else ids.set(id, record.row);
    return {
      id,
      label: value(record, nodeMapping.label) || id,
      type: value(record, nodeMapping.type) || 'Unknown',
      attrs: Object.fromEntries(nodeTable.columns.filter((column) => !usedColumns.has(column))
        .map((column) => [column, record.values[column]])),
      row: record.row,
    };
  });
  const edges = (edgeTable?.rows || []).map((record) => {
    const source = value(record, edgeMapping.source);
    const target = value(record, edgeMapping.target);
    for (const [field, id] of [['source', source], ['target', target]]) {
      if (!id) issue(`Edges CSV record ${record.row}: ${field} is empty.`);
      else if (!ids.has(id)) issue(`Edges CSV record ${record.row}: ${field} "${id}" is not in the nodes CSV.`);
    }
    return { source, target, relation: value(record, edgeMapping.relation), row: record.row };
  });
  if (issues.length) throw new ImportError(issues);
  return { name: String(name).trim() || 'Imported network', directed: Boolean(directed), nodes, edges };
}
