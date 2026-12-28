# 独立阅读、运行与验证

先确定要阅读文档、检查固定主线，还是运行独立产品候选；三者的版本与依赖不同。本页不保存凭据、私有连接串或客户资料。为新业务进行源码准备、分包构建、适配和普通文档端到端验收时，使用[技术接入手册](integration.md)。

## 单独构建文档

在仓库根目录使用已有文档依赖，运行：

```sh
make docs-knowledge
make docs-knowledge-check
```

输出为 `docs/knowledge/index.html`，目录与全文搜索仅含知识文档。共享阅读器和离线 Mermaid 由仓库文档设施提供。业务适配或其他共享说明通过明确的跨集链接打开。

`make docs` 与 `make docs-check` 构建和检查根目录的核心总入口；根 `docs/catalog.json` 只导入 `knowledge/catalog.json`。根阅读器和知识专属阅读器使用同一份知识文档元数据及正文，两套生成产物都由源文件重建。

## 核对独立产品候选

独立核心仓已公开为 [cyl19970726/knowledge](https://github.com/cyl19970726/knowledge)，本次独立仓验收基线为 `eecf30e90d6700d06b70d09402ab45a1567b28fb`，最新 `main` 以远程提交为准。commerce 通过 [PR69](https://github.com/cyl19970726/commerce-creative-lab/pull/69) 以 `vendor/knowledge` submodule 接入，合并提交为 `1b96c6d8830b17b86b3dff9b62c9fd530abfd573`；PR68 也随集成完成合并。新工作从核心仓最新 `main` 开始，消费仓再 bump submodule 版本。历史 PR66/67 与早期已验实现用于来源追查，本集[唯一实施回执](evidence/standalone-product-20261026.md)保留合并前的完整记录，其“未合并”语句按当时阶段解释。

实现候选需要分别证明：客户端与公开合同可构建，独立网页不依赖视频或数据库配置完成构建，API 和 Worker 有明确装配与入口，两种业务适配通过同一能力接入。当前包名、参数、端口和命令以[技术接入手册](integration.md)与本页为准，固定日期的实施回执只用于历史追查。

本地工程演示使用明确可丢弃的测试数据库和合成资料，连接参数保留在本地运行配置中。真实模型、采集、生产数据库、来源授权和写者资格需要各自满足条件；演示跑通不代表这些条件已满足。

## 独立试用怎样验收

用户批准的后续顺序是接通真实业务来源、走完一个真实问题的知识使用流程、据此细化前端，再形成独立试用交付。保留已确认的星群主布局；每项按实际结果更新[当前状态](current-state.md)。

真实资料试用使用有明确所有者的隔离副本，开始前核对原库与副本的来源、版本和页头摘要。业务原件通过所有者读取，实际报告与帧分别核对准确版本、字节摘要、定位与范围。错项目、用途、版本或摘要以及撤权后的读取需要拒绝；合法且获授权的历史准确版本是成功对照，不应因它不是现版而拒绝读取。

随后沿同一个问题完成检索、准确正文、依据定位、返回阅读位置、条件比较、采用或拒用、反馈和修订判断。验收要能解释具体依据、成立条件、未知以及为何改变或保留；接口成功、图谱可见和报告数量各自只证明对应的工程行为。

AI 案头判断、真人脚本复述、实物与制作核验、真实观看结果分别记录。未执行的类别保持未观察；有据保留旧知识也是有效结果。私有原稿、真实响应、帧图、连接配置和参与者记录不进入可公开文档或版本库。

## 从回答继续研究并核对原键（本地候选）

先读实例能力：`ask`/`answer` 是当前有据问答，`researchAnswer` 要求编纂写权限，`compilation` 要求编纂读权限。只有原结果为 `answered` 且含 `answerFingerprint` 时，才让用户明确选择 claim、填写后续问题及费用上限。旧服务不返回指纹时不能发起这条研究；原答案只是研究线索，新编纂须重新准确读取完整原读集。合成演示可显式选择 0 USD 上限，不代表真实提供方可免费执行。

研究写入用单独固定幂等键。当前标签页仅持久化原键和严格校验的调用者输入，不保存令牌、答案、Wiki 或来源正文。响应丢失、刷新或重新认证后，先用 `compilationLookup(key,purpose)` 或原编纂 ID GET 核对；不要换键自动 POST。候选形成后仍需独立审阅。若原 Ask 因旧 Wiki 换版而不再可读，已发表或拒绝的编纂仍可按原键查看历史 `answerOrigin`；来源撤权后这条历史读取也要拒绝。新键启动研究必须符合当前资格。

本地浏览器走查已覆盖一个含两份 Wiki 和 176 字节来源原文的 Ask、两次用户明确的后续研究，以及第二次研究响应延迟期间刷新后只读恢复；这证明该合成路径的原键恢复行为，不证明真实模型费用、语义质量或自动发表。最终全量构建与回归状态按[当前状态](current-state.md)更新。

## 配置业务来源所有者

PR68 已随 PR69 合入 `main`，保留两个运行边界。业务宿主持有旧分析仓储与对象存储读取凭据，通过私有 `KNOWLEDGE_SOURCE_OWNER_POLICY_PATH`、`KNOWLEDGE_SOURCE_OWNER_TOKEN` 和 `KNOWLEDGE_SOURCE_OWNER_SUBJECT_ID` 显式装配来源读取器。策略由代码中的 `BusinessSourcePolicySchema` 校验，按原项目、空间、来源对象、版本和用途授予权限；同一来源与用途的重复授权视为配置错误，不能靠追加一条撤权记录覆盖旧条目。

独立知识 API 只配置 `KNOWLEDGE_SOURCE_OWNER_URL` 和服务间读取令牌 `KNOWLEDGE_SOURCE_OWNER_TOKEN`，或通过 `sourceOwner` 参数注入等价端口。业务宿主的路由是 `/api/v1/business-source-owner`；独立服务不构造视频分析宿主，也不取得对象存储或平台凭据。不配置该连接时明确显示所有者未连接。只读端口接受显式 HTTPS 或回环地址，不追随重定向或调用者提交的任意网址。

这项读取装配与模型、采集、Worker 执行和发表配置分别处理。原报告、帧与知识行不因接入而重写；成功内容读取单独留回执。重启试用前确认端口、进程所有者、隔离数据库和清理责任，结束后停止自己拥有的服务并核对原记录保全。

## 运行周期元数据维护（2026-11-02 本地候选）

Worker 的维护模式须显式开启，并提供确定的项目、空间、用途及 active writer grant；API 也须显式启用维护能力及相应 `maintenance:read` / `maintenance:write` action。默认 Worker 每轮按来源与知识事件流收集任务，并以日期周期、确定分片和页数上限推进当前 Wiki 页头 Lint。完成的分片移到下一片；进程重启从持久 pass 游标恢复。`collect` 的事件游标与 `lint` 的周期游标分别管理，不用同一个 SDK 幂等 header 键重放下一页。

默认模式只做元数据收集与七类结构提示，不执行语义任务。宿主需要实际任务执行时才注入 `MaintenanceProcessor`，并另行验证提供方授权、费用上限、外发、响应与取消恢复。任务账本保存尝试、租约、取消请求、分发准备及响应 checkpoint；外部调用状态不明时按原任务和回执核对，不换键重发。逐对 `DecisionProvider` 的应用与受保护账本可独立接入；Jev/OpenAI codec 仅处理 wire data，不含网络 transport 或凭据。

要运行来源研究协调，API 须同时显式配置 `sourcePlanner`、`compiler`、`enableMaintenance` 和 `coordinationPolicy`，并使执行端使用注入的维护 processor；CLI 默认不内置真实 planner 或模型连接。先按任务 ID 读取 `/coordination-runs/by-task/:taskId`，必要时用 `POST /maintenance/process-one` 推进一项；按运行 ID、各子操作原键及来源权限核对进度。每步预算和请求已冻结，共享总期限至多五分钟；未知结果只按原键 lookup，取消、租约丢失或 ACK 丢失不能用新键重新调用模型。独立审阅通过同一事务关闭编纂、协调运行和任务；批准与拒绝的任务状态均为 completed，应查看 `compilationOutcome` 区分。过期 ACK 以实际发表或拒绝记录为准。失效旧 Wiki 的 `recompile` 队列任务仍待专门修复与执行接线；周期 `relation_check` 是另一路当前页头核查。

检查一个 Lint 周期时，先看 `complete`、`scanned`、`startEpoch`、`observedEpoch` 和 `omittedReasons`，再看累计 `findingCount`。`findingIds` 仅是最近一页、最多 1000 个的预览；完整发现用 `maintenanceFindings` 分页核对。`incremental_current_heads` 不是时间点快照，周期内页头变化可能使旧 key 未覆盖；新周期才重扫。发现是待审提示，不自动改变知识或触发编纂。完整构建和独立审查以[当前状态](current-state.md)所指的对应回执为准。

## 接入 Claude 模型（K1 开发工作树候选）

独立 API 默认不连接任何模型；规划、编纂、Ask、关系判断和通用模型调用在未配置时返回 503。设 `KNOWLEDGE_CLAUDE_ENABLED=1` 后，CLI 用同一个 Claude 配置装配 `answerer`、`sourcePlanner`、`compiler`、`decisionProvider` 和 `POST /model-calls`。规划和编纂另需 `KNOWLEDGE_SOURCE_INTAKE_ENABLED=1`，所有写路径仍需可信写者资格。

| 环境变量 | 作用 |
| --- | --- |
| `KNOWLEDGE_CLAUDE_API_KEY_FILE` | 私有密钥文件路径，权限须为 600；密钥本身不进环境变量、日志或错误信息。 |
| `KNOWLEDGE_CLAUDE_MODEL` | 默认 `claude-opus-5-5`；只接受价格表内的模型，否则无法限定花费。 |
| `KNOWLEDGE_CLAUDE_EFFORT` | 默认 `high`。 |
| `KNOWLEDGE_CLAUDE_MAX_CALL_USD` / `KNOWLEDGE_CLAUDE_DAILY_USD` | 单次与每日上限，必填、无默认值；单次不得超过每日。 |
| `KNOWLEDGE_CLAUDE_MAX_OUTPUT_TOKENS` | 输出上限，默认 32000。 |
| `KNOWLEDGE_CLAUDE_ROLES` | 只启用部分角色：`ask,source_plan,wiki_compile,relation_judgment,model_call`；默认全部。 |
| `KNOWLEDGE_MODEL_DISCLOSURE_RIGHTS_POLICY_IDS` | 允许发给外部模型的来源权利策略；未列出的来源原文一律不外发。 |
| `KNOWLEDGE_MODEL_DISCLOSURE_WIKI` | `1` 时允许把已发表 Wiki 页发给模型；默认不允许。 |
| `KNOWLEDGE_MODEL_REDACTION_FILE` | 可选。私有文件（权限 600）：`{"terms":[...],"secondaryTerms":[...],"replacement":{"zh":"当事女性","default":"the woman"}}`。`terms` 中的名字一律替换；`secondaryTerms`（容易与他人重名的简短写法）只在同一次输出或这次调用的输入里出现了 `terms` 中的名字时才替换。匹配前对文本做 NFKC 规范化并去掉不可见字符（零宽字符、双向标记、变体选择符、U+034F、软连字符），拉丁字母不区分大小写，只匹配整词：名字每一端只拦同类字符（字母端只拦拉丁、西里尔、希腊字母，数字端只拦数字），所以名字紧挨汉字、假名、谚文、中文标点或数字时仍能匹配，更长的拉丁词不会被误伤；名字中间有空格或间隔号，或者没有分隔，都能匹配；不会泛化到名单以外的词。中文上下文用 `zh` 替换词，其他用 `default`。规划、编纂、问答和关系判断的每次调用都带上规则，输出在解析前替换，替换次数按调用记入账本的 `redactions` 列，不记录名字。`POST /model-calls` 不做替换，供评测对照。审阅 agent 读同一个文件，候选页里只要出现任一写法就转人工（`private_person`）。 |

调用被拒时的错误码：Anthropic 明确拒绝的请求（4xx）为 `MODEL_CALL_REJECTED`，限流为 `MODEL_RATE_LIMITED`，网络或服务故障为 `MODEL_UNAVAILABLE`，这三种都没有计费，可以用同一个键重试；已发出但结果不明的为 `PROVIDER_OUTCOME_UNKNOWN`。模型已经返回、也已计费，但输出不可用（不是 JSON、不符合契约、引用未提供的证据、输出被截断）时，提供方抛出带费用回执的 `ProviderOutputError`（`PROVIDER_OUTPUT_INVALID` 或 `PROVIDER_OUTPUT_TRUNCATED`）；Ask、规划、编纂和关系判断都把它记为 `failed` 并保留已知费用，只有调用本身没有回音时才是 `outcome_unknown`。只有上述未计费错误和预算、价格错误会释放 `/model-calls` 的幂等键；其他任何错误（包括发送后账本结算冲突）都可能已经计费，键保持占用，不能重发。Haiku 5.5 按实际提示长度分两档计价。请求体在认证通过后才解析。

每次调用先用免费的 token 计数得到准确输入量，按“输入全部按缓存写入价、输出按上限”计算最坏费用，据此压低 `max_tokens`，并在 `ccl_knowledge_model_spend` 中预留；返回后按实际用量结算。被拒绝且未计费的请求释放预留；结果不明的调用保留全额预留，所以每日上限只会被多算、不会被突破。SDK 自动重试已关闭，避免重试在预留之外重复计费。服务端拒答兜底（fallbacks）未启用：拒答作为 `refused` 结果返回，费用仍可预先限定。

`POST /model-calls` 供评测对照组使用同一模型、同一 effort 与同一账本。调用方需要 `model:call` 能力和认证安装，必须带 `Idempotency-Key` 与美元 `maxMoney`；同键同请求重放返回原结果且不再计费，同键不同请求返回 409，结果不明的键保持占用。路由单独允许 8 MB 请求体，其余路由仍为 1 MB。该路由收到的是调用方自带的文本，服务无法判断它来自哪份来源，因此不做外发授权检查；调用方须自行只发送允许外发的来源，例如按 `KNOWLEDGE_MODEL_DISCLOSURE_RIGHTS_POLICY_IDS` 的同一组值过滤。

真实付费调用、价格表更新和上限取值都需要使用者另行批准；仓库测试只用假 transport，不访问网络。

### 改用本机的 `claude` 命令

第二种接法：不用 API 密钥，调本机已经登录好的 `claude` 命令。默认关；和上面的 API 接法只能开一种。它不按次收美元，所以上限改成次数和时间。

| 环境变量 | 作用 |
| --- | --- |
| `KNOWLEDGE_CLAUDE_LOCAL_ENABLED` | `1` 时启用。 |
| `KNOWLEDGE_CLAUDE_LOCAL_LEDGER_FILE` | 必填，绝对路径。每次调用记一笔：角色、模型、用时、字数、按标价折合的美元（只作参考）。不记资料内容。API 和审阅 agent 要填同一个文件，上限才是合起来算的。 |
| `KNOWLEDGE_CLAUDE_LOCAL_CALLS_PER_ROUND` / `..._CALLS_PER_DAY` / `..._SECONDS_PER_CALL` | 一圈最多几次、一天最多几次（按 UTC 日）、一次最长几秒。默认 40、200、180。做一截原件要先留出 14 次；一圈配到 22 次以上的，最后还留 8 次写答案。把几份串起来最多 4 次，用的是写完答案以外剩下的：剩不够 12 次，这一圈就不串。40 次一圈能做满两截。**一圈别配 22 到 27 次，比 21 次还慢**：21 次不留那 8 次，用掉 7 次以内就能再做一截；22 次起要留，配 22 次的一次都没用才能开工，配 27 次的用掉 5 次以内才能再做一截，多半一圈只做得了一截。29 次起才不比 21 次少做。 |
| `KNOWLEDGE_CLAUDE_LOCAL_MODELS` | 按角色换模型，只收全名 `claude-haiku-5-5` 和 `claude-sonnet-5-6`，例如 `ask=claude-sonnet-5-6`；写简称启动就报错，错误里有该填的全名。审稿 `review_agent`、提判断 `claim_write`、画箭头的再审一道 `arrow_review`、审归位 `place_review`、把几份串起来 `join_write`、写一句答案 `conclude_write`，答问题时拆问题的 `ask_split`、审句子的 `ask_review`，默认用 `claude-sonnet-5-6`；其余用 `claude-haiku-5-5`，填每段听谁说的 `source_read`、比数法 `number_compare`、审判断 `claim_review`、给箭头归位 `place_write`、审串起来的 `join_review`、审一句答案 `conclude_review`、答问题的 `ask_write` 也在里面。写页和审稿、提判断和审判断、归位和审归位、串和审串、写答案和审答案，哪一对设成同一个，启动就报错，除非这个进程管的每个分库都写在下面的 `KNOWLEDGE_REVIEW_SAME_MODEL_SPACES` 里。审判断和画箭头的再审一道、答问题和审句子，这两对也不能是同一个，分库放开了也不行。 |
| `KNOWLEDGE_CLAUDE_LOCAL_COMMAND` | 命令的位置，默认 `claude`。 |
| `KNOWLEDGE_CLAUDE_ROLES` | 同上表，但不含 `model_call`：通用模型调用只走 API。多出 `source_read,claim_write,number_compare,claim_review,arrow_review,place_write,place_review,join_write,join_review,conclude_write,conclude_review`，把原件变成判断、接到图上、几份串起来、再写成一句答案用的，要就十一个一起要。以前只写了其中几个的，升级时把后面的补上，不然不启动；退回旧版以前，先把旧版没有的去掉。见下面“谁写判断，谁审判断”；还有 `ask_split,ask_write,ask_review`，第二版的 `/ask` 用的，要就三个一起要，只写一两个启动就报错。这三个还没拿真模型考过，默认不开：这一格不填，别的都开，就是没有它们。填了就只开写出来的，要加这三个，把在用的也一起写上。 |

**从写简称的旧版升上来：**

- 两处的模型名都要改成全名：API 的 `KNOWLEDGE_CLAUDE_LOCAL_MODELS`，和审阅进程的 `KNOWLEDGE_REVIEW_AGENT_CLAUDE_LOCAL_MODELS`。
- 先让没做完的活做完，再升。模型名算在幂等键里，名字一换，拿旧键重试会报冲突，或者重做一遍。

外发规则和遮名字的规则与 API 接法相同。审阅 agent 的同名设置加前缀 `KNOWLEDGE_REVIEW_AGENT_CLAUDE_LOCAL_`，这时不用填 `KNOWLEDGE_REVIEW_AGENT_SPEND_FILE`。

命令在一个空的临时文件夹里跑，用完就删；进程被杀时，命令和它起的东西跟着停；没来得及删的文件夹，下次启动时清掉。资料只从标准输入进；系统提示词放在私有文件里，不写在命令行上。不给它任何工具，不读任何设置，也不把 `ANTHROPIC_API_KEY` 传给它。

- 资料照原文递进去，里面的文字不会被当成文件引用展开；另外还有一条禁止读文件的规则，一道失效了还有另一道。
- 这个命令会把登录账号的邮箱放在资料前面，这里用它的扩展点去掉了。去不去得掉要看命令的版本，所以只用验过的版本。另外，回答里出现资料里没有的邮箱地址，整份退回，报 `MODEL_ADDED_ADDRESS`；这一道只管回答，拦不住地址发给模型。账和报错里都不写那个地址。

**只用验过的版本。** 每次调用前先问命令的版本，没验过就不把资料交给它，报 `MODEL_COMMAND_UNCHECKED`，不算次数；回答里报的版本对不上，回答也不要，算一次。两种都停十分钟。

**只收点了名的模型。** 每次回答都看是哪个模型答的（字写得最多的那个），和要的全名差一个字也不收，报 `MODEL_COMMAND_FAILED`，算一次。

**升级 `claude` 以后先跑下面这条**，两个测试都过了，再把版本号加进 `packages/adapters/knowledge-claude/src/command-versions.ts`，重新打包、重启。它用真的命令接一个本机假服务器，不调模型，也不用登录，看本机文件的内容、账号的邮箱有没有跟着发出去，再看几种失败认不认得出。装好依赖、跑过 `npm run build:knowledge-server` 以后，在仓库根目录：

```sh
KNOWLEDGE_TEST_CLAUDE_COMMAND="$(command -v claude)" node --import tsx --test packages/adapters/knowledge-claude/test/local-command.real.test.ts
```

要重新登录时报 `MODEL_LOGIN_REQUIRED`，额度用完报 `MODEL_RATE_LIMITED`，服务出故障、断网报 `MODEL_UNAVAILABLE`。这三种不算次数，之后十分钟内不再启动命令，审稿单留在队里等下一轮。到了次数上限报 `MODEL_CALL_LIMIT_REACHED`。启动以后先问版本，15 秒还没答，也报 `MODEL_UNAVAILABLE`，资料还没给它。正式那次超时报 `MODEL_CALL_STOPPED`，算一次；一次最长多久，取设置的秒数和作业剩下的时间里短的那个，所以作业自己先知道结果。账的最后一行只写了一半，跳过并记一笔；坏在中间的报 `MODEL_LEDGER_DAMAGED`，停下来等人修，因为上限数不准了。这些结果都是确定的，作业记为 `failed`，不会停在 `outcome_unknown`。

不论用哪种接法，审阅 agent 都不能放行同一个模型写的页（`REVIEW_SAME_MODEL`，同一系列的不同版本也算同一个，名字认不出的也当同一个），这种单子转给人。主体文件里 agent 的 `model` 要照实填，没填也不能放行。审阅进程每一轮开头都问一次接口，看主体文件里把自己写成了什么：不是 `agent`、没写模型，或者写的和真在用的不是同一系列，就停下退出，一张也不审。改对主体文件、重启 API 再开。某个分库确实要用同一个模型审，把它的空间 id 写进 `KNOWLEDGE_REVIEW_SAME_MODEL_SPACES`（逗号分隔，默认空），API 和审阅 agent 都要设；没写进去的分库照旧不许。这会放松检查，要使用者同意。写的和审的必须是两个主体，这条没有开关。

其余的仓库测试只用一个假的 `claude` 命令，不调模型。

### 一天的额度按道分（开发工作树候选）

额度可以给“人问的”留一份。设了 `personShare`（0 到 1）以后，“改错的”和“自己想问的”两条道合起来，只能用到一天额度的 `1 − personShare`；人问的能一直用到一天的上限。API 按美元算，本机的 `claude` 命令按次数算，规矩是同一条。

- 一天的上限先看，到了报 `MODEL_DAILY_BUDGET_EXCEEDED`（API）或 `MODEL_CALL_LIMIT_REACHED`（本机）。只是自己那一份用完，报 `MODEL_LANE_BUDGET_EXCEEDED`。这几种都没有调到模型，不花钱、不算次数。
- 账里每一笔记着是哪个空间、哪条道。没说是哪条道的，和早先的老账，只算进一天的总数。
- 现在没有环境变量能设它，启动程序也没传，所以这本账默认不分道。库自己一圈一圈做的活另外分，见[接入](integration.md)的“放进去的原件，自己变成判断”。

## 配置多个调用主体（K5 开发工作树候选）

一个独立 API 可以同时服务多个主体，各有自己的令牌、用途、动作和安装标识。设 `KNOWLEDGE_API_PRINCIPALS_FILE` 指向主体文件后，不再使用 `KNOWLEDGE_API_TOKEN`（两者不能同时设置）；项目与空间仍取 `KNOWLEDGE_API_PROJECT_ID` 和 `KNOWLEDGE_API_SPACE_IDS`，主体的 `spaceIds` 只能是其子集。

主体文件只存令牌的 SHA-256。用 `node scripts/runtime/knowledge-principal-token.mjs` 生成一个随机令牌和它的摘要：令牌只交给对应客户端，摘要写入文件。主体 ID 由部署方自行命名，要求稳定且互不相同，例如 `commerce-analysis`、`commerce-publishing`、`review-agent-1`；审阅记录、来源读者和幂等键都按这个 ID 区分，改名等于换一个新主体。

```json
{"principals":[
  {"id":"commerce-analysis","tokenSha256":"<sha256>","clientInstallationId":"commerce-analysis",
   "purposes":["exploration_reading"],"actions":["sources:write","ingest:read","ingest:write","compile:read","compile:write","review:request","review:read","ask:write","model:call"],
   "adapterIds":["commerce-analysis"],"rightsPolicyIds":[],"actor":{"kind":"service","model":null}},
  {"id":"review-agent-1","tokenSha256":"<sha256>","clientInstallationId":"knowledge-review-agent",
   "purposes":["exploration_reading"],"actions":["review:read","review:decide","compile:read"],"actor":{"kind":"agent","model":"claude-opus-5-5"}},
  {"id":"commerce-publishing","tokenSha256":"<sha256>","clientInstallationId":"commerce-publishing",
   "purposes":["publication_feedback"],"actions":["uses:write","feedback:write"],"adapterIds":["commerce-publishing"],"actor":{"kind":"service","model":null}}
]}
```

`actor` 由部署方在服务端声明，调用方不能在请求里自称是人或 agent；只有 `agent` 主体可以写 `model`。独立审阅规则不变：审阅人必须是提议人以外的主体（`SELF_REVIEW_FORBIDDEN`），这个主体可以是审阅 agent。审阅完成后，审阅票据带 `reviewer: {principalId, kind, model}`，便于把 AI 审阅和人工审阅分开统计。未单独设置 `KNOWLEDGE_SOURCE_READER_IDS` 时，所有已配置主体都是新登记来源的读者，审阅主体因此能读取被引用的原文。

### 谁写判断，谁审判断

`KNOWLEDGE_LIBRARY_WRITER` 和 `KNOWLEDGE_LIBRARY_REVIEWER` 填主体文件里的两个 ID，要设就一起设，还要有写入权。启动时核五样，有一样不对就不启动：

- 是两个主体。这条没有开关。
- 都登记成 `agent`，都写了 `model`。
- 型号的名字认得出。认得的只有 Haiku、Sonnet、Opus、Fable 四个系列，拼错的、别家的都不启动，报错里写明是哪个名字。
- 不是同一系列的模型。写的人能用的每个分库都列在 `KNOWLEDGE_REVIEW_SAME_MODEL_SPACES` 里，才准相同。
- 写的人够得着的分库和用途，审的人都够得着。

这时原件只存着。要让它们自己变成判断，再加三样：

- 本机的命令开着（见上面“改用本机的 `claude` 命令”），`source_read`、`claim_write`、`number_compare`、`claim_review`、`arrow_review`、`place_write`、`place_review`、`join_write`、`join_review`、`conclude_write`、`conclude_review` 十一个角色都在。只去掉几个就不启动，报错里写明缺哪个；十一个都去掉，原件只存着。走 API 的那条路只有一个模型，还做不了。
- 两个主体登记的 `model`，和 `claim_write`、`claim_review` 实际用的一样，不一样就不启动。写的人要有 `sources:features`，也要在能读原件的名单里。
- `KNOWLEDGE_MODEL_DISCLOSURE_RIGHTS_POLICY_IDS` 写明哪些使用规则的原件准给模型看。没写到的不送，那份活记成没做成。

库的“今天”取服务器的钟。只有用代码调 `createKnowledgeApi` 的人能从外面给一个（`now`），测试和考试用；没有接口、请求头或环境变量能拨它。题的先后和看过去某一天都照这个钟；租约、消化的期限、超时和模型次数照真的钟，拨库的日子动不了它们。

开一个空的分库：把新名字加进 `KNOWLEDGE_API_SPACE_IDS` 和主体的 `spaceIds` 再启动，不用建别的。测试用 `scripts/runtime/knowledge-empty-library.ts`。

## 运行审阅 agent（开发工作树候选）

审阅 agent 是独立进程，以自己的主体（`actor.kind` 为 `agent`）通过 HTTP 访问知识 API，没有数据库权限。每一轮它取出可审的待审票据（`GET /review-requests`：不含自己提议的、不含已转人工的），逐条读取候选页和候选实际读过的每份原文，在全新的模型上下文里判断，然后二选一：

- 全部陈述都有原文支持时作出决定：`approved_for_purpose`、`exploration_only` 或 `rejected`。决定不能新增条件或缺口，agent 的缺口写进理由。
- 否则转人工（`POST /review-requests/:id/escalations`）：涉及非公众人物、法律风险、来源互相矛盾、把握不高，“批准”但有不受支持的陈述，原文不允许发给模型，模型拒答或输出无效，以及候选已取消或已变化的过期票据。票据保持待审，带上 `escalation: {categories, note, by, at}`；人工在 `GET /review-requests?escalated=only` 里处理。转人工后 agent 不再处理这张票据，失败不会反复计费。
- 限流（`MODEL_RATE_LIMITED`）、服务不可用（`MODEL_UNAVAILABLE`）、结果不明或当日额度用完属于暂时性问题：票据留在队列里，下一轮再审，不转人工。agent 只取 `targetKind=candidate` 的票据。

agent 发原文给模型时遵守与服务相同的外发规则（`KNOWLEDGE_MODEL_DISCLOSURE_RIGHTS_POLICY_IDS`、`KNOWLEDGE_MODEL_DISCLOSURE_WIKI`）。它必须用与编纂不同的模型，否则放行会被拒、转给人；上限也可以另设：Claude 配置沿用同一格式，前缀改为 `KNOWLEDGE_REVIEW_AGENT_CLAUDE_`（例如 `KNOWLEDGE_REVIEW_AGENT_CLAUDE_MODEL`、`..._API_KEY_FILE`、`..._MAX_CALL_USD`、`..._DAILY_USD`）。其余设置：

| 环境变量 | 作用 |
| --- | --- |
| `KNOWLEDGE_REVIEW_AGENT_API_URL` | 知识 API 地址。 |
| `KNOWLEDGE_REVIEW_AGENT_TOKEN_FILE` | agent 主体的令牌文件，权限须为 600。 |
| `KNOWLEDGE_API_PROJECT_ID` / `KNOWLEDGE_REVIEW_AGENT_SPACE_ID` | 审阅范围。 |
| `KNOWLEDGE_REVIEW_AGENT_PURPOSE` | 默认 `exploration_reading`。 |
| `KNOWLEDGE_REVIEW_AGENT_SPEND_FILE` | agent 自己的费用账本（JSONL，单进程使用）。 |
| `KNOWLEDGE_REVIEW_AGENT_INTERVAL_SECONDS` | 轮询间隔，默认 60；加 `--once` 只跑一轮。 |

构建后用 `node apps/knowledge-api/dist/review-agent.js --once` 运行。agent 主体至少需要 `review:read`、`review:decide`、`compile:read`，并且必须是相关来源的读者；来源登记时就要把它纳入读者名单（多主体模式下默认已纳入）。

## 推进当前 Wiki 语义扫描（开发工作树候选）

`SemanticSweep` 只读取当前已发表 Wiki 页头的元数据，不读正文、不执行判断。API 需显式装配编纂器、source intake、协调策略、维护能力与 active writer grant，并授予 `maintenance:read` / `maintenance:write`；`POST /maintenance/semantic-sweeps` 一次仅推进**一个分片的一页**，`GET /maintenance/semantic-sweeps/:passId?purpose=...` 按原范围读取。SDK 对应 `runSemanticSweep({purpose,cycleKey,shard,shardCount,limit,maxTasksPerShard,methodVersion,rubricVersion}, writeOpts)` 与 `semanticSweep(passId,purpose)`。`limit` 为 1–100，`maxTasksPerShard` 为 1–10000；跨页沿用相同周期、分片和方法版本，写入调用使用自己的 header，不能把原写入键当成下一页游标。

检查 `scanned`、`lastObjectId`、`complete`、`limitReached`、`taskCount`、`startEpoch`、`observedEpoch` 和 `omittedReasons`。同一事务读取页头元数据，并提交 `relation_check` 任务、累计数与游标；`taskIds` 只预览最近一页最多 100 个，查全量任务须按维护任务入口分页。`maxTasksPerShard` 到达时若还有页头，`limitReached=true`、`complete=false`，剩余范围明确记录遗漏，不可称为扫描完成。`incremental_current_heads` 可能漏掉周期内新出现的较小键或换版，新周期才重新遍历。提交状态不明时先按原 pass 核对，不盲目新开周期。

Worker 只有宿主显式提供 `maintenance.semanticSweep` 和支持 `relation_check` 的 processor 才按 UTC 日期组成周期键、逐片推进，并避免同一无进展状态忙转。CLI 的默认维护装配**不启用**语义扫描，也没有真实模型 transport；仅有任务不表示已经执行判断。任务处理仍须核对原键、用途、来源权限、外发授权和预算，纯 Wiki 路径见[接入手册](integration.md)。

维护页头扫描的游标、分片和排序与 `ccl_knowledge_revisions_project_scope_uuid_idx` 的 project/space/UUID 顺序一致；准确 head join 继续排除旧版本。该索引由核心迁移创建。统计信息更新后的合成抽样计划使用索引，完整结果与失败对照见[周期维护回执](evidence/wiki-periodic-maintenance-validation-20261102.json)。分片仍可能过滤更多索引项，`LIMIT` 只界定返回页大小，不能解读为数据库只检查同样数量的行。

## 重建当前页检索投影（G5 本地候选）

先确认 API 显式启用维护、当前主体拥有相应 `maintenance:read` / `maintenance:write`，并已配置 active writer grant。用 SDK `searchProjectionStatus(purpose)` 或 `GET /maintenance/search-index?purpose=...` 读取认证项目与空间的状态；`null` 表示尚无该空间状态。`ready=false` 时查询会回退原词项 SQL，服务可继续检索。`ready=true` 也只是预筛可用，不是问答、权限或性能验收。

每次用 `rebuildSearchProjection({purpose,limit,restart:false}, writeOpts)` 或对应 POST 推进有界一批，`limit` 取 1–5000；CLI 维护模式默认 100/批。观察 `lastObjectId`、`scanned`、`blockedRows`、`complete` 和 `ready` 后再决定是否继续。只有明确要重新从头覆盖核验时才传 `restart:true`；后续批次恢复 `false`。每次写调用使用自身的操作 header，不把同一个 header 键当作“下一页”游标或重放保证。状态与异常提交结果按原作用域核对，未知提交不推定该批未执行。Worker 可选 `searchProjection:{limit}`，遇到已 `ready` 或受超大字段阻塞而无进展时不会把它持续当成新工作忙转。

重建在项目锁与受保护表内执行，按当前页头分页，清理仅存于缓存的孤儿项，核对页头版本、空间、格式与阻塞数后才标记 `ready`。标题、正文、身份键及别名规范化后合计超过 200000 UTF-8 字节会使该页不可索引、`blockedRows>0`；反复调用同一批不会修复该内容，应先通过正常修订路径处理再重验。手工改缓存会使空间失去 `ready` 并重置游标；页头或修订触发器在同一事务刷新投影。普通页头变化若不改变覆盖与阻塞状态，不额外重写同一空间状态；同值重建也不重写已有 gram 行。`updatedAt` 表示重建状态变化，不是每个页头的最新刷新时间；准确 head 与项目 epoch 才是对应版本权威。单字 Unicode 词项、格式不符、未就绪或诊断关闭时整次查询走原 SQL，原评分与权限路径不变。源码依据：重建和触发器 (`packages/knowledge/src/wiki-search-projection.ts`)、检索回退 (`packages/knowledge/src/store.ts`)、Worker 进度 (`apps/knowledge-worker/src/index.ts`)。G5 的完整构建、规模数据和最终差异证据仍以[当前状态](current-state.md)所列待回执为准。

## 原件切成段（开发工作树候选）

库里自己保管的原件，放进来的同时切成一段一段，记在 `ccl_knowledge_source_passages`。每段是原文的一截，一字不改，段号（`p1`、`p2`……）给出去以后不变意思。只存地址的原件、调用者的反馈都不切。

- 早先放进来的原件，API 启动以后在后台分批补切，要有写入权限（`KNOWLEDGE_WRITER_GRANT_JSON`）。停在半路没关系，下次启动接着来；没补到的，读的时候当场切，段号一样。补切不改 epoch，不让任何页失效。
- 这一份自己有毛病切不了，就跳过它，接着切别的。跳过的原件号和原因写在服务的错误输出里，下次启动再试一次。
- 别的错（磁盘满、连接断了）换一份也会碰上，这一趟就停下，错误输出里写一句，下次启动接着来；停下时，前面跳过了哪几份不写。被别人占着的，等一等再试，三次还不行才停。
- 搜的时候会带回两样：还有几份看得到的原件没切完、没搜到（`uncut`）；问得太长，有词没用上（`termsDropped`，最多用 64 个词，里头带数的最多 24 个）。
- 这张表是算出来的，删掉可以重切。每份原件记着自己是用哪一版切法切的（`passage_cut`），重切用那一版；空着的算第 1 版。所以切法只能加新版本，不能改老的。
- 读一份原件、按段号取走 `/read-source`；按一句话搜走 `/search`，上面两样变成回话里的 `warnings`。

## 原件的特征和独立来源（开发工作树候选）

特征是语言、发布日期、发布者、指纹、种类、立场、提到了谁，和原话分开存：`ccl_knowledge_source_features` 存特征，`ccl_knowledge_source_heard_from` 存每一段是听谁说的。改它们不出新版本，不改 epoch，不让任何页失效。

- 放原件的时候，程序只填自己算得出来的：语言和指纹。没把握的空着，等模型提议。
- 发布者和日期是放原件的人报的，记在他名下：人放的记人，智能体放的记它的型号，模型以后能改。服务放的记“程序”，模型改不动，只有人能改。主体文件里没写清是谁的，记成 `undeclared`，也能改。没报的空着，不算有人填过。
- 提议要有 `sources:features` 这个权限动作，现有的主体配置都没带，要用的人单独加。模型盖不掉人填的，也盖不掉程序填实的；人填的要由身份是人的主体来写。没盖成的格子在返回的 `kept` 里。
- 数独立来源按说话的人数，**说不准就算查不到**：同一个说话人写几份、名字换种写法都算一个，转述的算到原来那个人。照抄的几份先并成一份，几份说得不一样就算查不到。同一份原件的几个版本不会越加越多。有名字的说话人各算一个，可能是同一个人的只算一个，只有他自己的原件或数据才算第一手。查不到的合起来最多加一个；它可能的那个人已经数过了，就不加。
- 放原件时带上走 `/put-back`，读走 `/read-source`；事后的提议还只有里面的口，没有 HTTP 接口。

## 修改文档后的检查

```sh
make docs
make docs-check
python3 scripts/check_knowledge_docs_migration.py --external-business
python3 -m unittest tests.test_build_docs -v
```

当前独立核心仓没有 `scripts/check_docs_migration.py`；`make docs-check` 已调用适用于核心仓的迁移检查，单独运行时须带 `--external-business`。校验检查完整文本、标题和原锚点；阅读器测试检查链接、导入、权限边界与生成行为。浏览器还应实际走通入口、目录、搜索、旧链接与跨集返回，并检查窄屏可读性。自动检查不代替内容与读者任务验收。

## 合并、部署与回滚

源码与文档分别通过 PR 交付，整合时解决 catalog 和实施回执归属，再重新生成与检查两套 HTML。Git 合并记录不证明服务已切换；正式部署另按明确授权与运行回执处理。

文档回滚依靠 Git 中的完整源文件、稳定文档 ID 和迁移映射。不要删除原业务数据或改写历史回执来让当前说明显得一致。


### 先换读的，再换服务

`/claims` 从有了“把几份串起来”起，多了一格 `reasoning`。读的一边（Mac 客户端、命令行、别的程序）照合同查，合同里没有的格子不认，一句不认整页都读不出来。

- **升级**：先把 Mac 客户端和命令行换成新的，再换服务。新的读旧服务没有问题。
- **退回**：串过一回以后，旧版的服务和旧的客户端都读不出那几句判断。要退，只能连库一起退到升级以前的备份，所以升级以前先备份一份。

### 当前 Wiki 页与修复任务

工作台侧栏“Wiki页”按当前scope和purpose浏览当前版本，使用 `wikiCatalog` 能力及目录种类过滤；不能用当前图节点数量代替页库总数。失效页仍可按服务许可读取原文核对。

发表事件的superseded与来源更新的supersedes会触发关键依赖闭包的修复任务；Lint的到期和关键依据失效也可回填任务。有效新页交由既有周期扫描处理。当前processor尚未领取recompile，运维不得将已入队写成已修复；后续验收须走到独立审阅、发表及下一轮查询。
