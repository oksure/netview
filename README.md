# NetView

Development edition of NetView. Open two CSV files in the browser, focus a node, follow its connections and ask a question about the selection.

**Demo:** https://netview.hwpark.net

## Free to use

NetView is a public tool for exploring network data in research and teaching. Anyone can use it free of charge, without an account. Opening CSV files, drawing, navigating, saving a replay and exporting all run in the browser, so they have no usage limit.

AI questions cost real money, so they have daily caps: 500 per network and 1,000 across the service (UTC day). The per-network cap keeps one heavy user from using up a whole class's share; repeated requests beyond it are refused automatically, and graph exploration keeps working. Classes that need more can contact the operator.

## Acknowledgement

This work was supported by the National Research Foundation of Korea (NRF) grant funded by the Korea government (MSIT) (No. NRF-2022R1C1C1011888; 우수신진연구). NetView grew out of the project's graph neural network analysis of startup ecosystems and supply chain networks and is released so that more people can use what the grant produced.

## Try it

Choose **CSV 열기**, select your files, and verify the mapped columns in the preview. An edge list alone is enough: its distinct endpoint IDs become the nodes. Provide a separate node table to include isolates or attach attributes. IDs stay strings. Set graph direction explicitly; weight, year and time are optional. Sample files are in `public/examples/`; `weighted-nodes.csv` and `weighted-edges.csv` show weighted edges (line width follows weight, and the neighbor list is ordered by tie weight).

The dataset picker includes Les Misérables (co-appearances; colours are computed communities, not character categories), Zachary's Karate Club (ties among members), Davis Southern Women (people attending events), and Orbit Sessions. Source and license details are in DATASETS.md. Switching to an example keeps the most recently imported CSV in memory until the page is closed or reloaded.

Examples open in whole-network view. Local files start with the selected node and its neighbors, including edges *between* those neighbors. Click a neighbor to move the focus, or use its branch button to expand that neighborhood without leaving the original node. The back button restores the previous view in the active session. An overview supports 500 nodes / 4,000 edges. Neighborhood expansion stops at 80 peers per root, 20 extra roots, 500 visible nodes and 400 edges. The relationship selector filters the display and table, not the population used by inquiry.

Force mode reveals topology; pause it to compare a stable map. Drag a node to pin it, toggle the focused node's pin from the toolbar, or clear all pins. Circle mode gives a repeatable ordering; type columns are useful for bipartite networks. Zoom and fit affect the camera, not graph topology. A pin is a viewing choice, not a data edit.

Files stay in memory unless you explicitly save. The session menu offers one browser slot, a portable JSON replay and current PNG/node CSV/edge CSV export. A replay restores the graph, navigation path, selected relationships, expansion, camera, pins and saved answer evidence without calling a model. Treat a full replay as private data. Only built-in examples have shareable deep links. Import limits are 5 MiB and 10,000 data records per CSV. Evidence numbers identify records including the header, not physical lines within quoted values.

## 수업에서 바로 써보기

