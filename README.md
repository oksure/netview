# NetView Lab

Development edition of NetView. Open two CSV files in the browser, focus a node, follow its connections and ask a question about the selection.

**Demo:** https://netview-lab.oksure.workers.dev

## Try it

Choose **CSV 열기**, select the node and edge files, and map the columns. A node table needs a unique ID. An edge table needs source and target IDs from that table. Label, type and relation columns are optional. Enable **Directed edges** when direction matters. The sample files are in `public/examples/`.

The dataset picker includes Les Misérables (co-appearances), Zachary's Karate Club (ties among members), Davis Southern Women (people attending events), and Orbit Sessions. Source and license details are in DATASETS.md. Switching to an example keeps the most recently imported CSV in memory until the page is closed or reloaded.

Examples open in whole-network view. Local files start with the selected node and its neighbors, including edges *between* those neighbors. Entire graphs can be displayed up to 500 nodes / 4,000 edges. The neighborhood view draws at most 80 neighbors and 400 edges. Inquiry always uses the full data for the selected node regardless of what is drawn.

Force mode reveals topology; pause it to compare a stable map. Drag a node to pin it, toggle the focused node's pin from the toolbar, or clear all pins. Circle mode gives a repeatable ordering; type columns are useful for bipartite networks. Zoom and fit affect the camera, not graph topology. A pin is a viewing choice, not a data edit.

Files stay in memory. Reloading clears the session. There is no account, file sync, or server-side graph storage. Up to 5 MiB and 10,000 data records per file. Evidence numbers identify CSV records, including the header, rather than physical lines inside quoted values.

The inquiry API sends only the typed question to Workers AI, not the CSV, node label or graph. Do not put confidential material in the question. A validated operation runs locally. Supported questions concern neighbors, direction, relationship types, two-hop distance and node attributes; general-purpose chat, arbitrary filters and uploaded models are out of scope. D1 holds a global counter of at most 40 inference attempts per UTC day. A model or budget failure does not affect local exploration.

## Development

Use Node 22.12+ or 24, npm and Wrangler 4. Run `npm ci`, `npm test`, and `npm run build`. Serve `dist/` from any static HTTP server to try the CSV explorer without AI. For an independent Worker, configure a different name and your own D1 ID in `wrangler.jsonc`, apply `schema.sql` to that database, then deploy with the AI binding enabled. No production NetView configuration is required.

The renderer derives from NetView's `ForceGraphCanvas.tsx` at commit `1320d14`. No database client, login flow, credential files or git history from that application are required or included.

For a deployed QA run, install Python Playwright and Edge; run `python3 tests/browser_smoke.py URL`. Add `--ai` to reserve one inference and check a real answer against a parallel-edge fixture. The test never uses real user data.
