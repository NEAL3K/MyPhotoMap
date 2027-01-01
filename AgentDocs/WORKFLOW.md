# 开发工作流

MyPhotoMap 是个人项目，但用 GitHub 的 Issue / PR / Project / Milestone / Release 模拟团队协作流程。原则是**轻量但完整**：不为流程而流程，该留的记录都留下。

- 仓库：`NEAL3K/MyPhotoMap`
- GitHub CLI：`C:\Program Files\GitHub CLI\gh.exe`（已登录 NEAL3K）

---

## 1. 各个工具管什么

| 工具 | 作用 | 看的方向 |
|---|---|---|
| **Notion** | 想法池：随手记的灵感，可以不完整、有漏洞、优先级低 | — |
| **Issue** | 已经想清楚、确定要做的任务，或者别人报的问题 | 要做什么 |
| **PR** | 一次具体的代码改动 | 改了什么 |
| **Project 看板** | 所有 Issue 和 PR 的进度一览 | 现在做到哪 |
| **Milestone** | 一个阶段目标，以及达成它需要完成的一组 Issue / PR | 往前看：还差什么 |
| **Release** | 阶段完成后的交付总结，建立在 tag 上 | 往回看：交付了什么 |

一个阶段的完整闭环：**Milestone 立目标 → Issue / PR 记录过程 → Release 做总结**。

---

## 2. 从想法到 Issue

想法先记在 Notion，**不要直接开 Issue**。真正准备做的时候，再细化成 Issue（相当于团队里的 backlog refinement）。

用 Feature 模板来检验一个想法是否"就绪"：

- **为什么**：写不出来，说明这个想法可能只是"觉得酷"；
- **验收标准**：列不出来，说明还没想清楚要做成什么样；
- **不做什么**：划不清范围，做的时候容易越做越大。

三栏都能填好才开 Issue；填不出来的继续留在 Notion，或者删掉。

### 什么时候开 Issue

| 情况 | 做法 |
|---|---|
| 小改动、马上能做完 | 不开 Issue，直接开分支 → PR |
| 要拆成多个 PR 的大功能 | 开一个 Issue 作为总入口，正文里列计划清单；做到某一项时再细化成子 Issue（sub-issue） |
| 想到了但没想清楚 | 留在 Notion |
| 别人报的 bug 或建议 | 开 Issue |

### 一条 Issue 只讲一件事

- 内容重复的，或功能相近（同一个功能的不同方面）的，才合并成一条。
- 不同功能即使相关，也各建一条，在正文里互相链接，说明配套关系（比如"和 #编号 配套"），不要塞进同一条。

### Issue 模板（`.github/ISSUE_TEMPLATE/`）

- 🐛 **Bug**（`bug.md`）：现象、复现步骤、期望、环境（页面 / 系统 / 昼夜模式）、线索
- ✨ **Feature**（`feature.md`）：想做什么、为什么、验收标准、设计参考、不做什么
- 🧹 **Task**（`task.md`）：重构、性能、依赖、文档等不直接改变功能的工作

Issue 标题沿用提交规范的格式，比如 `feat(gallery): ...`、`fix(scan): ...`。

---

## 3. 标签

标签用来给 Issue 分类和筛选，不需要和提交类型一一对应。

| 标签 | 放什么 |
|---|---|
| `bug` | 修 bug |
| `enhancement` | 新功能、体验改进 |
| `refactor` | 重构：代码结构调整，用户看不出变化 |
| `perf` | 性能优化 |
| `chore` | 依赖、配置、文档等杂活 |

`bug`、`enhancement` 是 GitHub 自带的；`refactor`、`perf`、`chore` 需要在 Issues → Labels 里手动创建。

---

## 4. 本地开发与预览

照片库和缩略图只在主仓库 checkout 里，新建的 worktree 或另一个 checkout 看不到它们。改动要用真实数据验收时，按下面的做法预览，不要在新 checkout 里直接起后端。

### 数据和配置在哪

