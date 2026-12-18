1. 完成功能实现或修复 bug 后，回复须完整说明做了哪些改动、原因以及涉及用户使用或体验的变化，不要只给一句简短总结或草率催促推送/合并。
2. 提交代码、写提交正文、开 PR 与写功能文档前，必须先读取并遵守 `AgentDocs/WORKFLOW.md`；任务收尾临时文件清理遵守 `AgentDocs/CLEANUP.md`。
3. 需要查询照片、统计、管理相册时，优先用命令行 `photomap`（先确保 MyPhotoMap 在运行；开发环境在 server 目录执行过 `pnpm add -g link:.`，或用 `node server/cli/photomap.mjs`）。不确定怎么用，先运行 `photomap help`（人读）或 `photomap help --json`（机器读）。它只能管理相册、读取照片信息，改动前用 `--dry-run` 预览，删除相册需要 `--yes`。详见 `docs/albums.md`。
4. 文档类工作（`docs/` 功能文档等）只在该 Issue 功能验收定型、准备收尾合并时统一编写或更新，开发迭代阶段不要写一段编一段，因为需求还会变。提交正文和 PR 描述不受此限，仍按 `AgentDocs/WORKFLOW.md` 随提交、随 PR 写。详见该文件第 9 节。
