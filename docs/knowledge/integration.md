# 新业务技术接入手册

新业务复用的是同一套知识能力，不是复制一套知识权威，也不是继承其他业务的资料与权限。业务所有者继续管理原始资料、平台身份、采集分析和经营动作；知识服务管理登记后的来源引用、知识版本、关系、研究、审阅发表、采用与反馈。commerce 的具体字段映射由其业务仓的[业务适配指南](https://github.com/cyl19970726/commerce-creative-lab/blob/main/docs/integrations/knowledge.md)维护，访问需要该仓库的读取权限。本机已签出业务仓时，对应源文件是 `commerce-creative-lab/docs/integrations/knowledge.md`。

本页给出技术接入顺序。具体字段、错误码和可调用操作以同一源码版本的 `packages/knowledge-contracts/src/index.ts` 及客户端包出口为准；本页不手写第二套 DTO。当前主线、部署和真实语义验收边界见[当前状态](current-state.md)，能力语义见[能力与接入合同](capabilities.md)。

接入前先用一个业务问题走通概念链：原件由谁持有、哪个版本和段落可读；现有认识回答什么、条件与反例是什么；新问题是否只需查询，还是需要研究候选；一次采用或拒用如何连回准确版本，反馈由谁观察并交回。普通文档可以用“规则资格与提交材料合格是否是两个前提”试走，视频可用[产品篇的 A/B→C 场景](product.md#连续两轮从-ab-到-c再接受反例)。两者使用同一知识能力，业务对象、权限与实际效果各自保留在自己的所有者处。以下工程步骤建立连接，并不自动完成该语义链的真实验收。

## 1. 准备源码、Node 24 与 workspaces

在仓库根目录工作，使用 `.node-version` 指定的 Node 24.x 和根锁文件。不要在新业务目录另建一套 lockfile，或用业务应用的包管理配置覆盖根 workspaces。

```sh
npm ci
node --version
```

独立核心仓当前没有 `.gitmodules`；根 `package.json` 的 workspaces 包含公共合同、客户端、核心、应用层、服务适配器、普通文档适配器，以及独立 API、Worker 和 Web。commerce 适配器只保留在消费仓。若从 commerce 消费仓取得核心源码，应按该仓的 submodule 引用先初始化并核对固定提交；这不是在独立核心仓执行 `npm ci` 的前提。

新业务可以在自己的消费仓实现适配器，普通文档则可先沿用本仓已有的 `@commerce/knowledge-document-adapter` 参考包；只有决定由核心仓维护的通用适配器才需要加入本仓 workspaces。包名、导出和脚本以该版本 manifest 为准；通过声明的包出口导入，不跨包读取 `src` 内部文件，也不依赖构建目录中的偶然路径。

## 2. 按依赖顺序构建

公共合同先于客户端；客户端先于 Web 和业务适配器；核心、应用层和服务适配器先于 API 与 Worker。根脚本已经表达这些顺序：

```sh
npm run build:knowledge-client
npm run build:knowledge-server
npm run build:knowledge-adapters
npm run build:knowledge-web
```

也可以运行聚合命令：

```sh
npm run build:knowledge-foundation
npm run build:knowledge-web
```

不要在 API、Worker 或 Web 内重复编译依赖来绕过公开构建入口。客户端保持浏览器和 Node 可用且不依赖 React、PG、视频处理或业务表；Web 只依赖浏览器安全入口；API 与 Worker 才装配服务端设施。独立 Web 构建不应要求视频 Worker、生产数据库或模型凭据。

定向工程回归可运行 `npm run test:knowledge-product`。需要数据库的验收使用明确、专用、可丢弃的 `TEST_DATABASE_URL`，并按项目规则设置 `TEST_DATABASE_REQUIRED=1`；不能复用业务库，也不能让缺失配置静默跳过后仍声称数据库验收通过。

## 3. 启动一个可操作的合成实例

最快的方式是使用独立演示入口。它每次创建一个新的临时 schema，只写合成资料，退出时删除 schema；必须显式提供一次性数据库，不会使用业务 `DATABASE_URL`。

```sh
export KNOWLEDGE_DEMO_DATABASE_URL='postgresql://localhost:5432/ccl_test_knowledge_demo'
export TEST_DATABASE_REQUIRED=1
npm run dev:knowledge-demo
```

另开终端启动网页：

```sh
npm run dev:knowledge-web
```

演示 API 默认监听 `127.0.0.1:4311`，Web 默认监听 `127.0.0.1:4310`。本地 `local/knowledge-product/demo/connection.json` 提供本次 `baseUrl`、`projectId`、`spaceId` 和 token；该文件含本地连接信息，不进入 Git，也不能复用到其他实例。生产构建预览可运行 `npm run preview -w @commerce/knowledge-web`，默认端口为 4312。

直接启动独立 API 而非演示入口时，至少需要以下配置；下列值只是本地占位示例，不是生产配置：

```sh
export KNOWLEDGE_DATABASE_URL='postgresql://localhost:5432/ccl_test_knowledge_api'
export KNOWLEDGE_API_TOKEN='local-only-change-me-24-chars'
export KNOWLEDGE_API_PROJECT_ID='synthetic-project'
export KNOWLEDGE_API_SPACE_IDS='synthetic-space'
export KNOWLEDGE_API_PRINCIPAL_ID='local-reader'
npm run dev:knowledge-api
```

无 writer grant 时默认是只读装配。研究执行、写者激活、来源权利和用途策略必须分别配置，不能用演示启动证明真实写入、模型研究或生产部署已获授权。

## 4. 初始化客户端并完成第一次调用

以下普通文档示例使用公开包出口。`baseUrl`、`projectId`、`spaceId` 和 token 从当前实例连接信息取得；示例资料是合成文本。先读取实例能力，确认当前实例实际开放的范围：

```ts
import {createKnowledgeClient} from '@commerce/knowledge-client';
import {createDocumentKnowledgeAdapter} from '@commerce/knowledge-document-adapter';

const client = createKnowledgeClient({
  baseUrl: 'http://127.0.0.1:4311',
  scope: {projectId: 'knowledge-synthetic', spaceId: 'synthetic-research'},
  headers: {Authorization: 'Bearer local-only-change-me-24-chars'},
});
const capabilities = await client.capabilities();
console.log(capabilities.data.mode, capabilities.data.permittedActions);
const documents = createDocumentKnowledgeAdapter(client);
```

若使用上面的最小只读 API 配置，只执行 `capabilities`、`catalog`、`query` 和 `receipt`，不要执行下面的来源写入。下面的 `contribute` 仅在带合成 writer grant 的 `dev:knowledge-demo` 演示实例执行；直接 API 的写入首调必须先按实现版本配置 writer authority 和用途策略。

```ts
const source = await documents.contribute({
  externalId: 'onboarding-note', version: '1',
  text: '第一条合成认识。\n\n它只用于验证来源和查询。',
  author: null, publisher: null, acquirer: 'local-demo',
  obtainedAt: new Date().toISOString(),
  rightsPolicyRef: 'synthetic-local-only', expectedSourceHead: null,
  sourceGroups: [], limitations: ['Synthetic demo only'],
}, {idempotencyKey: 'onboarding-note-v1'});

const result = await documents.query({
  question: '合成认识', purpose: 'exploration_reading', limit: 10,
});
const receipt = await client.receipt(result.data.readReceiptId);
console.log(source.data.ref, result.data.items, receipt.data.orderedItems);
```

这段调用完成来源登记、问题查询和读集回执读取。`source.data.ref` 是准确**来源**引用；登记原文并不自动生成或发表一条领域认识，`result.data.items` 也不能仅凭查询返回就解释成“新文档已产生知识”。相同键和相同输入重放返回同一结果；相同键配不同输入会冲突，不能换键掩盖错误。完整的采用、反馈、撤权、未知对账和数据库清理路径可执行于 `apps/knowledge-api/test/source-use.integration.test.ts`，不需要再手写一套接入样例。

另一个[真实公开文档接入样例](https://github.com/cyl19970726/knowledge/blob/main/examples/document-onboarding/README.md)使用当前 `AGENTS.md` 和 Git SHA，逐字验证真实文档的登记与读回，再执行查询、采用、合成反馈、撤权和清理。可重复运行 `npm run test:document-onboarding`；它验证真实公开文档与适配器的工程行为，不把合成任务或反馈当作第二个真实业务的效果。

### 普通文档的最小可核验链

| 交接 | 业务接入者提供 | 从现有接口取得并核对 |
| --- | --- | --- |
| 来源 | 固定文档 ID 与修订、允许托管的原文、作者/发布者、取得者、取得时间、来源组、限制、权利政策；服务端另有对应写者资格和用途政策 | `documents.contribute(..., {idempotencyKey})` 返回准确来源 `ref`；用 `client.source(ref, purpose)` 和 `client.sourceContent(ref, purpose)` 比对外部版本、正文摘要、字节和实际覆盖。参考适配器按段落编号定位托管全文；需要稳定页码或节选时，另按公共来源合同实现适配并标明未覆盖范围 |
| 查询与选择 | 当前项目/空间、获准用途、具体问题；若要记录采用，还须业务任务身份、实际选择及理由 | `documents.query(...)` 返回有界结果和 `readReceiptId`；`client.receipt(id)` 固定本次读集。对返回的**知识**引用再用 `client.document(ref, purpose)` 读准确正文，对来源引用用 `client.sourceContent` 回查；无匹配或读集为空时保留结果，不虚构结论 |
| 使用与反馈 | 实际采用、改编、拒用或暂缓的知识版本、外部任务上下文；之后提供观察、未观察项及测量范围 | `documents.context(...)`、`documents.use(...)` 和 `documents.feedback(...)` 记录可读回的使用与反馈；每次写入保留稳定幂等键，反馈关联对应使用记录。合成反馈只验证记录链，不证明文档判断正确或业务效果 |

最小工程验证是固定一份有权使用的文档，登记后按同一用途准确读回并比对原文与摘要；用一个具体问题检查实际查询范围和读集，对已有且可准确读取的知识作一次有理由的选择，再读回使用和反馈。`examples/document-onboarding` 的公开文档加合成任务可复现软件行为；真实语义研究、独立审阅发表以及真实业务行动仍需另外取证。没有获准写入的实例可先做能力、查询和已有来源的只读核对，不能把只读成功写成来源已登记。

## 5. 分清 API、Worker、Web 与适配器职责

| 组件 | 负责 | 不负责 |
| --- | --- | --- |
| knowledge-api | 认证后的项目/空间作用域、公开知识 HTTP 能力、读回执和操作对账入口 | 不因请求正文授予主体、安装、用途或写者权限 |
| knowledge-worker | 在授权、预算和方法配置内执行研究与维护，处理租约、尝试、取消和结果登记 | 不绕开应用层直接改知识 head，不把执行成功当作发表成功 |
| knowledge-web | 探索、正文、来源、历史、研究、采用反馈和返回状态 | 不内置生产知识，不保存 bearer token，不成为第二套业务规则权威 |
| 业务适配器 | 把业务来源、外部任务和反馈映射到公共 client；保存业务外部上下文身份 | 不直接写知识表、伪造审阅票据、复制知识版本权威或继承其他业务范围 |
| 来源所有者端口 | 对准确原件、版本、锚点、范围和用途作当次读取授权 | 不把一次可读当作永久发表租约，不授予采集或经营执行权限 |
| knowledge-service-adapter | 持久化来源、操作、使用和反馈，并连接原知识核心 | 不新建与 `KnowledgeStore` 竞争的版本或发表权威 |

独立 API、Worker 和 Web 的运行变量、端口及授权装配以对应实现版本为准。API 的数据库、项目、空间和 token 配置与 Worker 的研究执行配置分别核对；写能力还需显式 writer authority 和用途策略。Web 只获得用户连接所需的非机密预填值，token 不进入构建产物或浏览器持久存储。真实模型、采集、生产数据库和写者资格不是构建的前置条件，也不是构建成功后的隐含结果。

## 6. 登记来源、版本、锚点、权限与用途

每个来源先回答五组问题：

| 维度 | 接入必须固定什么 | 常见误判 |
| --- | --- | --- |
| 来源身份 | 业务域、原对象、所有者、作者或发布者、取得方式；同源组及分组依据 | 多份报告当成多份独立证据；公开可见当成可任意使用 |
| 准确版本 | 原版本引用、内容摘要、取得时间；当前选择器解析后的准确版本 | 读取时静默换最新版；登记摘要代替实际内容摘要 |
| 定位与覆盖 | 页、段、标题、秒点、字节等适用锚点；实际读取范围与未读部分 | 只读元数据当成正文已读；读一页或一帧当成完整原件 |
| 权限与可读性 | 元数据可见、内容可读、锚点可定位、撤权和重新核验；所有者未连接、禁止、不支持分别表达 | 当次可读当成永久授权；历史可读当成当前权利 |
| 用途 | 阅读、研究、创作执行等经服务政策批准的 purpose，以及必要的市场、语言或业务范围 | 调用者换用途字符串解锁；知识用途批准变成外部行动授权 |

业务原件可以留在业务域，由业务所有者提供显式认证的只读端口；普通文档也可以按托管来源政策登记原文副本。两条路径都必须固定准确版本与锚点。知识服务不跟随调用者提交的任意地址重新抓取，不继承业务平台凭据。

来源更新、撤权和内容纠错通过生命周期交接通知知识服务。外部来源在发表时仍需可证明的权利保证；无法保证跨系统撤权与本地提交原子性时，应拒绝或保留相应限制。托管来源在发表事务内重验版本和权利。来源登记成功不等于知识已审阅、可发表或可产生业务效果。

### 为按需原文回查提供独立有界端口

通用 HTTP owner 必须显式声明 `supportsBoundedContent: true`；CLI 装配对应 `KNOWLEDGE_SOURCE_OWNER_BOUNDED=1`。它只向 `/content-bounded` 发送公共 `BoundedSourceOwnerRequestSchema` 定义的请求，包含 `maxBytes`，不会回退到旧 `/content`。旧手动文本/媒体读取仍使用原入口，有界 Ask 当前只接受文本。

所有者在取正文前核对主体、用途、准确版本、元数据字节数和权限，实际读取也须受限；返回后再次确认权限。HTTP 适配器独立限制 JSON 响应流，即使缺少或谎报 Content-Length 也不能无界下载，再校验准确引用、UTF-8 字节数、内容摘要及读取保证。HTTP 流限额与正文限额口径不同，不能把它们称作数据库磁盘 IO 或全网总流量上限。

来源型引文可用 `sourceDomain` 明确 `source`、`analysis` 或 `evidence`；Wiki 缺省仍为 `source`，旧准确版本不被改写。域标记只解决回查路由，不授予外部来源准入或发表许可。高层发表服务缺少受信任外部准入保证时拒绝该类发表；真实接入还须完成准入/发表保证与用途许可，不能靠写入测试 fixture 证明这些能力。

### 用来源事件连接独立服务

程序装配 `enableSourceIngest: true` 并配置 active writer grant 后，可使用公共 SDK 的 `registerSourceEvent`、`sourceEventLookup`、`sourceEvent`、`recordEntityMentions` 与 `entityMentions`。字段以共享 SourceEvent/EntityMention schema 为准。事件键由生产端稳定保留；登记及提及写入的 Idempotency-Key 分别保持原 eventKey 与 methodVersion。事件登记需要 `ingest:write`，查询需要 `ingest:read`；提及写入还需 `ingest:mentions`，adapter 必须在服务端授权清单内。认证安装 ID 不允许由请求正文替代。

独立 CLI 可用 `KNOWLEDGE_SOURCE_INTAKE_ENABLED=1` 显式启用，并提供已有的可信 writer grant、action/adapter 配置；它不要求同时启用 synthetic research，也不会因此调用模型。`KNOWLEDGE_API_CLIENT_INSTALLATION_ID` 可指定稳定安装身份。原 owner 的有界端口及目的授权仍须独立配置，未配置时明确失败。

生产端复用自己的事务 outbox。消费者先持久意图，再按原键向核心核对或登记，确认准确输入后才推进独立游标。远端已提交但本地确认丢失时保留 pending，下一次核对原键；未知 lookup 不证明此前未提交，安全重投只限本接口同键幂等登记，不适用于付费模型。游标须绑定远端身份和认证 recoveryScope，不能把更换服务/安装后的旧 checkpoint 当成新服务的登记结果。

提及写入只受理调用方已提出的跨度，服务在固定正文限额内回查准确文本、校验字节边界和原字面，再次验权后记录。它不向模型外发材料，也没有提供自动提取质量证明。来源原件不复制到托管来源库；派生提及节选则是知识服务实际保存的资产，受原来源权限约束。

### 接入准确来源规划

显式注入 `SourcePlanner` 后，`POST /source-plans` 以固定键规划一个已登记来源事件；`GET /source-plans/:planId` 和 `/source-plans/lookup` 按原用途只读核对。调用需 `source-plans:write`、`source-plans:read` 与 `ingest:read`；只读入口需后两项。规划读取准确来源元数据与有界全文，要求 UTF-8 摘要和完整覆盖，保存准确读集、来源组、预算与提供方意图。提供方返回的安全 JSON 和已知费用先 checkpoint，再校验 proposal 与实体提及 span；回显完整来源正文的 raw 不留存。提及只属于本次 `model_proposed`、`unresolved` 计划，不写 `caller_proposed` 批次。现有注入式提供方和单测不代表真实模型 transport 或自动消歧。实现见 `packages/knowledge-application/src/source-plan.ts`。

### 接入编纂提供方

程序宿主可为 `createKnowledgeApi` 注入 `compiler: WikiCompiler`，同时明确启用 source intake、active writer 和相应 action。编纂写入需要 `compile:write` 与 `compile:read`；只有请求携带 `sourceEventIds` 时才额外要求 `ingest:read` 及来源 adapter 授权，纯 Wiki 与回答派生路径不因此索取事件读取权。SDK 提供 `compileWiki`、`compilation`、`compilationLookup`。DTO 以共享 WikiCompile schema 为准；写请求保留原幂等 key，读取及核对始终使用原 purpose。

编纂提供方只产生带 evidence ID 的 new/update/no_change/needs_evidence/refused 提案，不能自行提交变化或发表。外部模式须声明可执行的金额上限，宿主再通过 `authorizeCompilerDispatch` 明确核准资料外发；未提供就拒绝调用。本地合成提供方的工程验证不构成真实模型质量或价格证明。通用 `WikiCompiler` 负责生成；逐对关系判断由独立 `DecisionProvider` 应用负责。显式启用的协调器可以把本轮已确认双端判断作为建议送给编纂器。

读取结果区分草稿与正式待审候选：draft_ready 可能缺来源发表保证或 stage 适配器；waiting_for_review 才带 `candidate` receipt，但还不代表审阅已通过、已发表或可用于生产。新的编纂来源使用独立 wiki_compile 审阅识别；候选必须匹配实际 compilation/stageIntent/changeset，旧 synthetic 规则保持独立。不能用构造 changeset 或伪装 synthetic 标识绕过来源准入。

恢复不会再次调用提供方。未知返回后先用原 key lookup；若已存在 stage receipt，服务核验共享 request hash 与实际 changeset，再补齐账本关联。此处是恢复本地记录，不是重新 stage 或发表；没有已存候选时保持原未知/草稿状态。模型提供方本身的请求身份、原始响应及账单对账仍需真实 adapter 配套实现。

### 使用内置 Claude 提供方与通用模型调用

独立 CLI 可通过环境变量一次装配四个端口的 Claude 实现，配置、费用预留与外发规则见[运行手册](operations.md)。程序宿主也可直接使用 `@commerce/knowledge-claude-adapter`：`createClaudeModelPort` 包装预算与账本，`createClaudeAnswerer`、`createClaudeSourcePlanner`、`createClaudeWikiCompiler`、`createClaudeDecisionProvider` 产出现有端口，`createModelDisclosureAuthorizer` 产出四个 `authorize*Dispatch`。Ask 的外部提供方现在同样必须经过外发授权。规划把模型给出的逐字提及和出现序号换算为 UTF-8 字节 span，找不到原文的提及丢弃并写入 gaps；编纂按事件断言约定在首个条件写 `claim_status:verified|attributed|disputed_allegation|unsupported`。

评测对照组用 SDK 的 `modelCall`（`POST /model-calls`）：请求含 `purpose`、`label`、`system`、可缓存的 `cachedPrefix`（如全文）、`prompt`、可选 `maxOutputTokens` 和美元 `maxMoney`，结果给出文本、token 用量、实际费用、预留金额、请求与返回模型、effort 和 Anthropic request id。DTO 以共享 `ModelCallRequestSchema` / `ModelCallResultSchema` 为准。

### 从回答派生新的研究问题

先从当前有权读取的 `answered` 结果取 `answerFingerprint`，让用户选择 claim 索引并填写新问题、Wiki 页数 `limit`、分页范围和预算。调用 SDK `researchAnswer(answerId, {purpose,expectedAnswerFingerprint,claimIndexes,question,limit,maxPages,budget}, {idempotencyKey})`，对应 `POST /answers/:id/research`。服务需同时声明 `researchAnswer` 写能力与 `compilation` 读能力；请求必须具备 `compile:write`、`compile:read`，不要求调用者创建 API key。旧服务响应没有指纹时禁用此入口。

应用从原回答冻结的**完整实际读集**派生 `selectedRefs` 和 `sourceRefs`，只将所选 claims 作为研究提示；直接准确读取来源，不创建虚假的 `sourceEventIds`。准确引用总数最多 100，`limit` 只约束 Wiki 页数，来源另计。编纂器独立重验当前性、用途、来源权限与预算后才可分发；旧答案的断言不能替代新一轮依据。返回的 `answerOrigin` 记录原问题、原回答指纹和所选索引，编纂 `question` 是新问题。相同键同输入回到原编纂，改输入冲突；丢响应先用 `compilationLookup` 或原 ID 只读核对，不用新键再调提供方。

原回答因 Wiki 换版而不再能从普通 Ask 入口读取时，已发表或拒绝的原编纂仍可按原键、原用途查看历史 origin；历史 Wiki 必须保持完整且经当时用途审阅，来源当前撤权仍拒绝。新键不能借历史资格跳过当前依据检查。实现入口见 `packages/knowledge-application/src/answer-research.ts`、`packages/knowledge-application/src/ask.ts`、`packages/knowledge-application/src/wiki-compile.ts`、`apps/knowledge-api/src/index.ts` 与 `packages/knowledge-client/src/index.ts`。

### 题的账：放题、领题、看账（合同第二版，开发工作树候选）

每个空间一本账，记着还要查什么。只在配了写入权限的服务上开，三个口都是 `POST`，路径在 `/api/v2/projects/{projectId}/spaces/{spaceId}/knowledge` 下面。格子以 `@commerce/knowledge-contracts/v2` 的 `V2_PORTS` 为准。

| 口 | 做什么 | 权限动作 | 要幂等键 |
| --- | --- | --- | --- |
| `/put-question` | 放一道题。问的是同一样东西、上一级也相同，字也一样的，并成一道。只放过三样：全半角、空白、句尾的问号句号叹号 | `questions:write` | 要 |
| `/take-question` | 领一道题，带一张有期限的租约。没找到、做不了，从 `/put-back` 交代，也是这个权限 | `questions:take` | 要 |
| `/questions` | 按放进来的先后翻整本账，也能看早先某一刻的样子 | `questions:read` | 不要 |

- **三条道**：“改错的”“人问的”“自己想问的”。替人问（`from` 填 `person` 或 `chat`）的主体，身份得是人，不是人的要另有 `questions:ask-for-person`，没有就退 `QUESTION_ORIGIN_FORBIDDEN`。
- **派哪一道，分三步**，谁都不会一直轮不到：
  1. 挑道。有“改错的”，上一次派给他的又不是“改错的”，就派“改错的”。不然“人问的”和“自己想问的”一人一次，哪边没有就派另一边。库自己一圈领自己想问的，有个上限，到了就只看另外两条道。
  2. 挑档。道里按影响照 3、2、3、1、3、2 轮着派。轮到的那一档没有题，派有题的里面最高的一档。
  3. 挑题。同一档里，等得最久的先。从上一次被领走算起，不管是谁领的；没领过的，从放进来算起。人又问了一遍的，当没领过。
- **轮到哪儿，一个身份各算各的**，不看报的名字。大家共用一个轮次的话，总在同一个位置来的人，有几档永远轮不到他，那几档里也许正有只有他能做的题。他说过做不了的题，挑道挑档时都不算。
- **降档和放下**：同一道题接连两圈没带来新东西，影响降一档。已经在最低一档、又接连两圈没有，就放下（`parked`），不再派给人。为它找来的原件里出了新判断，放下的重新排队，影响回到原来那一档。人又问了一次也一样，答完过的也重新打开。
- **别的差一个字就是两道**：大小写、中间的标点、正负号、单位都照原样比，1.5 和 15、16Gb 和 16GB、HBM3E 和 hbm3e 都算两道。并错了会丢一道，没并只是多查一次，所以程序不猜。空白连着的算一个，头尾的、挨着汉字的不算。只有“问的是什么东西”那一格的名字不分大小写，和库里别处认名字一样。`about` 或 `parent` 不一样，字一样也算两道。并掉的那一道为什么问，记在底账里。放题的人没有 `questions:read`，就看不到别人为什么问：回话的 `why` 放他自己这次写的，`warnings` 里说一句。
- **影响大小由程序先算**：离最早那道题两步以内加一档；它怀疑的那条判断上面靠着别的判断，加一档，靠着三条以上加两档；最低一档，最高三档。模型只能在这上面动一档，还要写为什么，没写就不动。
- **又问了一遍**：人问的，自己想问的那道挪到“人问的”。发现写错了、过期了、预测到期了，挪到“改错的”。已经答完、放下的，重新打开。库自己又想到一次，什么都不变。
- **说哪一句错了**：`wrongClaim` 填那条判断的号和版本，题直接进“改错的”；没有就写 `null`，不能不写。只有 `from` 是 `person` 或 `chat` 的能填，指着不同判断的算两道。没有这条判断，或者填的人看不到它，退 `CLAIM_UNKNOWN`。
- **租约**：租约号只在领题的回话里给，题上只写谁领着、到几点。过了期题自动放回去，拿旧租约再来退 `QUESTION_LEASE_INVALID`，换一个新的幂等键重新领。到几点看的是真的钟：把库的日子拨快一个月，没到点的租约还在。
- **交过原件，怎么算交回**：带着租约放过原件的题，三种情况算交回：租约到点；同一个人又来领题；他说没找到、做不了。没放过原件的题，他再领一道，手上这道还是他的，到点为止。“同一个人”看的是身份加领题时报的 `taker`。
- **消化**：算交回以后，等他放的原件都做完，题才回到队里，这中间不派给别人（`digesting`）。一次领题只算一圈，不管放了几份，也不管最后有没有再说一句没找到。有一份出了新判断，这一圈就有新东西。放的是库里早就做完的原件，算一圈没带来新东西。
- **原件没做成**：做坏了、停下来等人看的，说不清里面有没有新东西，不算一圈。同一道题接连三次都这样，又没有别的新东西，就放下，等人看。
- **找过了，没找到**：`/put-back` 填 `what: nothing`、`why: not_found`，写上用什么词找过。手上没放过原件，题马上回到队里，算一圈没带来新东西。
- **这题不是我能干的**：`why` 填 `cannot_do`。题原样放回，不降，也不再给说这话的人。派题时“同一个人”看的是身份加领题时报的 `taker`，同一个身份下的别的帮手照样领得到。**三个不同的身份都这么说，才放下**，等人看；一个身份换多少个名字说，都只算一个。人再问一遍，或者为它找来的原件里出了新判断，说过做不了的这三个也能再领。大家共用一个身份的，这道题不会放下，会一直排着，要看下一条。
- **有人说做不了的，看得见**：`/questions` 的回话里有 `turnedDown` 那一格，列着这一页里两种题：还排着、可是有人说过做不了的；三个身份都说做不了、已经放下的。写着几个身份说过、最后那个人说了什么、什么时候说的。领得到的人都说过了，它就会一直躺着，所以要有人看一眼。早先某一刻的也看得到。那句话是外面的人写的，只当资料看。
- **领走就没下文的，也看得见**：同一道题接连三次被领走，每次都是租约到点了，没放原件，也没说话，就列在 `/questions` 的 `noWord` 那一格：接连几次、最后一次是什么时候到点的。题不放下，照样轮着派，不然一个身份领三次不说话，就能搁下别人的题。有了下文就从头数：放了原件、交回来、说没找到、说做不了，到点以后补说一句也算。只是又问了一遍，不算下文。
- **租约到点了才想起来说**：`leaseId` 填 `null`，只收 `not_found`。词存下，题的状态不动。同一个人、同样的词和话，再来一遍不会存两份。没领过这道题、又没有 `questions:read` 的人，回的是 `QUESTION_UNKNOWN`。
- **前面的人找过什么**：回话里 `tried` 那一格，最新的在前，最多 20 次；同一个人说过一样的，只列一次。那是外面的人写的话，只当资料看，不是吩咐。
- **只会写报告的，领不到题**：`can` 里只填 `write_report`，回话总是空的。现在的题都要先找东西。
- **带出来的页**：题挂在某一页上，领的时候带上那页现在的正文，前提是领的人读得到。那页或者被说错的那句没读到，题照样给，`known` 里少那一样，回话的 `warnings` 里说一句。
- **要不要原样再试**：新口只有 503 的 `retryable` 是 `true`。409 是撞上了，不改点什么，再送一遍还是撞。
- 账不改 epoch，不让任何页失效。

### 放原件、读原件、搜原文（合同第二版，开发工作树候选）

路径和认证同上。读原件、搜原文一直开着；放原件只在配了写入权限的服务上开。

| 口 | 做什么 | 权限动作 | 要幂等键 |
| --- | --- | --- | --- |
| `/put-back` | 放一份原件进来，可以写明是为哪道题找的；没找到、做不了，也从这里说 | 放原件要 `sources:write`，另要那个来源接口和使用规则的权限；没找到、做不了要 `questions:take` | 要 |
| `/read-source` | 读一份原件：标题、特征、每一段的原话、每一段是听谁说的 | 能读这份原件就行 | 不要 |
| `/search` | 拿一句话找原文，回来的每一段都带着能引的号 | 只找得到自己能读的原件 | 不要 |

- **现在收原件，和“没找到、做不了”**（见上面那一节）。`what` 填 `report` 或 `withdraw`，退 `PUT_BACK_KIND_UNSUPPORTED`。只存地址的原件和调用者反馈切不成段，正文全是空白的没东西可读，都退 `PUT_BACK_TEXT_REQUIRED`。
- **存不下的字先拒**：空字符、半个表情（落单的代理项）数据库存不下，退 `TEXT_NOT_STORABLE`，写明是哪一格、第几个字。老的登记接口也一样。
- **一起成一起败**：核题、存原件、标题、特征在一个事务里。存好以后才起后面的活；后面的活没起来，回 `PUT_BACK_UNFINISHED`，`commitStatus` 是 `committed`，拿原来的键再送一次就补上。
- **同一份再送一次**：同一个人、内容没变，就回原来那一份，不出新版本，不让任何页失效。`expectedSourceHead` 填现在这一版，标题和特征照新送的改；填 `null` 也收，但没看过现在是什么样，只补还空着的，不盖已有的。填 `null` 的时候，`acquirer`、`limitations` 和版本的叫法不一样也算同一份，库里留原来写的；这回写的 `limitations` 有没存下的，`warnings` 里会说；要存，就放成新的一版，`externalVersion` 换一个，原来的 `limitations` 一起带上。内容变了又没写现在是哪一版，退 `SOURCE_HEAD_CONFLICT`，话里写明现在是哪一版，只有放它的人听得到。改了发布者，`record.provenance` 里仍是当初报的，特征里才是新的。发布者和日期也算特征，改了照收；没填的不算改。同一版的内容变了，退 `SOURCE_VERSION_CONFLICT`。
- **送新的一版**：靠着上一版的页要重新看，和老的登记接口一样。
- **特征记在谁名下**：人填的，后来的模型和程序都改不动，别人再送一次也改不动。模型只能改自己填的，人可以改模型填的。没登记型号的智能体不能带特征，退 `FEATURE_MODEL_REQUIRED`。没采用的不会单说，读一次就看得到。
- **读不到的**：没有这份、撤回了、不在读者名单里，回的都是同一句 `NOT_FOUND`。这一段是听另一份原件说的、而那一份读不到，`heardFrom` 就空着，`limitations` 里写“另有出处，你看不到”，不给它的号。
- **搜是照字面找**：把话拆成词，段里对上的词越多、越长（四个字封顶），排得越前；“5月”“2%”这样的分量轻，只在别的词一样多时分先后。换个说法找不到，近义词也找不到。只找每份原件最新的一版。带数的（5月、2%、5 GW）和一个字母带一个字的（A股）整个找，中间有没有空格都算，问“2月”不会找到“12月”，问“12月”不会找到“12%”；年份，还有后面跟着别的字的数（“12艘”里的 12），光数也找，分量一样轻，只有一位的不找；字母连着写在数后面的，后面可以再有字母，问“16G”会找到“16GB”。拆不出词的，整句照字面找。
- **标题对上了，不等于找到了**：正文里没有、只在另外填的标题里有的，排在正文后面，有空位才带，带的是那份原件的头一段，`warnings` 会说最后几段是这样来的。先读原文，再看用不用。
- **没找到不等于没有**：回话的 `warnings` 会说这次漏了什么。只有一个字，没法搜；拆不出词，只照字面找了整句；话太长，只用了前面的词；还有几份原件没切成段，没找过。读不到的原件不会提。
- **`sentences` 现在总是空的**：第二版的页还没有。判断要到 `/claims` 里翻，那个口只在配了写入权限的服务上开。
- `putBack` 的请求里没有 `purpose` 这一格，要写在网址参数里，不写按 `exploration_reading` 算。
- 每一段上写着哪些判断靠着它（`leanedOnBy`），换掉的、撤下的不算，读的人看不到的判断也不列。

### 倒判断、倒变化（合同第二版，开发工作树候选）

路径和认证同上，只在配了写入权限的服务上开。

| 口 | 做什么 | 权限动作 | 要幂等键 |
| --- | --- | --- | --- |
| `/claims` | 按写进来的先后翻全部判断，每一版都在，也能看早先某一刻的样子 | `claims:read` | 不要 |
| `/changes` | 按先后翻每一次处境变化：从什么变成什么、因为什么 | `claims:read` | 不要 |

- **冻住的是写下的话**。独立来源几个、把握、处境都是算出来的，另放，每变一次记一行，只加不改。每一行的时间不早于上一行，钟拨回去也一样。
- **独立来源怎么取来数**：引到的原件、同一份稿的别的几份、段落说的是听谁说的，一手一手取全了再数。没人引过的照抄稿也算在内，它说得不一样，这一段就算查不到。同一份原件前后两版署的名字不同，两个名字算一个人。早先没存特征的原件，写判断的时候先补上。
- **写和审要两个身份**，同一个身份退 `CLAIM_SELF_REVIEWED`。没有往里写判断的口，只有服务自己能写。
- **审的是哪一稿，进的就得是哪一稿**：先找过反对的，再审，没找过就填 `null`；审的人放行时带上稿子和“找过哪些反对”合起来的指纹（`claimFingerprint`），哪一样改过一格都对不上，退 `CLAIM_REVIEWED_ANOTHER_DRAFT`。哪一刻知道的（`learned`）由服务填，稿子里带了就退。
- **一次可以进几条**，最多 50 条，要么都进，要么都不进。两条打架，由写的那一步给两边各写一笔，这样一起送进来；程序不替它猜。
- **同一个幂等键只算一次**，进账和定输赢都要。
- **换一句**要写明是说错了、情况变了，还是同一句话多了支持、多了反对、少了支持。后三种一个字都不许动。
- **塌了往上传**：靠着的那句倒了，上面的全部变成 `needs_review`，变化里写着是因为哪一句。
- **撤了一份原件，也一路往上传**：靠着它的、再上面的，重算时全标。还没重算，新判断也靠不上去，退 `CLAIM_BASIS_SOURCE_WITHDRAWN`。
- **靠着的预测说中了**，靠着它的那条照旧站着，要重看时换一版也照样能靠它；新写的判断不能靠它。说中以后又被改正，靠着它的那条要重新看，改靠新的那一版。
- **撤了一份、剩下的还撑得住**：换一版，`why` 填 `less_support`，一个字不动，只去掉撤了的那份的段。去掉的不是撤了的，退 `CLAIM_NOT_LESS_SUPPORT`。靠着它的判断要重新看。
- **再看一遍还站得住**：话一个字不动，靠的换成最新一版，`why` 填 `more_support`。只因为它才亮的，重算时自己灭。
- **反对的那份撤了，反对就不算**，处境重算，那一行还留着。
- **太久没人看**：过了 `reviewAfterDays`，这一条变成 `needs_review`，不往上传。
- **预测没到日子，不能判没说中**，退 `CLAIM_NOT_DUE`；提前说中可以判。
- **箭头要两家才成立的**，只数查得到的，查不到的那一个不算。
- **读不到的**：判断引的原件里有一份读的人看不到，这条判断和靠着它的都不出现。

#### 放进去的原件，自己变成判断

配了两个模型（见[运行](operations.md)）以后，原件存好，库就自己往下做，回话里带一个 `job`。没配，或者写的人不管这个分库，`job` 是空的，原件只存着。

- **一份原件一个活**：同一版再送，还是那个活，不会做两遍。做坏了的再送一次，重新排队。
- **按圈做**：一个分库同时只开一圈。回话之前圈就开好了。圈结束不等于做完：到了上限、模型问不了，圈也会结束。
- **先做谁的**：题上写着是改错、人问的还是库自己想的，就走哪条道，先后也按这个。没带题的，人放的算人的，别的算库自己的。
- **到上限就停**：一圈最多 40 次、一天最多 200 次模型调用。一圈的次数用完，剩下的活还在，当场接着开下一圈，一天最多 5 圈。一圈至少要够做一截，也就是 12 次，配得比这少就不启动。每一截开工前先看这一圈、这一天剩的够不够 12 次，不够就不开；做的时候每一次再核一遍，到顶就停，不多花。人又放了新原件，总能再开一圈，但一天的次数不会多出来。
- **次数怎么分**：一天的一半留给人。另一半里，库自己想的最多用一半，剩下的留着改错。
- **读不到、不准给模型看、用途不对**：再做也一样，直接停下等人看。别的毛病都再试一次。
- **断了接着做**：正做着的那一截从头重做，做完的不重来。同一截两次都坏，或者两次都把程序带倒，就停下等人看。
- **没做完的，下一圈再来**：写的人那边有一格填错被扔掉、有几条用了同一个号，这一截就算没做完。审不出结果的不算，只留一笔“要人看”。能用的判断照收，这一圈不再碰它，下一圈从头再做一遍。做了三次还这样，就停下，留一笔“要人看”。人再送一次，重新数。
- **库里已经有的那句，不再收**：话一样（标点空格不算）、引的段库里那条都有、旁边各格不打架、还站着，**而且这回什么都没多说**，才算已经有了，记一笔；靠它的，改靠库里那条。没引段的，看它靠的判断是不是库里那条都靠着。
  - 各格是范围、日子、数和怎么数的、谁推着谁、预测怎样算对、谁的看法。两边都填了又不一样，是两件事。
  - **多填一格、多靠一条，也照收成新的一条，两条都留着**，另记一笔多了哪几格。没写怎么数的那个数撑不起别的判断，后来写上了的要进得来；库里没写哪个码头，这回西码头、东码头各一条，两条都要。
  - 写的人自己说“和那条是同一件事”，话照抄、又没有新的段要添的，也按这条比；没有写段的，用那条的段。换了说法的，信他，记一笔。
  - 库里有好几条对得上，先挑各格一字不差的；没有，就分不清是哪一条，当新的收。
  - 数乘出来再比：5 万箱就是 50 千箱，不是 50 箱；100 MW 不是 100 GW，5 千克不是 5 克。除号、“每”后面的倍数要除：5 元/千克不是 5 千元/克。
- **一条被拒，不连累别的**：做出来的几条一条一条进账。门没放行的那条、靠着它的那几条不进，各记一笔为什么；别的照进。
- **准许同一家审的分库**：启动时说一声是哪几个分库。写和审真是同一家的，每条判断另记一笔。
- **模型问不了**（没登录、到了限额、连不上）：这一圈结束，活放回去，隔 15 分钟再试，接连不行就越隔越久，最多 4 小时。歇着的时候又放进来的，当场试一次，不行也不算接连。
- **同时最多做三个分库**，每个占一条数据库连接。还有分库排着，就做完一截换下一个。
- **数据库断了**：程序还在的时候，手上那截不记成原件的错，连上以后先放回去再接着做。程序也停了，就分不清是谁的错，照记一次。只有手上还拿着这一截的那一次，才写得进、放得回。
- **看进度**：`rounds` 给最近几圈，每圈花了多少、多了和改了哪些判断。带着题号问，只列这道题的，加上不属于哪道题的。要有 `rounds:read`。
- **看还剩什么**：同一个回话里的 `unfinished`，列出还没做完的原件，不分哪道题。`count` 是 0，才是手上没活。放进去时拿到了 `job`、现在不在里面，就是做完了；可 `count` 比列出来的多的时候，不在里面不算做完。撤回了的、放进去时没拿到 `job` 的，也不在里面，那不是做完了。只算这个人读得到的，最多列 100 条，停下要人看的排最前。`reason` 只给一个代号，不带原文。

| `why` | 为什么还没做完 | 要人做什么 |
| --- | --- | --- |
| `being_done` | 正在做 | 等 |
| `in_line` | 这一圈里排着队 | 等 |
| `next_round` | 等下一圈 | 等，几分钟一看 |
| `day_used_up` | 今天的次数或圈数用完了 | 等到明天 |
| `models_unavailable` | 模型问不了，过一会儿自己再试 | 看 `reason`，要登录就去登录 |
| `needs_person` | 停下了 | 看 `reason`，弄好了再送一次 |
- **哪天算哪天**：圈按库的日子算，调用次数按真的日子（UTC）算。

#### 一截原件里面怎么走

一次给一截原件，最多 12 次调用：填每段听谁说的、提判断、审、按毛病改一次再审，两个数打架时再比一次数法。

| 活 | 默认型号 |
| --- | --- |
| 填每段听谁说的、比两个数的数法 | Haiku |
| 提判断、按毛病改 | Sonnet |
| 审判断 | Haiku |
| 画箭头的，再审一道 | Sonnet，另开一次，不告诉它前一道怎么说 |

- **写和审不是一家**：启动时核一次，每条判断进账时再核一次（`CLAIM_SAME_MODEL`），看的是真正答话的型号。分库的规矩 `reviewerModel` 可以放开；写和审是两个身份，这条没有开关。
- **画箭头的要两道都放行**。两道都审完才退回，写的人一次改完。
- **程序先过一遍**：段号在不在、箭头写没写哪一段说的、解释靠着哪几条。过不了的不送审。
- **审的人说的话要有出处**：每条要命的毛病、每支判“原文明说”的箭头，都要抄一截原文，写明哪一段。程序去那一段里找，只放过空格和全半角。找不到，那条不算数，写的人看不到，只记下来。
- **不算数不等于过**：剩下的撑不起这个结论，就重审一次；再这样，停下等人看。同一条说了两遍，或者说箭头是拼的又放行，也算没审。有一格填错被扔的，那条判断这一轮就算没审，不看剩下的；认不出说的是哪条的，这一轮审的全算没审。
- **“原文里没有”没话可抄**：引文空着，写明看了哪几段；一段都没看的，也不算数。
- **数和日子要查得出**：判断的话和格子里的每个数、每个日子，程序先去撑它的段里找。格子是范围、数的是什么、单位、怎么数的、箭头两头的名字、哪段日子、哪天见分晓、把握、预测看什么和怎样算对算错；去哪看、谁说的两格不找。换了写法算同一个，像“5 万”和 50,000、“一成”和 10%、120 万千瓦和 1.2 GW、`1Q26` 和 2026 年第一季度。数的东西不同不算，像“三年”和“三号”；两边都看得出单位的，差一级（300 MW 和 300 GW，0.38 元/千瓦时和 0.38 元/兆瓦时）、币种不同也不算；涨跌反了不算；财年不顶自然年。判断只写“元”的，当人民币：原文写明是港元、新台币的，不算；原文也只写“元”的，算找到，是哪国的由审的人看。段里说着财年、“止年度”的，判断光写一年，段里也要光写着那一年，那年里的某一天不算；截到 12 月的就是自然年。每千、每百万 token 的价钱，除到一个 token 再比。条目编号、脚注号、图表号、钟点不当数。整月、整季、整年的，原文要说的是那一整块。段里没写年份的，取离发布那天最近的一年。要加减换算的，程序不算，当没找到。“十几家”“两年半”“年底”这类读不成一个数、一个日子的，原文有一样的字才算找到。
- **没找到的，审的人逐个抄出原文**，两道审都一样要。少交一个、抄的不在那几段里、抄来的那截写的是别的数，都不算放行。抄来的那截，程序放回原文里再对一遍，单位截掉了也看得见。时长换成天来比（24 个月和两年），说得粗一点的最多差百分之五（49,870 和近 5 万）；判断比原文说得还细，不算。差着“万、million”的，同一段里真写着才算，像表头。那一截里没有数的，只能顶十以内、一个个点了名的件数，和一半、一倍这类说法，顶 0 的要写着“没、无”；顶日子的，要有“昨天、上周三、还要两年”这样的字，远近先后也对得上。审的人看过那几段、说原文没有的，打回去改；挪到别的格子里，照样要找。解释和预测的数，去它靠着的那几条引的段里找，一层层往下都算；旧判断的话里有、它引的段里没有的，不算。说和旧判断是同一件事的，新来的段里也要有。找到了只说明原文有这个数，说的是不是这件事，还是审的人看。
- **漏掉的反话**：审的人指出来、原话对得上的，直接挂到这条判断上。旧判断真的靠着那一段，旧的那条也挂上。只用它指的是哪一段，它的话不进库。
- **反对跟着那句话走**：改了别的格、只动了空格和标点，照旧挂着。话真改了，不再挂，记一笔“上一回有这条反对”。
- **夹着命令的段不能引**：引了的退回去换一段；没有别的段说这件事，停下等人看。段号外面套了括号、多了空格、写成全角，照样认；还认不出是哪一段的，这一截一条都不收，等人看。
- **看法摆出说在哪一段**，连左右几段，审的人核是不是那个人说的。库里的看法也一样摆。
- **两个数说是数法不同，要写明哪一格**：数的东西、单位、范围、日子、怎么数的。程序去核那一格，两边都写了、写的又不一样，才把反话去掉。核不上，两边照旧标着打架。
- **审过那一刻就记指纹**。往后只许两样：加反对的段，去掉上面核过的那条的段。每动一次当场重记；别的地方变了，当场报错。
- **改过的当新写的**，连靠着它的那几条一起再审。改一次还不行，就不要了。
- **原样交回来的，毛病还算毛病**：停下等人看。只有一种再审一次：底下那条也因为同一段被挑过，又改过了，它自己没引那一段。底下那条改的是别处，不算。只添标点、空格，算原样。
- **靠着的那条转给了人，它也等着**：一起转给人，写明在等哪一条，不算不要。底下那条真不要了，它才不要。
- **填了不认识的词，只扔那一条**，记下是哪一格、填了什么，别的照收。写的人那边扔过东西，这一截就算没做完（`unfinished`），要再做一遍。几条用了同一个号，都不要，也算没做完：别的条靠它时，不知道说的是谁。
- **名字原文里要有**：“听谁说的”填了原文里找不到的名字，当作追不到头。后面的段更正了前面，听更正的。改名要两个名字都在那一段里。
- **交出去的次序就是进账的次序**：先是被靠着的，再是靠着它的；换掉旧判断的，排在还靠着旧判断的后面。绕成圈、怎么排都不行的，退回去改。

### 看图：谁在推着这道题（合同第二版，开发工作树候选）

路径和认证同上，只在配了写入权限的服务上开。

| 口 | 做什么 | 权限动作 | 要幂等键 |
| --- | --- | --- | --- |
| `/map` | 给一道题的图：什么在推它、什么在拦它、哪里还没人答得上 | `claims:read` 加 `questions:read` | 不要 |

- **图不存**。每次从判断、题、圈三本账现算，算法就是合同里的 `buildDriverMap`。拿 `/claims`、`/questions` 翻出来的全部自己算，得到的是同一张图。
- **两样权限都要有**，因为图上既有判断也有题。少一样退 `CAPABILITY_FORBIDDEN`。
- **读不到的不上图**：引了他看不到的原件的判断，和靠着它的，都没有。只有这些在动的那一圈，也不会出现在 `goBackTo` 里。
- **回到以前**：`asOf` 填 `goBackTo` 里的一个时刻，就是那时候的图。每一圈结束算一张，和上一张看着一样的不列。上一圈结束以后又变了的，按最后一次变动的时刻再列一张。圈号是那一刻走到的那一圈，拿它回去，图上写的也是这一圈。
- **`round`** 是那一刻走到第几圈，还没有圈就是 0。一圈结束、下一圈同时开的那一刻，算结束的那一圈。
- **`changed`** 跟上一圈结束时比。第一圈没有可比的，都不标。
- **图上的东西没有自己的页**。`pageRef` 是判断里写着的，没写就空着，服务不造。点开要看的是撑着它的判断和原文，用 `claims`、`readSource` 取。
- 题不在这个分库，或者那时还没有这道题，退 `QUESTION_UNKNOWN`。
- 请求里没有 `purpose` 这一格，要写在网址参数里，不写按 `exploration_reading` 算。

### 接入维护任务、周期 Lint 与判断端口

宿主显式启用维护能力和 active writer grant，并授予 `maintenance:write` 才可调用 SDK 的 `collectMaintenance`、`lintWiki`、`cancelMaintenance`；`maintenance:read` 用于 `maintenanceTasks`、`maintenanceTask`、`maintenanceFindings`。收集按来源/知识事件流推进独立游标；Lint 按 `cycleKey`、`shardCount`、`shard`、`methodVersion` 与当前页头 UUID 游标推进。对下一页继续使用相同周期与分片输入，检查 collect 的 `hasMore` 或 pass 的 `complete`；不要把每页当成新 SDK 幂等写请求用同一个 header 键重放。HTTP/SDK 的字段与限额以共享 schema 为准。

Lint 只提供七种结构或审阅提示。`findingCount` 是持久累计数，`findingIds` 是至多 1000 个的最近页预览；需要全部发现时按原用途分页读取 `maintenanceFindings`。`startEpoch`、`observedEpoch`、`omittedReasons` 和 `incremental_current_heads` 表明这是变化中的当前页头增量遍历，后加入的较小 key 或期间换版可能未覆盖。新周期重新扫描；不能把一次完成解释为时间点快照或自动矛盾检测。

宿主若要执行维护任务，须另行注入 `MaintenanceProcessor`；默认 Worker 只收集事件并运行元数据 Lint。逐对判断须显式注入 `decisionProvider` 和 active writer grant；调用 `judgeRelation` 需要 `judgments:write` 与 `judgments:read`，`judgment` / `judgmentLookup` 按原用途只读核对。外部提供方还须宿主授权资料外发及可执行的模型/金额预算。结果只是待审提案，不自动发表关系。Jev/OpenAI codec 只处理 wire data 的编码与解码，没有 SDK、网络、密钥或真实模型 transport。

协调器需显式配置 `compiler`、`enableSourceIngest`、`enableMaintenance`、`coordinationPolicy` 与可信 writer grant；来源事件路径另需 `sourcePlanner`。可注入独立 Worker 的 `maintenance.processor`，CLI 默认仍只运行元数据维护。当前协调器受理单一准确来源事件的 `source_research`，也可受理无新来源事件、带准确当前 Wiki `subjectRef` 的 `relation_check`。前者先规划来源，再以 v2 发现有界旧页；后者从准确 Wiki 的标题、身份键和别名发现有界候选。两者最多三次有类型判断，最后将本轮真实读过的双端作为编纂提示。策略将最多五分钟的总期限及金额、模型调用和读取额度分配到固定子步骤，确认回执后累加，不能把未知费用当零。`GET /coordination-runs/:runId`、`GET /coordination-runs/by-task/:taskId` 与 SDK 用于查进度；`POST /maintenance/process-one` 推进一个任务，不把同一写 header 当成下一页。每步原键、请求和预算持久固定，未知时只 lookup，不重新分发提供方。普通任务 reason 不包含私有模型内容；协调详情及计划每次读取都重新核来源资格。实现见 `packages/knowledge-application/src/coordination.ts` 与 `apps/knowledge-api/src/index.ts`。

独立审阅的批准或拒绝在同一事务结束编纂、协调运行和维护任务；两种决定均使任务完成，但 `compilationOutcome` 区分结果。运行中的租约不被抢走，过期 ACK 依据真实发表或拒绝记录核对，旧执行端只收到规范状态元数据。当前 Wiki 的周期语义任务发现与纯 Wiki `relation_check` 已在开发工作树接线；失效旧 Wiki 的 `recompile` 仍保持 queued。统一实体消歧、自动挑选答案入维护任务、跨键缓存、无变化提案独立审阅、外部发表保证和完整收件箱仍未完成。

### 接入周期语义扫描与纯 Wiki 关系任务（开发工作树候选）

宿主显式启用 `enableMaintenance`、协调策略、可信 writer grant 与维护 read/write action 后，API 的 `POST /maintenance/semantic-sweeps` 用公共 `SemanticSweepApiRequestSchema` 每次推进一个分片的一页，`GET /maintenance/semantic-sweeps/:passId` 按原 purpose 只读核对。SDK 提供 `runSemanticSweep` 和 `semanticSweep`；字段与 1–100 页限额、1–10000 任务上限以公共 schema 为准。身份、安装、项目、空间、用途与周期/分片/方法版本共同约束 pass；同周期修改 `maxTasksPerShard` 会冲突。`taskCount` 是累计创建数，`taskIds` 只预览最近一页最多 100 个，需按 `maintenanceTasks` 分页看全部任务。到上限时若仍有未扫页头，`limitReached` 为 true 而 `complete` 为 false。游标和任务同事务提交；`incremental_current_heads` 与 epoch/遗漏原因说明它不是时点快照。

程序 Worker 须明确配置 `maintenance.semanticSweep:{cyclePrefix,shardCount,limit,maxTasksPerShard}`，并注入 `kinds` 含 `relation_check` 的 processor；按 UTC 日组成周期命名空间，逐片推进。现有 CLI 默认只装配元数据收集、结构 Lint 与可选搜索投影，不启用该语义扫描，也没有真实提供方。扫描只是元数据任务生产；只有任务处理器执行时，才准确读 `subjectRef` Wiki 正文，从标题/身份键/别名做 v2 词项召回，有界读其他 Wiki，经可选 `DecisionProvider` 至多三组判断，最后让 `WikiCompiler` 用实际选中的准确 `selectedRefs` 编纂。词项未重合的概念关系可能漏召；不足两份已读 Wiki 时留 `needs_evidence`，不能推断无关系。

`WikiCompileRequestSchema` 允许 `sourceEventIds:[]`，条件是 `selectedRefs` 非空、各引用具有 canonical digest；同版本选区去重并受全局读页和字节预算约束。任务保留原键和固定子步骤请求；共同期限至多五分钟，父级模型调用、读量、费用上限约束各步骤。外部模型还须显式 transport、外发授权及可执行预算；缺少这些不会由周期扫描自动补齐。结果只形成待审候选，独立审阅和发表规则不变。当前仅有定向用例，完整回归和真实语义验收待补，见[当前状态](current-state.md)。

### 接入当前页检索投影维护（2026-11-02 本地候选）

API 需显式 `enableMaintenance` 与可信 writer grant；`maintenance:read` 开放 `GET /maintenance/search-index`，`maintenance:write` 开放 `POST /maintenance/search-index`。SDK 对应 `searchProjectionStatus(purpose)` 和 `rebuildSearchProjection({purpose,limit,restart}, writeOpts)`；`limit` 为 1–5000，`restart` 必填。服务从认证上下文确定项目与空间，请求不能指定另一作用域；用途须与认证用途一致。状态包含 `formatVersion`、`ready`、`complete`、`lastObjectId`、`scanned`、`blockedRows` 与 `updatedAt`，尚无空间状态时读取可返回 `null`。一次 POST 只推进一批，不是全库重建的成功承诺；下一批应读取进度并发起新调用，同一个写入 header 键不保证重放同一页。合同与接线见公共 schema (`packages/knowledge-contracts/src/index.ts`)、SDK (`packages/knowledge-client/src/index.ts`)、API 路由 (`apps/knowledge-api/src/index.ts`)和维护应用权限 (`packages/knowledge-application/src/maintenance.ts`)。

Worker 的维护配置可选 `searchProjection:{limit}`；CLI 显式维护模式默认每批 100。投影页头与修订变更在同一数据库事务通过触发器更新；直接修改缓存会使空间失去 `ready` 并清空重建游标。重建在项目锁内分页、清理仅存于缓存的孤儿项，并在标记 `ready` 前核对当前页头覆盖及格式；超大字段导致 `blockedRows>0` 时，修订内容变更后再核对，不应无进展忙转。查询投影路径仍调用原 SQL 评分，未就绪或不适用时整次回退，不能把预筛命中数解释为已获用途许可或来源权利。实现见核心投影 (`packages/knowledge/src/wiki-search-projection.ts`)、检索 SQL (`packages/knowledge/src/store.ts`)与Worker 装配 (`apps/knowledge-worker/src/index.ts`)；操作步骤见[运行说明](operations.md)。

## 7. 查询、研究、采用、反馈与变化

按以下顺序接一条完整使用链，每一步都保留上一步的准确引用：

1. **发现能力与范围。** 读取实例能力、项目/空间、可用用途和写入口限制；不要以静态文档推断该实例已开放全部能力。
2. **查询与阅读。** 提交有界问题，读取相关知识、准确版本、关系、来源路径、分页和遗漏原因。普通查询不隐式采集、收费研究、采用或发表；有界无匹配不等于全库没有知识。
3. **保存读集。** 需要复用本次阅读时，持久化阅读回执，固定实际对象、版本、顺序、范围和当时判断。以后访问仍检查当前权限。
4. **发起研究。** 联读明确旧版发起研究，保留触发问题、预算、读集与结束理由。研究结果是 `candidate`、`no_change` 或 `needs_evidence`；执行受理、研究结果、审阅与发表分别追踪。
5. **候选、审阅与发表。** 普通业务调用者提交候选并请求审阅，不直接发表。独立审阅和唯一发表入口核对准确输入、写者资格、依赖、页头、取消状态和来源证明。
6. **记录使用。** 实际采用、改编、拒用或暂缓时，记录准确知识版本、外部任务身份、用途、理由、条件和改编。只读不自动产生采用，采用不证明已经执行。
7. **记录反馈。** 保存真实观察、未观察项、测量范围、成本和解释，关联原使用记录。反馈不会绕过研究审阅直接改正式知识。
8. **读取变化与维护结果。** 沿原用途查询修订、无变化、待补证及反馈处理关系；新查询使用当前有效版本，历史任务仍按当时准确记录解释。

### 一份产物引用多个知识页时记录采用（K7）

`recordUse` 只接受一张读取回执，`considered` 中的每个引用都必须在这张回执里。一份草稿引用多个知识页时，先用 SDK 的 `documents`（`POST /reads/exact`）一次精确读取最多 20 个版本：每个引用都必须带 `contentDigest`，不能重复，全部按请求顺序返回；任何一个版本不可用就整体返回 `NOT_FOUND`，不签发回执。回执的 `request.kind` 为 `exact_set`，有效期与其他读取回执相同，应在读取后立即记录 use。

发布反馈由另一个主体、另一种用途发出时，反馈可以 `useId=null`，直接列出采用过的页面；同一份产物的 use 与反馈用同一个 `ExternalContext.externalId` 关联。反馈里任何一个页面的来源已撤回时，整条反馈返回 `FEEDBACK_ACCESS_REVOKED`，去掉该引用后重发即可。

### 从编纂候选进入独立发表（本地候选）


先读取 `candidateView(candidateId,purpose)` 核对准确修改前后、来源组及 reviewIssues，再以准确 candidateId/contentHash 请求票据。不同获准主体请求同一准确目标会取得同一票据。审阅者使用 `decideReview` 明确理由、决定和 expectedDigest；自审、错用途/摘要、过期head及新增未声明审阅条件都会被拒绝。`sourceReaderIds` 是服务器可信配置，声明注册来源的读者，不能从请求正文或审阅 action 推断权限。

在本地事务来源路径，独立审阅者和原提出者的准确来源资格在发表事务内一并核验。单一事务原子写 review、publication、head、票据及 compilation 终态。故障后保留原键，通过现有 lookup/票据/候选核对；不会重调编纂器。旧票据同键回放仍绑定原用途/摘要并重新核来源权限。

对 published/rejected 的编纂记录，服务使用完整但不必仍为current的历史Wiki资格；关键来源撤权仍拒绝。普通问答/采用仍须当前资格，不能把历史可读误当可采用。实现及合成两轮证据见[持续回执](evidence/wiki-loop-implementation-20261102.md)；真实模型与语义独立性仍待授权材料和实际评估。

## 8. 幂等、撤权、取消与未知结果

所有写操作使用稳定幂等键并保存原始请求摘要。相同键和相同输入返回同一操作结果；相同键配不同输入是冲突。客户端不盲目自动重试。

- 本地合同校验失败属于 `not_committed`，修正后可以形成新的有效请求。
- 请求已发出但响应丢失、响应无法验证或提交状态不明时属于 `unknown`。保留原输入和原键，通过操作 ID 或原键对账；查无记录本身也不是未提交证明。
- 对账完成前锁住同一意图的新提交，不换键重发外部调用。前端可以保留用户输入，但不能把超时显示成失败或成功。
- 取消只是请求。等待执行端确认，已经发生的费用和外部结果保持可见；已取消、取消中、执行成功、候选形成和正式发表是不同状态。
- 来源撤权后，新的读取、使用、反馈重放和变化访问重新检查权利。历史审计记录可以保留，但不能因此继续返回已无权的正文或摘要。
- 无法确定外部是否执行时，保留未知范围、调用账本和对账路径；不能把费用填零，也不能通过取消、换方法或换键清除未知。

用途贯穿反馈、使用关联、操作查询、阅读回执、研究、审阅和取消。对账携带原用途，不能用另一项已获批用途访问旧操作。

## 9. 共享 schema 是唯一接口权威

公开 DTO、运行时校验、合同版本和提交状态由 `@commerce/knowledge-contracts` 统一定义；客户端在发送和接收时校验。业务适配器从该包及其公共类型导入，字段参考和示例从同一版本生成或校验。

不要手写平行 DTO、从 HTTP 示例复制接口、自行放宽必填条件，或在业务侧另造一套 `commitStatus`、研究结果和用途枚举。需要新增字段时，在同一实现变更中更新共享 schema、客户端、服务端校验、适配器和合同测试，并说明兼容策略。旧 `KnowledgeRef` 等存储身份保持原语义，传输 provenance 不构成第二套对象 ID。

Schema 能证明形状与边界，不证明跨字段授权、来源租约、发表 fencing 或认知内容正确；这些仍由应用层、核心与独立审阅负责。

## 10. 普通文档业务端到端接入

以下流程不要求视频、采集平台或媒体 Worker：

1. **选定一组有所有者的文档。** 使用合成资料或有明确授权的隔离副本，记录业务文档 ID、固定修订、摘要、作者/发布者、用途与可读范围。
2. **实现文档来源适配。** 提供固定修订的原文或允许节选，以及稳定页段/标题锚点；不支持全文时明确返回实际节选与未覆盖部分，不伪造完整读取。
3. **登记来源。** 通过 K02 和公共 client 登记准确版本、外部上下文、来源权利和用途；重复提交验证幂等，改变版本则产生新的准确引用。
4. **建立可回答问题。** 选定一个能由文档支持、同时包含条件或反例的问题；保留“直接阅读这些文档”的答案、读取量和成本作为对照。
5. **查询并回查。** 通过 K03–K05 找到相关知识，打开准确正文和来源锚点，核对范围、限制、分页与无匹配语义；返回阅读时恢复原问题和位置。
6. **研究一个变化。** 加入修订文档、反例或新问题，通过 K06–K08 形成候选、无变化或待补证。候选必须经独立审阅与唯一发表；没有把新文档登记成功写成认知研究成功。
7. **记录真实使用。** 通过 K09 记录采用、改编、拒用或暂缓及外部任务；只记录实际发生的选择，保留准确知识版本。
8. **登记反馈并追踪变化。** 通过 K10–K11 保存观察与未观察项，再检查它引起修订、不变还是继续补证。反馈处理不能自动宣称业务效果。
9. **验证撤权和未知。** 撤销一个文档用途后确认正文、使用重放和变化访问被拒绝；模拟写响应丢失，用原键对账，确认没有重复外部动作。
10. **重启复核。** 重启服务后按准确版本找回来源、知识、读集、操作、使用和反馈；核对业务原件未被改写，测试数据按隔离责任清理。

## 11. 验收边界

| 验收层 | 至少要证明 | 不能据此声称 |
| --- | --- | --- |
| 构建与合同 | 独立核心仓的 Node 24、workspaces 和依赖顺序可重建；消费仓另核对 submodule 固定提交；schema/client/adapter 使用同一版本 | 语义质量、真实模型或生产可用 |
| 软件行为 | 准确版本、锚点、权限、用途、幂等、取消、未知对账、唯一发表和重启恢复 | 文档结论正确、业务已接入或已部署 |
| 读者任务 | 新读者能解释依据、条件、未知、版本、变化及返回路径 | 用户已接受视觉或认知价值 |
| 连续两轮 | 第一轮正式综合在第二轮被发现、读取并保留条件地使用，反例能修订后继 | 单次查询、无变化或页面数量证明认知成长 |
| 业务效果 | 业务自己的真实执行、观察和测量支持具体结论 | 采用记录、合成反馈或 API 成功证明经营收益 |

源码合并、本地验证、真实业务来源接通、真实语义研究、生产部署和长期业务效果是不同状态。没有对应证据时必须保留未完成，不用接入手册中的步骤描述代替实际完成记录。