- 真实照片库、缩略图和预览图在主仓库的 `server/data/`（`app.sqlite3`、`thumbs/`、`previews/`，另有外部 API 用量库 `api-usage.sqlite3`），被 git 忽略，新 checkout 里没有。
- 后端的数据目录、`.env` 和默认的照片目录都按**启动时的工作目录**解析，不是按代码所在目录。
- 在新 checkout 里直接起后端，会在那里生成一个空的 `server/data/app.sqlite3`，页面显示「还没有相册」。所以不要在新 checkout 里起后端看效果。
- `web/.env`（前端兜底用的 `VITE_MAPBOX_TOKEN` 等；现在地图运行时优先从后端取 Mapbox 密钥，一般不必复制）和 `server/.env` 也被 git 忽略，新 checkout 里没有，需要时从主仓库复制，不要提交。按下面「改了后端」的做法在主仓库目录下起后端时，读的是主仓库自己的 `server/.env`，不用复制。

### 只改了前端

在新 checkout 只起 Vite，用 `WEB_PORT` 指定自己的前端端口，`API_PORT` 指向主仓库里正在跑的后端（默认 5175），即可用真实数据预览：

```powershell
$env:WEB_PORT=<前端端口>; $env:API_PORT=5175; pnpm dev:web
```

两个变量都没设时，前端用 5173、代理到 5175。

### 改了后端

在**主仓库的 `server` 目录**下，用新 checkout 的代码起后端：数据、`.env`、照片目录都来自主仓库，代码来自新 checkout。

```powershell
$env:UV_THREADPOOL_SIZE = [string]([Environment]::ProcessorCount + 4)
$env:PORT=<端口>; $env:PHOTOMAP_HOME="$env:TEMP\photomap-<端口>"; Set-Location <主仓库>\server; node <新 checkout>\node_modules\tsx\dist\cli.mjs watch <新 checkout>\server\src\index.ts
```

- 直接用 `tsx` 启动后端，先把 `UV_THREADPOOL_SIZE` 设为逻辑线程数加 4，否则 Node 默认只有 4 个后台线程，影响扫描测速。线程池在进程启动时初始化，进入应用后再设就晚了。`pnpm dev:server`（未指定时）和安装版启动器已经设好。调整界面上的扫描线程数不用重启。
- `PORT` 指定后端端口，默认 5175，要避开主仓库正在跑的那个。
- `PHOTOMAP_HOME` 指向一个临时目录。后端启动时会把端口和令牌写进每用户运行目录里的 `runtime.json`，命令行 `photomap` 靠它找到正在运行的后端；不指定的话会覆盖主仓库后端写的那份，命令行就连到你的预览后端上了。
- 新 checkout 要先 `pnpm install`，依赖（含 `tsx`）取自它自己的 `node_modules`。
- 再起前端，`API_PORT` 指向上面的 `PORT`：

```powershell
$env:WEB_PORT=<前端端口>; $env:API_PORT=<端口>; pnpm dev:web
```

### 预览前后

- 预览前先确认接口返回的是真实数据，例如 `/api/albums` 里有相册，再拿去验收；返回空多半是连到了空库。
- 后端预览会读写主仓库的真实数据库（设置类接口、相册的增删改等都是真写）。测试时别留测试数据，用完恢复原状。预览用的后端不要触发扫描、重置数据库、回填脚本，主仓库的后端可能同时在用这个库。

---

## 5. 分支、提交与 PR

开分支、提交、合并 PR 前先看这一节。界面上的约定见 [UI.md](UI.md)。

### 分支命名

以 Orca 实际开出的分支名为准，格式 `NEAL3K/issue-<Issue 编号>-<简短描述>`。

```
NEAL3K/issue-59-backdrop-tuning
```

没有 Issue 的只改文档等小改动，写成 `NEAL3K/<类型>-<简短描述>`。

```
NEAL3K/docs-workflow-board
```

### 提交信息（Conventional Commits）

格式：`<类型>(<模块>): <中文描述>`，比如 `feat(gallery): 新增拍摄热力图`。

| 类型 | 用在什么时候 |
|---|---|
| `feat` | 新功能，或用户能看到的界面 / 体验改进 |
| `fix` | 修 bug，包括显示问题 |
| `perf` | 性能优化 |
| `refactor` | 重构：结构变了，行为不变 |
| `style` | **代码格式**（缩进、空格等），不是界面样式 |
| `docs` | 只改文档或注释 |
| `test` | 测试 |
| `build` / `ci` | 构建配置 / CI 配置 |
| `chore` | 其他维护性杂活：依赖、`.gitignore` 等 |
| `revert` | 撤销之前的提交 |

提交信息里不写 `Co-Authored-By` 之类的署名行。

