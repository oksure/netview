# NetView Lab

Development edition of NetView. Open two CSV files in the browser, focus a node, follow its connections and ask a question about the selection.

**Demo:** https://netview-lab.oksure.workers.dev

## Try it

Choose **CSV 열기**, select the node and edge files, and map the columns. A node table needs a unique ID. An edge table needs source and target IDs from that table. Label, type and relation columns are optional. Enable **Directed edges** when direction matters. The sample files are in `public/examples/`.

Files stay in memory. Reloading clears the session. There is no account, file sync, or server-side graph storage. Up to 5 MiB and 10,000 data records per file. The canvas shows up to 80 neighbors and 400 incident edges; inquiry counts use the full dataset. Evidence numbers identify CSV records, including the header, rather than physical lines inside quoted values.

The inquiry API sends only the typed question to Workers AI, not the CSV, node label or graph. Do not put confidential material in the question. A validated operation runs locally. Supported questions concern neighbors, direction, relationship types, two-hop distance and node attributes; general-purpose chat, arbitrary filters and uploaded models are out of scope. D1 holds a global counter of at most 40 inference attempts per UTC day. A model or budget failure does not affect local exploration.

## Development

Use Node 22.12+ or 24, npm and Wrangler 4. Run `npm ci`, `npm test`, and `npm run build`. Serve `dist/` from any static HTTP server to try the CSV explorer without AI. For an independent Worker, configure a different name and your own D1 ID in `wrangler.jsonc`, apply `schema.sql` to that database, then deploy with the AI binding enabled. No production NetView configuration is required.

The renderer derives from NetView's `ForceGraphCanvas.tsx` at commit `1320d14`. No database client, login flow, credential files or git history from that application are required or included.

For a deployed QA run, install Python Playwright and Edge; run `python3 tests/browser_smoke.py URL`. Add `--ai` to reserve one inference and check a real answer against a parallel-edge fixture. The test never uses real user data.
