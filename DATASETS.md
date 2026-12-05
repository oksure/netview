# Dataset Catalog

`src/datasets.js` exports the named `catalog` array of `{key, graph, source,
url}` entries. Its first entry and default graph export are Les Miserables
(`lesmis`). The other keys are `karate`, `davis`, and `orbit`. Importing the
catalog does not fetch data or require Python.

## Provenance

The three classic graphs were extracted offline from the installed NetworkX
3.5 distribution, specifically `networkx/generators/social.py`. The implementation is
[NetworkX 3.5 social.py](https://github.com/networkx/networkx/blob/networkx-3.5/networkx/generators/social.py).
The links below identify that implementation, not independent verification of
the original publications.

| Key | Name | Nodes | Edges | Types and source attributes | Edge weights |
| --- | --- | ---: | ---: | --- | --- |
| `lesmis` | Les Miserables | 77 | 254 | All `Character`; original nodes have no attributes or community labels | Source integers, 1-31; sum 820 |
| `karate` | Zachary's Karate Club | 34 | 78 | Source `club` attribute retained and used as type: 17 `Mr. Hi`, 17 `Officer` | Source integers, 1-7; sum 231 |
| `davis` | Davis Southern Women | 32 | 89 | 18 `Woman` (`bipartite: 0`), 14 `Event` (`bipartite: 1`) | Unweighted; no `weight` property added |
| `orbit` | Orbit Sessions | 16 | 22 | Existing fictional Space/Artist/Release/Label types | Unweighted |

All classic graphs are simple and undirected. Orbit remains the existing
directed example from [`src/sample.js`](./src/sample.js), imported unchanged.
Its catalog URL is a repository-relative source path, not an external dataset.

### Les Miserables

[`les_miserables_graph`](https://github.com/networkx/networkx/blob/networkx-3.5/networkx/generators/social.py#L289-L554)
supplies a character coappearance network and integer weights. Its reference is
D. E. Knuth (1993), *The Stanford GraphBase: A Platform for Combinatorial
Computing*, pp. 74-87, ACM Press. Identifiers and labels preserve NetworkX's
spellings (for example `Valjean`, `MmeThenardier`), rather than replacing them
with names from another dataset. `Character` and `coappearance` are semantic
type/relation labels, not communities. No community membership is supplied or
invented. Weights are preserved as supplied; no additional counting unit is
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

## Conversion and Verification

`src/datasets/{lesmis,karate,davis}.js` retain NetworkX's node/edge iteration
order and original attributes in compact record arrays. The adapter converts
IDs to strings, copies attributes into `attrs`, adds documented type/relation
labels, and preserves numeric edge `weight` when present. Every graph has
`name`, `directed`, `nodes`, and `edges`; nodes have `id`, `label`, `type`,
`attrs`, and `row`; edges have `source`, `target`, `relation`, and `row`, plus
optional `weight`.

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
```

For a reproducible snapshot rendering, `python3
src/datasets/networkx_snapshot.py lesmis` prints the complete `lesmis.js`
content to stdout (similarly `karate` or `davis`). Runtime and JavaScript tests
do not depend on NetworkX. Tests pin complete snapshot digests and verify
counts, attributes, weights, bipartition, endpoints, evidence rows, unchanged
Orbit data, and compatibility with the existing local inquiry API.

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
