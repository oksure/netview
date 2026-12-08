# Dataset Catalog

`src/datasets.js` exports the named `catalog` array of `{key, graph, source,
url}` entries. Its first entry and default graph export are Les Miserables
(`lesmis`). The other keys are `karate`, `davis`, `orbit`, `supply`, `citations`, and `model`. Importing the
catalog does not fetch data or require Python.

## Provenance

The three classic graphs were extracted offline from the installed NetworkX
3.5 distribution, specifically `networkx/generators/social.py`. The implementation is
[NetworkX 3.5 social.py](https://github.com/networkx/networkx/blob/networkx-3.5/networkx/generators/social.py).
The links below identify that implementation, not independent verification of
the original publications.

| Key | Name | Nodes | Edges | Types and source attributes | Edge weights |
| --- | --- | ---: | ---: | --- | --- |
| `lesmis` | Les Miserables | 77 | 254 | Six computed weighted Louvain communities (23/17/11/10/10/6); source nodes have no attributes or labels | Source integers, 1-31; sum 820 |
| `karate` | Zachary's Karate Club | 34 | 78 | Source `club` attribute retained and used as type: 17 `Mr. Hi`, 17 `Officer` | Source integers, 1-7; sum 231 |
| `davis` | Davis Southern Women | 32 | 89 | 18 `Woman` (`bipartite: 0`), 14 `Event` (`bipartite: 1`) | Unweighted; no `weight` property added |
| `orbit` | Orbit Sessions | 16 | 22 | Existing fictional Space/Artist/Release/Label types | Unweighted |
| `supply` | Synthetic supply chain | 13 | 14 | Fictional manufacturers, suppliers, customers and service; activity and synthetic flag | Unweighted |
| `citations` | Synthetic citation network | 9 | 14 | Fictional papers with years 2017-2025, authors and synthetic flag | Unweighted |
| `model` | Synthetic GCN link prediction | 36 | 83 | Synthetic entities; **training-positive edges only**; evaluation labels and model scores kept outside the graph | Unweighted |

All classic graphs are simple and undirected. Orbit remains the existing
directed example from [`src/sample.js`](./src/sample.js), imported unchanged.
Its catalog link points to `dataset-notices.txt`, the copy of this file shipped with the app.

### Les Miserables

[`les_miserables_graph`](https://github.com/networkx/networkx/blob/networkx-3.5/networkx/generators/social.py#L289-L554)
supplies a character coappearance network and integer weights. Its reference is
D. E. Knuth (1993), *The Stanford GraphBase: A Platform for Combinatorial
Computing*, pp. 74-87, ACM Press. Identifiers and labels preserve NetworkX's
spellings (for example `Valjean`, `MmeThenardier`), rather than replacing them
with names from another dataset. The source supplies no character categories.
Node types are therefore *computed*, not observed: `networkx_snapshot.py
communities` runs NetworkX 3.5 `louvain_communities(weight="weight", seed=1)`
and writes `src/datasets/lesmis-communities.js`; each group is named after its
member with the largest weighted degree (for example `Valjean 커뮤니티`). The
app says so in the legend. `lesmis.js` itself stays a byte-exact source
snapshot, and `--check` verifies both files. `coappearance` remains the
relation label. Weights are preserved as supplied; no additional counting unit is
inferred from the generator's short docstring.

### Zachary's Karate Club

[`karate_club_graph`](https://github.com/networkx/networkx/blob/networkx-3.5/networkx/generators/social.py#L15-L101)
references Wayne W. Zachary (1977), "An Information Flow Model for Conflict and
Fission in Small Groups," *Journal of Anthropological Research* 33, 452-473.
The source says `club` is the post-split affiliation from Table 3 (derived from
Table 1), not an inferred community or an independent demographic category.
Types copy those exact affiliations. Identifiers and labels are strings of the
original NetworkX zero-based integers `0` through `33`; the publication uses
one-based numbering. In particular, NetworkX member `9` belongs to `Officer`.
Weights represent the number of interaction contexts, not an unweighted
friendship flag. No actual member names or inferred roles are added.

### Davis Southern Women

[`davis_southern_women_graph`](https://github.com/networkx/networkx/blob/networkx-3.5/networkx/generators/social.py#L104-L252)
references A. Davis, B. B. Gardner, and M. R. Gardner (1941), *Deep South*,
University of Chicago Press. The source explicitly defines women and events as
the two bipartite sets. The catalog preserves all names, event identifiers
`E1` through `E14`, bipartite attributes, and woman-event attendance edges. It
does not project the network into woman-woman ties, turn events into
communities, invent event dates, or treat endpoint order as direction.

### Synthetic Supply Chain

`supply` is an authored, directed teaching fixture in
[`src/datasets/synthetic.js`](./src/datasets/synthetic.js). All company names,
activities and links are fictional. An arrow means **supplier -> customer**;
it carries no volume, market-share, exclusivity, probability or risk estimate.
Each link retains `attrs.product`, `attrs.source: synthetic-supply-v1`, a
unique `attrs.source_record` (`S1` through `S14`), and `attrs.synthetic: true`.
Every node also carries `attrs.synthetic: true`.

The standalone optional `Compare({g, onSelect})` view in
[`src/Compare.jsx`](./src/Compare.jsx) accepts this graph without App changes;
`onSelect`, when provided, receives a node ID. The default focal pair is the
first two nodes, Atlas Mobility and Beacon Devices. With incoming/upstream
links and one hop, the sets are:

- A only: Cobalt Cells.
- Common: Delta Chips.
- B only: Echo Displays.

With **up to two hops**, direct suppliers stay included. Forge Metals becomes
common through `Forge -> Cobalt -> Atlas` (edge records #6, #2) and
`Forge -> Echo -> Beacon` (#7, #5). Ion Wafers is common through Delta Chips;
Glint Chemicals is A only and Helix Glass is B only. Downstream instead
compares customers: North Retail is common, Fleet Services is A only, and
Beacon Outlet is B only. Regional Repair becomes common at two hops.

`src/compare.js` partitions reachable node IDs, excluding both focal nodes
from membership. All simple observed paths of length 1 through the selected
bound are retained, including parallel records and alternatives, rather than
claiming one inferred or predicted link. Focal nodes may be intermediate
steps on a path, but cycles and repeated nodes within a path are excluded.
Evidence lists the actual oriented endpoint pairs, relation, edge record
numbers and source tags. With an undirected graph, direction is unavailable
and either endpoint is traversable. 'Only' means absent from the other
bounded observed neighborhood, **not** absent from the real supply chain.

### Synthetic Citation Network

`citations` uses the same graph contract to demonstrate a different domain.
The nine paper titles and author names are invented; they are not a
bibliography, publication record or research finding. Node attributes retain
integer `year`, `authors`, and `synthetic: true`. Arrows run **citing paper ->
cited paper**, always toward an earlier year in this fixture. Link attributes
retain `source: synthetic-citations-v1`, a unique `source_record` (`C1` through
`C14`), the citing paper's `year`, citation `section`, and `synthetic: true`.
There are no fabricated DOIs or real-publication source claims.

The supply and citation fixtures are original synthetic examples, not NetworkX snapshots
or external datasets. Neither of these two contains a trained model, predicted overlay,
empirical result, grant outcome or evidence of a real firm/publication.
Their catalog source links point to `dataset-notices.txt`, the copy of this
document emitted by the existing Vite build, rather than an unavailable
development-source URL in a production bundle.

### Optional CPU-Trained GCN Example

`model` is a separate synthetic, transductive link-prediction example. It is
not a grant result, an empirical finding, a real supply network, live inference
or evidence of general model superiority. `src/ModelDemo.jsx` exports
`ModelDemo({g, onSelect})`; the optional callback receives a node ID. The
parent application can restrict this view to catalog key `model`. Importing
the dataset requires no Python, training process, checkpoint or API.

The reproducible generator is `src/datasets/model-example-train.py`, with
static output `model-example-run.json` and graph adapter `model-example.js`.
It samples one 36-node undirected synthetic block graph with within-block
probability 0.48 and between-block probability 0.045 (three latent blocks of
12). Those block IDs are **not features or published node attributes**.
Graph, pair split, feature and weight seeds are fixed at 71, 184, 902 and 131.

All 630 unordered node pairs are randomly partitioned **independently of
labels** before adjacency or features are constructed: 472 training pairs
(83 synthetic positives, 389 synthetic nonedges), and 158 held-out evaluation
pairs (38 positives, 120 nonedges). There is no negative sampling that consults
held-out positive labels. This is pair holdout, not a holdout of unseen nodes;
all 36 nodes are known to the encoder.

Only the 83 training positives become graph edges. They carry
`attrs.split: train`, source `synthetic-gcn-v1`, run ID and record IDs `T1`
through `T83`. Synthetic negative training pairs are supervision, not graph
edges. Held-out pairs, labels and scores exist only in the separate evaluation
artifact; none enter the graph adjacency, node attributes, features, loss,
early stopping, hyperparameter choice or model selection. The trainer's
function accepts only training pairs and training labels. Features are a
seeded independent 36-by-10 Gaussian matrix, scaled by `sqrt(10)`, generated
after the split. No full-graph degree or latent block membership is used.

Both encoders are actually trained on CPU, using NumPy float64 and analytical
gradients checked against central finite differences:

```text
S = D^(-1/2) (A_train + I) D^(-1/2)
H_0 = X
H_(l+1) = tanh(S H_l W_l)
score(u,v) = dot(H_L[u], H_L[v]) / sqrt(12) + bias
```

One versus two learned graph-convolution layers have 121 versus 265 trainable
parameters, with hidden width 12. Both use 600 fixed Adam epochs, learning
rate 0.015, training-class-balanced binary cross-entropy and L2 0.002. There
is no held-out early stopping or seed search. Exported scores are **raw,
uncalibrated logits, not probabilities**, and are never inserted as observed
edges. Evaluation labels are explicitly marked evaluation-only in the view.

The checked run `8f24f696b755ba30` reports:

| Encoder | Training loss, initial -> final | Held-out ROC AUC | Held-out average precision |
| --- | --- | ---: | ---: |
| 1 layer | 0.696111 -> 0.649657 | 0.777851 | 0.441846 |
| 2 layers | 0.710470 -> 0.479371 | 0.778070 | 0.440605 |

These are descriptive metrics from one small split, not confidence estimates
or a claim that deeper is better. The artifact records the generator SHA-256,
configuration, runtime versions, and hashes of training pairs, normalized
adjacency and features. The run ID binds the script, configuration and training
inputs; evaluation labels are not part of the trained-input fingerprint.

Reproduce with Python 3.13.9, NumPy 2.3.5 and scikit-learn 1.7.2 already
installed. No dependency installation, network or GPU is used:

```sh
netless env OPENBLAS_NUM_THREADS=1 OMP_NUM_THREADS=1 python3 src/datasets/model-example-train.py --check
netless env OPENBLAS_NUM_THREADS=1 OMP_NUM_THREADS=1 python3 tests/model_example_test.py
netless node --test tests/model-example.test.mjs tests/datasets.test.mjs
netless python3 tests/model_demo_browser.py
```

`--check` retrains both models, verifies the artifact and prints concise real
metrics. `--write` regenerates only the adjacent JSON artifact. Scores are
compared with `rtol=1e-8, atol=1e-9`; source, split and runtime metadata must
match. CPU/BLAS differences outside this tolerance or version changes fail
loudly instead of silently accepting a different run. No model weights or
checkpoints are bundled or loaded by the browser.

The view also accepts optional offline `predictions.csv`, capped by the
existing 5 MiB / 10,000-row parser. Required columns are:

```csv
source,target,score_1layer,score_2layer,run_id,evaluation_label
n01,n02,0.42,-0.17,my-offline-run,positive
```

`evaluation_label` is optional and may be empty, `positive` or `negative`.
Sources/targets must match current graph IDs; self-pairs, duplicate/reversed
pairs, already-observed edges, unknown columns, non-finite/blank/nondecimal
scores, scores outside +/-1,000,000 and mixed run IDs are rejected. Imports
replace the score table only, never graph edges. Imported architecture,
provenance and evaluation labels are **unverified declarations**: bundled
metrics and training metadata disappear, and are not recomputed or attributed
to the CSV. A graph-topology mismatch also suppresses bundled predictions.
The download button exports the current score table with formula escaping.
No arbitrary checkpoint, code execution, training or external call is offered.
The optional ModelDemo browser check uses the existing Python Playwright/Edge
setup, an in-memory Vite build and a loopback-only server. It covers scores,
filters, node selection, invalid/valid CSV imports, metric suppression,
export/restore, graph mismatch, metadata and overflow at 1440/900/390/320px.

## Conversion and Verification

`src/datasets/{lesmis,karate,davis}.js` retain NetworkX's node/edge iteration
order and original attributes in compact record arrays. The adapter converts
IDs to strings, copies attributes into `attrs`, adds documented type/relation
labels, and preserves numeric edge `weight` when present. Every graph has
`name`, `directed`, `nodes`, and `edges`; nodes have `id`, `label`, `type`,
`attrs`, and `row`; edges have `source`, `target`, `relation`, and `row`, plus
optional `weight`. The synthetic graphs additionally retain per-link `attrs`
for provenance and domain-specific values; classic records remain unchanged.

Node and edge `row` values each start at 2, matching the current sample/CSV
contract. They are synthetic converted-record numbers (as if preceded by one
header record), **not** line numbers in Python source, original study rows, or
publication page numbers. Graph-level NetworkX `top`/`bottom` lists in Davis
are not extra graph fields; the same membership remains in each node's
`bipartite` attribute. No source node or edge attribute is discarded.

The checked local source files have SHA-256 digests:

```text
networkx/generators/social.py
2145605953149916941b6f14d0acc1fbed03b4a2dd0850f3e78b6427af56e26b
networkx-3.5.dist-info/licenses/LICENSE.txt
3cf7c3a179d817b23b8b8568211769fefdf93797d207d984b8b2fa24d0220b33
```

The small offline converter checks the version and source digest before doing
anything. It never writes files or makes network requests. With NetworkX 3.5
already installed, run from the repository root:

```sh
netless python3 src/datasets/networkx_snapshot.py --check
netless node --test tests/datasets.test.mjs
netless node --test tests/compare.test.mjs
netless python3 tests/compare_browser.py
```

The optional Compare browser check requires Python Playwright and
`/usr/bin/microsoft-edge`, matching the existing browser smoke setup. It
builds an independent harness in memory, listens only on loopback, and closes
the browser and server at exit. No App change or inference endpoint is used.
It covers both focal selectors, swapping, direction, depth, exact evidence,
selection callbacks, graph changes, undirected/empty states, and overflow at
1440, 900, 390 and 320 pixels (also a constrained desktop workspace).

For a reproducible snapshot rendering, `python3
src/datasets/networkx_snapshot.py lesmis` prints the complete `lesmis.js`
content to stdout (similarly `karate` or `davis`). Runtime and JavaScript tests
do not depend on NetworkX. Tests pin complete snapshot digests and verify
counts, attributes, weights, bipartition, endpoints, evidence rows, unchanged
Orbit data, and compatibility with the existing local inquiry API.

## Weighted CSV example

`public/examples/weighted-nodes.csv` and `weighted-edges.csv` are a fictional
14-node, 22-edge collaboration network (universities, an institute, a company
and a hospital) for checking weighted import. Weights range from 0.5 to 12 and
include non-integers; `year` and four relation types are also present. The
canvas maps weight to line width on a square-root scale over the whole graph's
positive range (0.7 to 4.5 px), the legend shows that range, the inspector shows
each node's weight sum, and the neighbor list is ordered by tie weight. None of
the names refer to real people or organizations.

## NetworkX License Notice

The bundled classic graph records are derived from the BSD-3-Clause NetworkX
distribution. The installed distribution supplies the following notice; the
version-pinned primary license is
[NetworkX 3.5 LICENSE.txt](https://github.com/networkx/networkx/blob/networkx-3.5/LICENSE.txt).
This records the distribution's terms, not a new license or a claim to have
independently relicensed the referenced studies, book, or novel. Orbit is the
repository's existing fictional example, not NetworkX data.

```text
NetworkX is distributed with the 3-clause BSD license.

::

   Copyright (c) 2004-2025, NetworkX Developers
   Aric Hagberg <hagberg@lanl.gov>
   Dan Schult <dschult@colgate.edu>
   Pieter Swart <swart@lanl.gov>
   All rights reserved.

   Redistribution and use in source and binary forms, with or without
   modification, are permitted provided that the following conditions are
   met:

     * Redistributions of source code must retain the above copyright
       notice, this list of conditions and the following disclaimer.

     * Redistributions in binary form must reproduce the above
       copyright notice, this list of conditions and the following
       disclaimer in the documentation and/or other materials provided
       with the distribution.

     * Neither the name of the NetworkX Developers nor the names of its
       contributors may be used to endorse or promote products derived
       from this software without specific prior written permission.

   THIS SOFTWARE IS PROVIDED BY THE COPYRIGHT HOLDERS AND CONTRIBUTORS
   "AS IS" AND ANY EXPRESS OR IMPLIED WARRANTIES, INCLUDING, BUT NOT
   LIMITED TO, THE IMPLIED WARRANTIES OF MERCHANTABILITY AND FITNESS FOR
   A PARTICULAR PURPOSE ARE DISCLAIMED. IN NO EVENT SHALL THE COPYRIGHT
   OWNER OR CONTRIBUTORS BE LIABLE FOR ANY DIRECT, INDIRECT, INCIDENTAL,
   SPECIAL, EXEMPLARY, OR CONSEQUENTIAL DAMAGES (INCLUDING, BUT NOT
   LIMITED TO, PROCUREMENT OF SUBSTITUTE GOODS OR SERVICES; LOSS OF USE,
   DATA, OR PROFITS; OR BUSINESS INTERRUPTION) HOWEVER CAUSED AND ON ANY
   THEORY OF LIABILITY, WHETHER IN CONTRACT, STRICT LIABILITY, OR TORT
   (INCLUDING NEGLIGENCE OR OTHERWISE) ARISING IN ANY WAY OUT OF THE USE
   OF THIS SOFTWARE, EVEN IF ADVISED OF THE POSSIBILITY OF SUCH DAMAGE.
```
