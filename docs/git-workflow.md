# 分支与合并约定

开分支、提交、合并 PR 前先看这一页。界面上的约定见 [ui-conventions.md](ui-conventions.md)。

## 合并方式

- 一律用普通合并提交（GitHub 上的「Create a merge commit」），不用 squash，也不用 rebase 合并。
- 原因：PR 里的每个提交都原样留在主分支历史里，每一处改动都能追到当初那次提交和它的说明；squash 会把它们压成一个，rebase 合并会改写提交。
- 建议在仓库设置里关闭 squash 和 rebase 两种合并方式，只留合并提交。

## 提交

- 每个 Worker / 会话只 `git add` 自己改过的具体文件，不用 `git add -A` 或 `git add .`。同一分支上可能有别人尚未提交的改动，整体添加会把它们混进你的提交。
- 推送前先 `git pull --rebase`，把远端的新提交接到前面。

## 谁来合并

合并必须由主人明确确认后才执行。Bot 和 Worker 可以开 PR、推送、补充说明，但不能自行合并。

## 命令示例

```sh
git add docs/git-workflow.md   # 逐个列出自己改的文件
git commit -m "docs: ..."
git pull --rebase && git push

gh pr merge 29 --merge   # 主人确认后执行；不要用 --squash / --rebase
```