### 提交正文

标题说明改了什么，正文说明为什么这样改。除 `docs`、`chore`、`style` 外，所有提交都必须写正文。

**结构**：正文分为 **现象 → 原因 → 修改** 三节，写不出内容的小节直接省略（比如新功能通常没有"现象"）。每节标题单独一行，以冒号结尾，下面用 `- ` 列出要点。

- **现象**：从用户的角度写看到了什么、在什么条件下出现。写清触发条件（页面、操作、昼夜模式），不写"有 bug""显示异常"这类笼统说法。
- **原因**：讲清现象是怎么产生的，而不是只指出哪行代码错了。多个原因叠加时分条写。
- **修改**：和原因逐条对应，写做法和取舍，不罗列改了哪些文件。为配合主要修改而做的调整（去掉旧逻辑、保留某个兜底）也写上，方便以后看懂为什么少了一段代码。重构要写明外观和行为是否不变。

**格式**：标题与正文之间、各小节之间各空一行；用中文写，代码标识符（`decode()`、`decoding="async"`）原样保留。

**示例**：

```
fix(home): 作品集远跳时缩略图换原图闪烁，展签动画被原图解码拖慢

现象：
- 跳到未预加载的远处作品时，先显示缩略图，换成原图的瞬间画面闪一下（日间发白、夜间发暗）
- 原图加载慢时，右侧展签的弹出时间明显推迟

原因：
- 缩略图与原图作为两层同时淡出、淡入，两层都半透明时背景透出
- 原图直接在页面中同步解码（数千万像素约零点几秒），期间停止出帧，展签 out-in 过渡的淡出迟迟结束不了
- 远跳时当前原图与前后两幅预加载同时读取，互相抢占

修改：
- 改用与 PhotoViewer 相同的方式：切换后立即显示缩略图并垫底，原图在其上淡入（0.3s）
- 原图与缩略图使用 decoding="async"，等 decode() 完成再开始淡入；解码期间已切走则丢弃结果
- 前后两幅的预加载改为在当前原图就绪（或失败、无原图）后再开始
```

PR 使用普通合并，分支上的每个提交都会原样进入 `main`，所以每个提交都要单独写好。"修一下""再调一下"这类中间提交，在推送前用 `git commit --amend` 或 fixup 并入它所修正的提交。

### 推送

- 每个 Worker / 会话只 `git add` 自己改过的具体文件，不用 `git add -A` 或 `git add .`。同一分支上可能有别人尚未提交的改动，整体添加会把它们混进你的提交。
- 推送前先 `git pull --rebase`，把远端的新提交接到前面。

### PR

- 改动在分支上完成，推送后开 PR 合并进 `main`，不直接往 `main` 推。
- 例外：改动很小、主人在细化 Issue 时明确同意的，可以测完直接推 `main`，并在 Issue 正文的「交付」一节写明「直推 main」。没有写明的一律走 PR。
- PR 描述按模板（`.github/pull_request_template.md`）填写：关联 Issue、改了什么、怎么做的、怎么测的、前后对比截图、自查清单。
- 有对应 Issue 时，描述里写 `Closes #编号`，合并后 Issue 自动关闭，看板卡片自动移到 Done。没有 Issue 就删掉这一节。
- PR 只完成总入口 Issue（如 #16）里的一项时，不写 `Closes`，改写"#编号 计划清单中的某一项"。**开 PR 的同时更新总入口 Issue 的正文**：把这个 PR 完成的验收标准和计划清单项打钩（`- [x]`），不用等人提醒。顺手核对之前已合并、但还没打钩的项，确认确实做完后一并勾上。
- PR 标题也按提交规范写，不要直接用分支名。

### 本机跑测试

在 `server` 目录执行。电脑内存紧张时（同时开着几个 Worker），测试会整个文件启动失败，和代码无关：一次只跑一组，并限制并发：

```sh
pnpm exec tsx --test --test-concurrency=5 test/*.test.ts
```

### GitHub 自动检查

开 PR 和之后每次推送，GitHub 自动运行：

| 检查 | 跑什么 | 什么时候跑 |
|---|---|---|
| Linux（`.github/workflows/test.yml`） | 后端全部测试、后端构建（类型检查）、网页构建 | 每次推送 |
| Windows（`.github/workflows/test-windows.yml`） | 按系统区分的测试文件（内容里判断了 `win32` 的） | 每次推送 |

