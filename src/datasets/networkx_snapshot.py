"""Render or check the bundled snapshots using only installed NetworkX 3.5."""

import argparse
import hashlib
import json
from pathlib import Path
import sys

import networkx as nx
import networkx.generators.social as social


GENERATORS = {
  "lesmis": nx.les_miserables_graph,
  "karate": nx.karate_club_graph,
  "davis": nx.davis_southern_women_graph,
}
SOURCE_SHA256 = "2145605953149916941b6f14d0acc1fbed03b4a2dd0850f3e78b6427af56e26b"


def render(key):
  data = GENERATORS[key]()
  dump = lambda v: json.dumps(v, ensure_ascii=True, separators=(",", ":"))
  nodes = [dump([n, a]) for n, a in data.nodes(data=True)]
  edges = [dump([s, t, a]) for s, t, a in data.edges(data=True)]
  return (
    "// NetworkX 3.5 snapshot; BSD-3-Clause notice and provenance in DATASETS.md.\n"
    "export default {\n  nodes: [\n"
    + "".join(f"    {v},\n" for v in nodes)
    + "  ],\n  edges: [\n"
    + "".join(f"    {v},\n" for v in edges)
    + "  ],\n};\n"
  )


def render_communities():
  """Weighted Louvain (seed 1) on lesmis; each group is named after its strongest member."""
  data = nx.les_miserables_graph()
  groups = nx.community.louvain_communities(data, weight="weight", seed=1)
  strength = lambda n: (-data.degree(n, weight="weight"), n)
  groups = sorted(groups, key=lambda g: (-len(g), min(map(strength, g))))
  rows = []
  for g in groups:
    lead = min(g, key=strength)
    rows += [json.dumps([n, f"{lead} \uCEE4\uBBA4\uB2C8\uD2F0"], ensure_ascii=True, separators=(",", ":")) for n in sorted(g)]
  return (
    "// Computed by networkx_snapshot.py communities (NetworkX 3.5 louvain_communities, weight, seed 1).\n"
    "// Not a source label: see DATASETS.md.\n"
    "export default new Map([\n" + "".join(f"  {v},\n" for v in rows) + "]);\n"
  )


def main():
  parser = argparse.ArgumentParser(description=__doc__)
  parser.add_argument("key", nargs="?", choices=[*GENERATORS, "communities"])
  parser.add_argument("--check", action="store_true", help="Compare all snapshots without writing files")
  args = parser.parse_args()
  if nx.__version__ != "3.5" or hashlib.sha256(Path(social.__file__).read_bytes()).hexdigest() != SOURCE_SHA256:
    parser.error("Expected NetworkX 3.5 and the social.py SHA-256 recorded in DATASETS.md")
  if args.check:
    if args.key:
      parser.error("--check checks all snapshots; omit key")
    root = Path(__file__).resolve().parent
    for key in GENERATORS:
      path = root / f"{key}.js"
      if not path.is_file() or path.read_text(encoding="utf-8") != render(key):
        print(f"FAIL: {path.name} differs from installed NetworkX", file=sys.stderr)
        return 1
      print(f"PASS: {path.name} matches installed NetworkX 3.5")
    path = root / "lesmis-communities.js"
    if not path.is_file() or path.read_text(encoding="utf-8") != render_communities():
      print(f"FAIL: {path.name} differs from installed NetworkX", file=sys.stderr)
      return 1
    print(f"PASS: {path.name} matches installed NetworkX 3.5")
    return 0
  if not args.key:
    parser.error("Supply a dataset key or --check")
  print(render_communities() if args.key == "communities" else render(args.key), end="")
  return 0


if __name__ == "__main__":
  sys.exit(main())
