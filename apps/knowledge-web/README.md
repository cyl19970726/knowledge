# Knowledge web

Independent browser application for the generic knowledge service. It imports only the public knowledge client and contracts; the graph projection and Cytoscape/ELK Worker stay inside this application.

## Local run

From the repository root:

```sh
npm run build:knowledge-client
npm run dev:knowledge-api
npm run dev:knowledge-web
```

The web server listens on `127.0.0.1:4310` and proxies `/api` to the local knowledge API at `127.0.0.1:4311`. Supply the API's authorized project ID, space ID, and local bearer token in the connection dialog. `VITE_KNOWLEDGE_PROJECT_ID`, `VITE_KNOWLEDGE_SPACE_ID`, and `VITE_KNOWLEDGE_PURPOSE` can prefill non-secret fields. No token is embedded in the build or stored in browser storage. An empty purpose uses the first purpose returned by the API's capabilities response.

```sh
npm run build -w @commerce/knowledge-web
npm run test -w @commerce/knowledge-web
npm run preview -w @commerce/knowledge-web
```

The production preview listens on `127.0.0.1:4312` and proxies to the same local API, without live reload. The UI reads only data returned by the knowledge API. It does not contain production knowledge fixtures. When the API is read-only, research and feedback submission are disabled from its capability response. The Canvas graph has a DOM list for node and relation selection. Browser validation can inspect `data-graph-debug` on `[data-testid="knowledge-graph"]` for measured layout duration, rendered positions, counts, camera, and layout state.

## Driver map home (preview)

`home.html` is a separate entry for the new home page: a map of what is driving the topic, and what is driving that. The existing `index.html` is unchanged. With the dev server running, open `/home.html`.

The page reads through one interface, `Library` in `src/driver-map/library.ts`: every read is asynchronous and in the shapes of contract v2. Two things answer it:

- **The sample** (`demo.ts`), used unless the address asks for a service. It holds the contract's synthetic demo in memory, and the page says that it is made up. The demo writes out three pages; the others are put together there from the claims that name them.
- **A running service** (`service.ts`), over HTTP by the paths in `V2_PORTS`. Open `/home.html?service`, then choose the connection file that the existing page takes too. `service`, `project`, `space` and `purpose` in the address go before what the file and the `VITE_KNOWLEDGE_*` settings say. Without a value, `service` is the server the page came from, whose `/api` proxy is the usual way: the API sends no CORS headers. The token is read from the file, kept in page memory, and sent only in the header of requests to that server or to the one the file itself names; a link cannot send it elsewhere.

What the pages show is put together from those answers in `reads.ts`, the same for both. Without `topic` in the part of the address after `#`, the home page opens on the first question that a person asked and that has no parent; where no person asked one, on the first that has none. It is drawn once its questions, map, rounds and claims have each come or failed, and a late answer about a topic that has been left is dropped (`home.ts`). A part that did not come is named and can be read again; a port that the service does not have (501, or 404 without one of the library's codes) counts as not there yet, and the sample never stands in for it. The reason goes with every part (`Why` in `library.ts`): one that the reader has no right to see (403) says so and has no button to try again. A file that does not open the library at all (401, or 403 `SCOPE_FORBIDDEN`) leads back to choosing one. If that happens after it did open, the button to choose a new file stands where the reading stopped, and the page goes on from the same address without a reload. An address with a topic that the library does not have offers the first topic it has, or another file. Whatever can be pressed is drawn only once everything above it has come, because it would move.

The lines of the `pages` port carry no first sentence, and those of `sources` say how many claims lean on a source but not which, so both lists also read the pages themselves.

There are three ways in:

- **Questions** open on the map. The switch beside it lists the questions split from the topic, in the lanes fix, asked by a person and thought of by itself, with the current answer, how sure it is, its sources, what is missing and how far it is.
- **Pages** are filed by the round that changed them, or by the first letter of their name in pinyin.
- **Sources** are filed by day or by publisher. A source reads passage by passage, and the passages that something leans on are marked.

Nothing asks for typing: things are found by tapping an index or a kind. Past maps are read when the timeline stops on them, together with the day on either side.

A node opens its page: one row per sentence, each backed by a claim or by passages, with those passages beside it. A node without a page opens the claims that name it, with their passages, and says that there is no page. Going back in time offers only the days in the map's `goBackTo`, and a page or a source opened there is read as of that day. The days passed while dragging add nothing to the browser history; the day it is let go on adds one step.

The map, the claims and the questions are read apart, so the map can name one the lists do not have yet. It is still drawn; opening it reads the home page again. A part of the page that breaks is replaced by a button to try again, and the rest goes on.

Each visual property says one thing: column is the distance from the topic, colour and line end are push, hold back, move together or come before, thickness is impact, a dash is not yet confirmed, and a band is a loop that drives itself.

The layout tries the orders within each column and keeps the one with the fewest crossings and the shortest lines. `test/driver-map-samples/` holds three more synthetic samples: on them it draws 0, 0 and 1 crossings, where a spring layout (`test/driver-map-spring.ts`, kept for comparison only) draws 8, 10 and 1 with longer lines in all three. On the contract's demo neither has a crossing. The number of orders tried is capped: 40 lines take under 0.1 s, and the map is not laid out again while the separator is being dragged.

## Separate worktree

For a separate worktree, choose unused ports and a dedicated disposable database. The existing synthetic demo accepts `KNOWLEDGE_DEMO_DATABASE_URL` and `KNOWLEDGE_API_PORT`; it creates and cleans its own schema. Point only this worktree's Vite process at that API:

```sh
KNOWLEDGE_WEB_API_TARGET=http://127.0.0.1:4323 npm run dev -w @commerce/knowledge-web -- --port 4322
```

`KNOWLEDGE_WEB_API_TARGET` configures the development/preview server proxy. It is not a browser variable and carries no authorization token. Normal ports and behavior remain the default. Read the [workbench experience](../../docs/knowledge/frontend/experience.md), [visual grammar](../../docs/knowledge/frontend/design-system.md), and [embedding boundary](../../docs/knowledge/frontend/embedding.md) before changing interactions or extracting a host component. This application is not yet a published UI component package.