- **整个 PR 只改文档**（`docs/`、`AgentDocs/`、`*.md`）时两项都不跑。GitHub 看的是整个 PR 改了哪些文件，所以代码 PR 收尾时单独推文档，会再跑一次。
- 同一个 PR 有新推送时，没跑完的上一次自动取消。PR 和 `main` 有冲突时不会运行，先解决冲突。
- **看结果**：PR 页面底部的检查列表，或 `gh pr checks <PR 编号>`。
- **没通过不能请主人合并**。先看日志（`gh run view <运行 id> --log-failed`），弄清原因再处理；不跳过测试、不改弱断言。确认是 GitHub 机器偶发故障时才直接重跑（`gh run rerun <运行 id> --failed`）。分支保护没有开，检查失败时合并按钮仍能点，靠这条规则守住。
- **新增按系统区分的测试**不用登记：Windows 工作流按内容挑文件，测试里用 `process.platform === 'win32'` 或 `!== 'win32'` 判断系统的都会跑到。
- **费用**：仓库公开，GitHub 的标准机器免费。GitHub Actions 因故跑不了时，改为本机跑全部测试、后端构建和网页构建，并在 PR 的「怎么测的」里写明。
- **以后要在 Windows 上跑全部测试**，把 `test-windows.yml` 的运行命令改成 `pnpm --filter myphotomap-server test`。
- **以后要设成必过检查**（分支保护），先改路径过滤的写法：被 `paths` / `paths-ignore` 跳过的工作流不会报结果，必过检查会一直显示等待。要改成工作流总是触发、在任务里用 `if` 决定跑不跑。

### 合并

- **谁来合并**：合并必须由主人明确确认后才执行。Bot 和 Worker 可以开 PR、推送、补充说明，但不能自行合并。
- **合并方式**：一律用普通合并提交（GitHub 上的「Create a merge commit」），不用 Squash，也不用 Rebase 合并。PR 里的每个提交都原样留在 `main` 历史里，每一处改动都能追到当初那次提交和它的说明，合并提交标明这里合入了哪个 PR；squash 会把它们压成一个，rebase 合并会改写提交。建议在仓库设置里关闭 squash 和 rebase 两种合并方式，只留合并提交。
- 合并后删除远程分支，本地执行：`git checkout main` → `git pull` → `git branch -d <分支名>`。

```sh
git add AgentDocs/WORKFLOW.md   # 逐个列出自己改的文件
git commit -m "docs: ..."
git pull --rebase && git push

gh pr merge 29 --merge   # 主人确认后执行；不要用 --squash / --rebase
```

---

## 6. Project 看板

- 使用 GitHub Projects 的 **Kanban** 模板建立，并关联本仓库。
- 列：`Backlog → Ready → In progress → In review → Done`，注意控制同时进行中的数量。
- `Backlog` / `Ready` 里只放已经想清楚的 Issue，数量不多，但每个都靠谱。
- 视图：
  - **Board**：日常开发看板；
  - **Bugs**：Table 视图，筛选 `label:bug`；
  - **Roadmap**：按 Milestone 分组的时间线。
- 自动化（Workflows）：Item closed → Done，Pull request merged → Done。
- 开始做某个 Issue（方案细化定稿、交给开发）时：
  - 把 Issue 正文更新为定稿方案：现状、方案、验收、范围、交付方式；细化过程中的讨论不必写进去；
  - 在 Project 里把它移到 In progress；
  - Assignee 设为 NEAL3K。
- 看板操作命令（任何 Agent 都照这个改，不必让主人手动拖卡片）：
  - 设 Assignee：`gh issue edit <编号> -R NEAL3K/MyPhotoMap --add-assignee NEAL3K`
  - 看板是 NEAL3K 名下第 2 号 Project（project id `PVT_kwHOBukSXc4BoPwE`），移动列要改它的 Status 字段（字段 id `PVTSSF_lAHOBukSXc4BoPwEzhmwvKk`）。各列的 option id：

    | 列 | option id |
    |---|---|
    | Backlog | `f75ad846` |
    | Ready | `61e4505c` |
    | In progress | `47fc9ee4` |
    | In review | `df73e18b` |
    | Done | `98236657` |

  - 先查卡片 id：`gh project item-list 2 --owner NEAL3K --format json`，在结果里找到对应 Issue 或 PR 的卡片，取它的 `id`；
  - 再移动：

    ```sh
    gh project item-edit --project-id PVT_kwHOBukSXc4BoPwE --id <卡片 id> \
      --field-id PVTSSF_lAHOBukSXc4BoPwEzhmwvKk --single-select-option-id 47fc9ee4
    ```
