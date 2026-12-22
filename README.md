# Worktree Overview for Codex

**A Codex desktop plugin for understanding local Git branches, commits, worktrees, and the chats using them.**

[English](#english) · [中文](#中文)

---

## English

**Worktree Overview is a Codex desktop plugin** that places a visual graph of local Git branches, commits, and worktrees in the Codex chat plugin panel. It links Codex chats to worktrees so you can see which workspace a chat uses, which branch it checks out, and how branches reach the main line.

![Worktree Overview showing four worktrees and a sample commit graph](plugins/worktree-overview/assets/worktree-overview-screenshot.png)

### Features

- Explore local branches, remote-tracking branches, and commit relationships in one graph, with `main` as the default main line.
- The panel opens in **All branches** and scrolls to the current chat’s worktree. Opening a worktree by path locates that worktree in the same view.
- Opening the panel or a repository and clicking **Refresh** show local data first, then run `git fetch` in the background. The graph, branch counts, and worktree cards update together.
- Each card shows file changes separately from commit status. ↑ counts commits unique to the worktree and ↓ counts commits unique to the comparison branch. The first row compares with the local mainline. The second compares with the remote upstream, including on the mainline itself.
- Choose **Remote branches** beside the branch filter to browse remote history. For paired branches, switch between local history, remote history, and **Incoming**. Clicking the remote counts on a worktree with incoming changes opens just those commits. Click a commit to inspect its files.
- See each worktree beside its branch and HEAD commit, with the workspace for the current chat highlighted.
- Keep all worktree cards available while browsing a single branch; click a worktree card or graph marker to switch the plugin's graph view to that worktree's branch.
- Open a worktree card to inspect changed files, its HEAD commit, and linked Codex chats.
- Remove a clean worktree from its card after reviewing a confirmation dialog. The primary worktree, current-chat worktree, locked worktrees, and worktrees with changes cannot be removed. The branch is preserved.
- Inspect merge direction and available local reflog records for branch switches, rebases, and main-line updates.
- The UI follows Codex’s language setting and currently includes Chinese and English. Additional languages can be added as separate locale catalogs.

### Built for Codex

The plugin runs through Codex’s plugin panel and a local MCP server. It is designed for local repositories and local Codex chats in the Codex desktop app. It is not a VS Code extension, a hosted web app, or a GitHub App.

### Install

Requirements: macOS, Codex CLI, Git, and Node.js 18 or later. Run:

```sh
git clone https://github.com/jinhefeng/codex-worktree-overview.git
cd codex-worktree-overview
codex plugin marketplace add .
codex plugin add worktree-overview@local-worktree-tools
```

Enable **Worktree Overview** in Codex desktop plugin settings. To enable it only for a project, add this to that repository’s `.codex/config.toml`:

```toml
[plugins."worktree-overview@local-worktree-tools"]
enabled = true
```

Open the plugin panel from a Codex chat in a local project. The plugin uses the directory supplied by the current chat when available. If Codex does not provide a usable directory, choose a local Git repository in the panel.

### Data and limitations

- The panel fetches from configured Git remotes without prompting for credentials. It updates and prunes remote-tracking branches only. It does not run pull, merge, rebase, push, or checkout, or modify the index or working files.
- The last successful fetch time records when the plugin last fetched all remotes successfully. If a remote fails, its cached data remains visible with a warning. The timestamp is stored in the local user cache.
- Without an upstream, the mainline can still be compared with a same-named branch on `origin` or a unique same-named remote branch. The card labels this as a comparison only. No upstream is configured automatically.
- The plugin reads local Git state, commits, and available reflog entries. Selecting a worktree changes only the plugin's graph view; it does not run `git switch` or change the Codex chat directory.
- The optional cleanup action runs `git worktree remove` only after explicit confirmation and only for a clean, unlocked worktree that is neither primary nor used by the current chat. It removes the whole worktree directory, including ignored files, and its Git registration; it keeps the branch and commits.
- It uses the local Codex App Server to read titles and directories of non-archived chats, so it can associate chats with worktrees.
- Reflog entries can expire, be cleaned up, or be absent in a fresh clone. In those cases, activity history may be incomplete while current Git state remains available.
- Merge status is based on Git commit ancestry. Equivalent changes introduced by squash or rebase may still appear as not merged.

### Uninstall

```sh
codex plugin remove worktree-overview@local-worktree-tools
codex plugin marketplace remove local-worktree-tools
```

---

## 中文

**Worktree 总览是一款 Codex 桌面插件**，在 Codex 聊天旁的插件面板中，用一张提交图展示本机 Git 分支、提交和 worktree。它会关联 Codex 会话，帮助你看清当前聊天在哪个工作区、工作区检出了哪个分支，以及分支如何进入主线。

### 功能

- 在同一张图中查看本地分支、远端跟踪分支和提交关系，默认以 `main` 为主线。
- 打开面板时默认显示「全部分支」，自动定位到当前聊天所在工作区。手动输入 worktree 路径打开时，会在同一视图中定位到指定工作区。
- 打开面板、打开仓库或点击「刷新」时，先显示本地数据，再在后台执行 `git fetch`。完成后一起更新提交图、分支统计和工作区卡片。
- 卡片分开显示文件改动和提交状态。↑ 表示工作区独有的提交数，↓ 表示对比分支独有的提交数。第一行对比本地主线，第二行对比远程跟踪分支。主线工作区同样展示远程差异。
- 点击分支筛选旁的「远程分支」查看远程历史。有对应本地分支时，可在本地历史、远程历史和「落后提交」之间切换。点击工作区卡片上的远程差值可直达落后提交，再点任一提交查看改动文件。
- 将工作区标记放在对应提交和分支旁，并突出显示当前会话的工作区。
- 查看单个分支时仍保留全部工作区卡片；点击卡片或图中的工作区标记，可将插件提交图切换到该工作区的分支。
- 展开工作区卡片查看改动文件、HEAD 提交和关联的 Codex 会话。
- 可以从卡片清理工作区：确认后移除整个目录和 Git worktree 注册信息，并保留分支。主工作区、当前聊天工作区、已锁定或有未提交改动的工作区不可清理。
- 查看 Git 合并方向，以及本机 reflog 中可读取的分支切换、变基和主线更新记录。
- 界面跟随 Codex 语言设置，提供中文和英文；其他语言可通过独立语言目录扩展。

### 它是 Codex 插件

插件通过 Codex 的插件面板和本地 MCP 服务运行，面向 Codex 桌面端的本机聊天与本机仓库。它不是 VS Code 扩展，也不是独立托管的网站或 GitHub 应用。

### 安装

需要 macOS、Codex CLI、Git 和 Node.js 18 或更新版本。在终端运行：

```sh
git clone https://github.com/jinhefeng/codex-worktree-overview.git
cd codex-worktree-overview
codex plugin marketplace add .
codex plugin add worktree-overview@local-worktree-tools
```

在 Codex 桌面端的插件设置中启用 **Worktree Overview**。若希望只在某个项目中启用，可在仓库的 `.codex/config.toml` 添加：

```toml
[plugins."worktree-overview@local-worktree-tools"]
enabled = true
```

从本机项目中的 Codex 聊天打开插件面板。插件优先使用当前聊天提供的目录；如果 Codex 没有提供可用目录，可以在面板中选择 Git 仓库路径。

### 数据与限制

- 插件使用已配置的 Git 远程仓库，获取时不弹窗索要凭据。只更新远程跟踪分支并清理远程已删除的跟踪引用，不自动拉取合并、变基、推送或切换分支，不改动暂存区和工作区文件。
- 「上次成功获取远程信息」记录插件最近一次成功获取全部远程仓库的时间，保存在本机用户缓存中。获取失败时保留对应仓库的已有数据，并提示数据可能过期。
- 主线未关联上游时，优先与 `origin` 上的同名分支比较，否则只在同名远程分支唯一时比较。卡片会注明仅作比较，插件不会自动设置上游。
- 选择工作区只切换插件中的提交图视图，不会执行 `git switch`，也不会修改 Codex 聊天目录。
- 清理功能会在明确确认后运行 `git worktree remove`，仅适用于干净、未锁定且既非主工作区也非当前聊天工作区的 worktree。它会删除整个 worktree 目录（包括被忽略的文件）和 Git 注册信息，但保留分支与提交。
- 插件通过 Codex 本机 App Server 读取未归档会话的标题和目录，用于把聊天关联到 worktree。
- Git reflog 可能过期、被清理，或在新克隆中不存在；此时历史操作记录可能不完整，但当前 Git 状态仍可查看。
- 合并状态依据 Git 提交祖先关系判断。Squash 或 rebase 后的等价改动可能仍显示为未并入。

### 卸载

```sh
codex plugin remove worktree-overview@local-worktree-tools
codex plugin marketplace remove local-worktree-tools
```
