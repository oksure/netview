import orbit from './sample.js';
import lesmis from './datasets/lesmis.js';
import lesmisCommunities from './datasets/lesmis-communities.js';
import karate from './datasets/karate.js';
import davis from './datasets/davis.js';
import { supply, citations } from './datasets/synthetic.js';
import model from './datasets/model-example.js';

function graph(data, name, type, relation) {
  return {
    name, directed: false,
    nodes: data.nodes.map(([id, attrs], index) => ({
      id: String(id), label: String(id), type: type(attrs, id), attrs: { ...attrs }, row: index + 2,
    })),
    edges: data.edges.map(([source, target, attrs], index) => ({
      source: String(source), target: String(target), relation, row: index + 2,
      ...('weight' in attrs ? { weight: attrs.weight } : {}),
    })),
  };
}

const sourceUrl = 'https://github.com/networkx/networkx/blob/networkx-3.5/networkx/generators/social.py';

// The first entry is the default. Karate club types are observed affiliations; Les Mis\u00e9rables types are
// computed weighted Louvain communities (see DATASETS.md), named after each group's strongest member.
export const catalog = [
  {
    key: 'lesmis', graph: graph(lesmis, 'Les Mis\u00e9rables', (attrs, id) => lesmisCommunities.get(id), 'coappearance'),
    source: 'NetworkX 3.5: les_miserables_graph (Knuth, 1993)', url: `${sourceUrl}#L289-L554`,
    typeNote: '노드 색은 공동 등장 가중치로 계산한 커뮤니티(Louvain)입니다. 원작의 인물 분류가 아닙니다.',
    // Until 2026-12-06 every character had the single type 'Character'.
    get legacyGraphs() { return [{ ...this.graph, nodes: this.graph.nodes.map(node => ({ ...node, type: 'Character' })) }]; },
  },
  {
    key: 'karate', graph: graph(karate, "Zachary's Karate Club", attrs => attrs.club, 'interaction'),
    source: 'NetworkX 3.5: karate_club_graph (Zachary, 1977)', url: `${sourceUrl}#L15-L101`,
  },
  {
    key: 'davis', graph: graph(davis, 'Davis Southern Women', attrs => attrs.bipartite === 0 ? 'Woman' : 'Event', 'attendance'),
    source: 'NetworkX 3.5: davis_southern_women_graph (Davis, Gardner & Gardner, 1941)', url: `${sourceUrl}#L104-L252`,
  },
  {
    key: 'orbit', graph: orbit,
    source: 'Built-in fictional Orbit Sessions example', url: './dataset-notices.txt',
  },
  {
    key: 'supply', graph: supply,
    source: 'Synthetic teaching fixture; fictional firms and supply links, not research observations',
    url: './dataset-notices.txt',
  },
  {
    key: 'citations', graph: citations,
    source: 'Synthetic teaching fixture; fictional papers and citations, not bibliographic records',
    url: './dataset-notices.txt',
  },
  {
    key: 'model', graph: model,
    source: 'Synthetic CPU-trained GCN example; training edges only, held-out evaluation separate; not a grant result',
    url: './dataset-notices.txt',
  },
];

export default catalog[0].graph;