- 想换个角度看同一批事情时，加 **View**，不要新建 Project。只有目标或受众不同时才新建 Project（比如以后跨多个仓库的计划）。

---

## 7. Milestone

- Milestone 是**计划**，不是事后总结：先立目标，再挂 Issue / PR，进度条从 0% 涨到 100%。建的时候可以一个 Issue 都还没有。
- 每个 Issue 或 PR 只能属于一个 Milestone。
- **避免重复计数**：有 Issue 的改动只给 Issue 挂 Milestone，PR 通过 `Closes #` 关联即可；没有 Issue 的 PR 直接给 PR 挂。
- Due date 可以不填，没有明确安排时填了反而会显示逾期。
- 所有项完成后，在 Issues → Milestones 里手动 **Close**。没有对应 Issue 的事项（比如发 Release）不会自动计入进度。

---

## 8. tag 与 Release

### 版本号（语义化版本）

`v主版本.次版本.修订号`，tag 前加 `v`。

- `0.x.x`：开发中，尚未稳定。第一个版本是 `v0.1.0`。
- 新增功能 → 升次版本（`v0.2.0`）；只修 bug → 升修订号（`v0.2.1`）。
- 项目完整可用时发 `v1.0.0`。

tag 名只写版本号，纪念意义放在 Release 标题里，比如 `v0.1.0 · 开张`。

### 发布方式

每个版本在 `NEAL3K/MyPhotoMap` 发**一份 Release**，安装包传在同一个 Release 上。说明写给普通用户看，几句话讲清软件做了什么、怎么安装；不写没测过什么、已知限制这类防御性的说明，不写开发进展和校验值（GitHub 会在文件旁边自动显示 SHA-256）。打包、上传前检查、说明的写法和命令见 [docs/install.md](../docs/install.md) 第 7 节，照着做。

---

## 9. 大功能 / 新主题

以相机风格画廊（#5）为例，大改版遵循以下原则：

- **新旧并存，不删旧版**：新风格作为可切换的独立主题，在设置中心切换，用来对比效果。确定偏好后旧版也保留。
- **外观分开**：新主题的页面、组件、样式写在新文件里，不在原主题的组件上改。
- **逻辑共用**：不涉及外观的逻辑（数据加载、分组、折叠状态、EXIF 格式化等），做到某一步发现新主题也需要时，再抽成公共模块，两套主题都引用它，之后只改一处。不提前猜测哪些会共用。
- **抽取单独成 PR**：抽公共模块作为一个独立的 `refactor` PR，合并前后原主题的外观和行为必须完全一致；之后再做 `feat` PR。
- **小步合并**：每个计划项一个 PR，持续合进 `main`，不开长期分支憋一个巨大的 PR。
- **计划写在总入口 Issue 里**：验收标准加计划清单，每项一个 PR，做完勾掉（见第 5 节 PR），不另存计划文件。

---

## 10. 功能文档（`docs/`）

功能文档在该 Issue 功能验收定型、准备合并时统一编写或更新，随结束该 Issue 的那个 PR 一起提交。什么时候写、写给谁看、写什么和不写什么、合并后怎么核对，见 [DOCS.md](DOCS.md)。开发计划不放在 `docs/`，直接写在 Issue 里（第 5 节 PR 有这条规则）。

---

## 11. 公开内容里不写什么

仓库公开后，任何人都能看到 Issue、PR、评论、提交说明、Release、截图、测试数据和文档例子。这些地方都不写：

- 真实照片（包括截图里露出的照片和缩略图）；
- 住址和精确坐标；
- 本机文件夹路径；
- 账号名和邮箱（仓库地址里的 `NEAL3K` 除外）；
- 密钥和令牌。

截图用测试照片库，例子和测试数据用编造的值。例外：根目录 `README.md` 的截图由主人亲自挑选并同意公开，可以是真实照片。提交前看一眼要贴的日志和报错原文，里面常带本机路径。