1. [합성 인용망](https://netview.hwpark.net/#sample=citations&node=p17&scope=ego)에서 **“이 논문을 인용한 논문 중 2020년 이후 것은?”**이라고 묻는다. 방향, 기준 연도, 상대 노드의 출판연도와 근거 행을 확인한다. 연도 없는 데이터는 추정하지 않는다.
2. **세션 → 현재 세션 저장**을 누른 뒤 다른 예제를 연다. 다시 불러와 **AI 없이 다시 계산**하면 같은 자료에서 답을 검산할 수 있다. 민감한 파일은 **AI 허용**을 끄고 탐색한다.
3. [합성 공급망](https://netview.hwpark.net/#sample=supply&node=atlas&scope=ego)에서 **두 기업 비교**를 연다. 상류 1단계에서 보이는 공통 공급처와 두 단계까지 포함했을 때 새로 드러나는 공통 공급처의 경로를 대조한다. 이것은 생산 중단이나 손실액 예측이 아니다.

Accounts and private cloud projects are optional and off until the operator sets `CLOUD_ENABLED="true"`. When on, the header shows a sign-in menu with **GitHub로 로그인** and **Google로 로그인** (only the providers whose credentials are configured). Signing in stores the provider, the provider's user id and the display name; email is never requested or stored. A signed-in user can link the other provider to the same account and unlink it later (the last sign-in method stays). Each account can keep three private projects in the R2 bucket `netview`. Account tables live in the same D1 database as the AI usage ledger (`netview-lab-usage`, binding `DB`) and are added by `migrations/0005_cloud_accounts.sql` and `migrations/0006_cloud_identities.sql`. Configuration: vars `CLOUD_ENABLED`, `CLOUD_ORIGIN`; Worker secrets `CLOUD_GITHUB_CLIENT_ID`, `CLOUD_GITHUB_CLIENT_SECRET`, `NETVIEW_GOOGLE_CLIENT_ID`, `NETVIEW_GOOGLE_CLIENT_SECRET`; bindings `DB` and `CLOUD_BUCKET`. The OAuth callbacks are `https://netview.hwpark.net/api/cloud/oauth/github/callback` and `.../oauth/google/callback`. See the [operator notes](cloud/README.md) for the enabling steps. The local file, display and replay flows do not depend on OAuth or R2.

The optional **GCN link prediction** teaching example compares two CPU-trained models (one and two graph-convolution layers). The ordinary canvas contains observed training edges only. Candidate scores and held-out labels are shown separately. These synthetic results are not evidence about real institutions or a grant-funded empirical dataset. The dataset notice includes provenance and reproduction instructions.

The Worker sends the typed question to OpenRouter, pinned to Anthropic's Claude Haiku 5.5; it does not attach the CSV, node label or graph. Do not put confidential material in the question. The response must attest to the expected model, Anthropic and BYOK before the operation can run locally. No alternate provider or subscription fallback is configured. Supported questions concern neighbors, direction, relationship types, two-hop distance and node attributes. D1 reserves at most 1,000 inference attempts per UTC day across the service and 500 per client network (IPv4 address or IPv6 /64). The client ledger stores only an HMAC, keyed by the `NETVIEW_CLIENT_SALT` Worker secret, of the day and network prefix, never the address. Earlier days are pruned when the next day's first new network asks a question. Whoever holds both the secret and the ledger could still test candidate IPv4 addresses, so keep the secret private. A class behind one NAT shares one network's 500; raising the cap means changing `CLIENT_CAP` and the table's CHECK bound and redeploying. IPv6 is counted per /64, so a client with a larger delegated prefix can use several buckets; the service-wide cap still bounds the total. The lab's dedicated OpenRouter key also has a $50 monthly limit including BYOK. Exhausting either budget does not affect local exploration.

## Development

Use Node 22.12+ or 24, npm and Wrangler 4. Run `npm ci`, `npm test`, and `npm run build`. Serve `dist/` from any static HTTP server to try the CSV explorer without inference. For an independent Worker, configure your own name and D1 ID, apply `schema.sql` to a fresh database, and provision a dedicated `NETVIEW_OPENROUTER_KEY` Worker secret. In OpenRouter configure Anthropic BYOK with shared capacity disabled. Provider pinning alone does not select the payer. On an existing 40-attempt database, apply the cap migration before updating the Worker. On an existing 1,000-attempt database, apply `migrations/0003_client_cap.sql` and then `migrations/0004_client_cap_500.sql` (each file as one transactional batch against the remote database), and set `NETVIEW_CLIENT_SALT` (32+ random characters) before updating the Worker; without the secret, AI requests that carry `CF-Connecting-IP` fail closed. Before enabling cloud accounts, apply `migrations/0005_cloud_accounts.sql` and then `migrations/0006_cloud_identities.sql` the same way; they only touch `cloud_*` tables. `wrangler.jsonc` binds the R2 bucket `netview`, so create that bucket before deploying this configuration.

The renderer derives from NetView's `ForceGraphCanvas.tsx` at commit `1320d14`. No database client, login flow, credential files or git history from that application are required or included.

For a deployed QA run, install Python Playwright and Edge; run `python3 tests/browser_smoke.py URL`. Add `--ai` to reserve one inference and check a real answer against a parallel-edge fixture. The test never uses real user data.

Keyboard: `Ctrl K` or `⌘K` opens search and commands, `/` focuses the node list, `F` fits the graph, `L` toggles labels, `P` pins the selected node and `[` goes back. The interface follows the system light or dark setting until a theme is chosen in the header.

Visit counting runs only on netview.hwpark.net: `public/analytics.js` loads the operator's self-hosted Umami, and Cloudflare injects its Web Analytics beacon at the edge once the CSP allows its script host. Both are cookie-free. Umami is set to drop the query string and the URL hash. Imported CSV contents, their node names and questions never enter the URL, so neither tool sees them. Local builds and other hosts load neither script; the Cloudflare beacon reports to this origin's `/cdn-cgi/rum`.

Fonts are bundled from npm and served from the same origin: Pretendard 1.3.9 and JetBrains Mono 5.3.0, both under the SIL Open Font License 1.1.

## License

The code is released under the MIT License (see `LICENSE`). Example datasets keep their own terms, listed in DATASETS.md (served as `/dataset-notices.txt`).
