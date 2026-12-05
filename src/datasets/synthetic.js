// Authored teaching fixtures, not observations of real companies or publications.
export const supply = {
  name: 'Synthetic supply chain', directed: true,
  nodes: [
    ['atlas', 'Atlas Mobility', 'Manufacturer', 'Electric vehicles'],
    ['beacon', 'Beacon Devices', 'Manufacturer', 'Consumer electronics'],
    ['cobalt', 'Cobalt Cells', 'Supplier', 'Battery cells'],
    ['delta', 'Delta Chips', 'Supplier', 'Semiconductors'],
    ['echo', 'Echo Displays', 'Supplier', 'Displays'],
    ['forge', 'Forge Metals', 'Material supplier', 'Conductive metals'],
    ['glint', 'Glint Chemicals', 'Material supplier', 'Electrolyte'],
    ['helix', 'Helix Glass', 'Material supplier', 'Display glass'],
    ['ion', 'Ion Wafers', 'Material supplier', 'Silicon wafers'],
    ['north', 'North Retail', 'Customer', 'Retail'],
    ['fleet', 'Fleet Services', 'Customer', 'Vehicle fleets'],
    ['outlet', 'Beacon Outlet', 'Customer', 'Electronics retail'],
    ['repair', 'Regional Repair', 'Service', 'Repair services'],
  ].map(([id, label, type, activity], index) => ({
    id, label, type, attrs: { activity, synthetic: true }, row: index + 2,
  })),
  edges: [
    ['cobalt', 'atlas', 'Battery cells'],
    ['delta', 'atlas', 'Control chips'],
    ['delta', 'beacon', 'Control chips'],
    ['echo', 'beacon', 'Displays'],
    ['forge', 'cobalt', 'Conductive metals'],
    ['forge', 'echo', 'Conductive metals'],
    ['glint', 'cobalt', 'Electrolyte'],
    ['helix', 'echo', 'Display glass'],
    ['ion', 'delta', 'Silicon wafers'],
    ['atlas', 'north', 'Vehicles'],
    ['beacon', 'north', 'Devices'],
    ['atlas', 'fleet', 'Vehicles'],
    ['beacon', 'outlet', 'Devices'],
    ['north', 'repair', 'Service parts'],
  ].map(([source, target, product], index) => ({
    source, target, relation: 'supplies', row: index + 2,
    attrs: { product, source: 'synthetic-supply-v1', source_record: `S${index + 1}`, synthetic: true },
  })),
};

const papers = [
  ['p17', 'Flow foundations', 2017, 'A. Reed'],
  ['p18', 'Resilient networks', 2018, 'B. Lin'],
  ['p19', 'A graph methods survey', 2019, 'C. Shah'],
  ['p20', 'Mapping supplier ties', 2020, 'D. Park'],
  ['p21', 'Multiplex citation maps', 2021, 'E. Moss'],
  ['p22', 'Comparing neighborhoods', 2022, 'F. Vale'],
  ['p23', 'Shared dependencies', 2023, 'G. Chen'],
  ['p24', 'A dependency review', 2024, 'H. Bell'],
  ['p25', 'Auditing graph evidence', 2025, 'I. Cole'],
];
const years = new Map(papers.map(([id, , year]) => [id, year]));

export const citations = {
  name: 'Synthetic citation network', directed: true,
  nodes: papers.map(([id, label, year, authors], index) => ({
    id, label, type: 'Paper', attrs: { year, authors, synthetic: true }, row: index + 2,
  })),
  // A citation points from the citing paper to the cited paper.
  edges: [
    ['p19', 'p17', 'Background'], ['p19', 'p18', 'Background'],
    ['p20', 'p17', 'Methods'], ['p20', 'p19', 'Background'],
    ['p21', 'p19', 'Methods'],
    ['p22', 'p20', 'Methods'], ['p22', 'p21', 'Related work'],
    ['p23', 'p20', 'Methods'], ['p23', 'p22', 'Methods'],
    ['p24', 'p18', 'Background'], ['p24', 'p22', 'Related work'], ['p24', 'p23', 'Related work'],
    ['p25', 'p23', 'Methods'], ['p25', 'p24', 'Background'],
  ].map(([source, target, section], index) => ({
    source, target, relation: 'cites', row: index + 2,
    attrs: {
      source: 'synthetic-citations-v1', source_record: `C${index + 1}`,
      year: years.get(source), section, synthetic: true,
    },
  })),
};
