# Knowledge on the Mac

The Mac app for reading a knowledge library: the topics on the left, one page on the right. It shows a made-up library until it is connected to a running service.

| Folder | What it is |
| --- | --- |
| `pages/` | The pages: React, built by Vite. They know no app and no network, only the interface `Library` in `pages/src/library.ts`. |
| `shell/` | The app around them: Swift, AppKit and a web view. It serves the pages from inside the app, asks the service for them, and keeps the connection in the Keychain. |
| `bridge.json` | What the two say to each other. The tests of both sides read it, so neither can change it alone. |

## Build and run

It takes Node, the packages of the repository and Apple's Command Line Tools. Xcode is not needed and nothing is downloaded.

```sh
npm run build:knowledge-foundation
npm run app -w @commerce/knowledge-mac          # → build/Deep Research.app
npm run dev -w @commerce/knowledge-mac          # the pages alone, with the sample, at 127.0.0.1:5391
npm run test -w @commerce/knowledge-mac         # the pages; also part of `npm test`
npm run test:app -w @commerce/knowledge-mac     # the app; only on a Mac
```

GitHub builds and tests the pages. Its machines are not Macs, so the app itself is built and tested on one by hand.

The application is signed for the Mac it was built on. After a new build the Keychain asks once more whether the app may read its item.

## Pages

A topic, one thing in it, and a source. Whatever is pressed leads on in one of three ways: a name turns to a page of its own, a line or a sentence opens what it stands on at the right while the page stays, and an origin turns to its passage. Going back brings a page back as it was left.

One thing the pages show is not in contract v2 yet: the answer. `Library.answer` gives the sentence, what it rests on, how sure it is and its columns, or null. A service gives null, and the topic then stands there itself with its lines and every sentence taken in.

Where in the topic a line lands comes from the map, and `pages/src/place.ts` is the only file that reads it there: a node of kind `place`, the `short` name of a cause, and `what` became of the place. A line nobody has placed is drawn by the names its source uses. Two nodes may read the same, 东湾一处, where each is one landing of several: they stay two, the own name (`spot.called`) stands under the shared one or in brackets after it, and where the library has none the page makes none up. `pages/src/thing.ts` keeps the sentences of the two apart: a name that a source gives counts for a place only if no other sentence in force, drawn or not, uses it for something else, and for one landing of several it never does.

A drawing shows each thing once. One that is driven and drives in turn stands on the side where more is drawn; its other lines are on its own page. What does not fit on the first screen is left out, the lightest lines first. One row below the drawing says all that is missing from it: those lines, the ones that hang nowhere, and what the map itself left out (`hidden`, `underReview`). `pages/src/order.ts` puts the two sides in the order with the fewest crossings.

Which claims belong to a topic the library says itself: `foundFor` of `/claims` names the question each wording was found for. With one topic the pages take all of them; with several, `belonging` in `pages/src/reads.ts` takes those found for the topic or for a question under it, whichever wording of a claim it was, and besides them whatever the map (the lines in `unplaced` too) or the answer names. Those that belong to no topic are counted on every topic and open from there: 没归到哪道题, or 不在这几道题里 if some were found for a question that hangs under no topic.

What opens on the right is as wide as the reader makes it. The border is the one of the other workbenches, `apps/knowledge-web/src/resizable-workbench.tsx`; when the web pages go away, that file moves here. A double click on it brings back the drawn width, but what is kept is the share of the window that is at that moment, so in a window of another size it is another width.

### What is missing is said

Every part of a page is asked for apart, and three things are never mixed up:

| What happened | What the page says |
| --- | --- |
| It came, and there is none | 还没有… |
| The service has no such port: 501, or 404 without a code | 这个库还给不出…, and 再读一次 |
| It did not come | …没读到, and 再读一次 |

- With several topics, the page says 归这道题的判断没读全 if the map, the questions or the answer did not come, or if the service does not say for which question a claim was found: one from before there was `foundFor` does not. Then nothing is said of claims without a topic either.
- A sentence that has been put otherwise gives the last wording. If that did not come, it says 现在那句没读到.
- A page that cannot be read again stays as it was, with one line above it. While it is being read, asking again does nothing.
- Only sources that are read to the end count as read. The others come from `unfinished` of the rounds.
- `pages/src/leans.ts` marks what a sentence leans on and that was changed or taken back, by the rules of the contract (`claimsToReview`), before the library has marked it itself.

## Connecting to a service

文件 › 连接知识库… takes a connection file, `{ "baseUrl", "projectId", "spaceId", "token", "purpose"? }`. The app knocks at the service, keeps the connection in the Keychain and starts again with that library. The page learns only the project, the space and the purpose.

The Keychain can say three things that are not a connection: none was ever kept, the app may not have it, or what is there is no connection. Only after the first does the app show the sample. After the other two the page says 连接没读出来 and offers to try again or to pick another connection. A library the reader turns to while the Keychain is still asked stays (`shell/Sources/Shell/Held.swift`). Only reading is done away from the window: a connection is written and removed on the main thread, so the window waits while the Keychain asks something then.

Without encryption the app connects to this Mac or to a private network, and to nothing else.

To try it against the sample:

```sh
cd apps/knowledge-mac && node --import tsx pages/test/samples/serve.ts /tmp/connection.json
```

## Looking at the app without touching it

`shell/build-app.sh debug` builds a second application with an identifier of its own that can be driven by a script. It stays behind every other window. A picture is what the system puts together of that one window, so letters and see-through parts are as they are on the screen; `shell/Sources/DeepResearch/SelfCheck.swift` lists the steps.

```sh
DEEP_RESEARCH_SCRIPT="wait:2;click:.stroke|北滩;snap:because;quit" DEEP_RESEARCH_OUT=/tmp/pictures \
  "build/Deep Research Debug.app/Contents/MacOS/DeepResearch"
```
