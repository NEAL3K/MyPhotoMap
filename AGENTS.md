# 规则索引

**项目核心设计原则：按需读取、按需加载。** 以五万张照片为起点，覆盖所有页面、交互、命令行和后台任务。设计或改动数据读写、缓存和刷新流程前，必读 [按需读取与按需加载](AgentDocs/DATA.md#7-按需读取与按需加载)，按其中的标准验收。开始新功能前，先看[新功能怎样按需处理](AgentDocs/DATA.md#新功能怎样按需处理)，按结果依赖的数据选择做法和测试。

`docs/` 是给主人看的功能手册，规则不写进去；面向 Agent 的规范都在 `AgentDocs/`。什么时候读哪份：

- 改界面（按钮、提示、快捷键、分组、布局等）前，读 `AgentDocs/UI.md`。
- 新增或修改任何数字、状态、判断或换算规则前（界面、后端查询、接口、命令行、后台任务都算，哪怕不改样式），以及被要求普查「同一个数据有几个来源」时，读 `AgentDocs/SOURCES.md`。新增或改动来源时，同步更新其中的来源清单。
- 给界面起名、写按钮、标签、提示、报错或确认框文案前，读 `AgentDocs/COPY.md`，遵守选词原则、去口语规则与术语表。
- 改数据库表、照片 id 或路径、缓存文件命名、扫描或删除逻辑前，读 `AgentDocs/DATA.md`：哪些数据按照片 id、路径引用，哪些能重算、哪些是主人手动做的不能丢。新增这类表或字段时，同步更新它。
- 开 Issue、开分支、提交、开 PR、合并前，读 `AgentDocs/WORKFLOW.md`，并遵守它。
- 贴截图、造测试数据、写文档例子前，读 `AgentDocs/WORKFLOW.md` 第 11 节（仓库公开，哪些内容不能写进去）。
- 打包安装包、发布版本前，读 `docs/install.md` 第 7 节（打包、上传前检查、发布 Release）和 `packaging/README.md`。
- 写或改文档、核对文档前，读 `AgentDocs/DOCS.md`。
- 排查主人反馈的 bug 前，读 `AgentDocs/DEBUGGING.md`。
- 任务收尾清理临时文件，读 `AgentDocs/CLEANUP.md`。

## 规则

1. 完成功能实现或修复 bug 后，回复须完整说明做了哪些改动、原因以及涉及用户使用或体验的变化，不要只给一句简短总结或草率催促推送/合并。
2. 回复、汇报、提交正文和 PR 描述里提到 Issue 或 PR 时，必须同时写出它的功能名称，不能只写编号：Issue 和 PR 共用一个编号池，只报编号容易混淆。
3. 需要查询照片、统计、管理相册时，优先用命令行 `photomap`（先确保 MyPhotoMap 在运行；开发环境在 server 目录执行过 `pnpm add -g link:.`，或用 `node server/cli/photomap.mjs`）。不确定怎么用，先运行 `photomap help`（人读）或 `photomap help --json`（机器读）。它只能管理相册、读取照片信息，改动前用 `--dry-run` 预览，删除相册需要 `--yes`。详见 `docs/albums.md`。
4. 文档类工作（`docs/` 功能文档等）只在该 Issue 功能验收定型、准备收尾合并时统一编写或更新，开发迭代阶段不要写一段编一段，因为需求还会变。提交正文和 PR 描述不受此限，仍按 `AgentDocs/WORKFLOW.md` 随提交、随 PR 写。详见 `AgentDocs/DOCS.md`。
5. 开发计划写在 Issue 里（小功能一条 Issue，大功能开总入口 Issue），不另存计划文件。详见 `AgentDocs/WORKFLOW.md`。
