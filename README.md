# dsh-session-board（会话白板）

给每个 DeepSeek Harness 会话一张白板：按轮折叠/复原、总结任务、导出或投递交接包、迁移工作区，并给官方分叉补一个选轮次的入口。

![右侧栏「白板」：上半部分是任务清单，下半部分是轮次列表](docs/images/board.png)

## 版本支持

- **DSH 0.4.x**：支持，已在 `0.4.0-rc.2` 上实测（`engines.dsh` 为 `>=0.4.0-rc.2 <0.5.0-0`）。
- **DSH 0.3.x 及更早**：不支持。工作区复制/移动依赖 0.4 的 `sessionData.fork` 与 `agents.createFromData`。

## 安装

```sh
# GitHub
dsh plugin --profile desktop add github:zyc-joyson/dsh-session-board
# npm
dsh plugin --profile desktop add @zyc_joyson/dsh-session-board
```

其它 profile 把 `desktop` 换成对应名字。也可以下载 [v1.0.6 tgz](https://github.com/zyc-joyson/dsh-session-board/releases/download/v1.0.6/zyc_joyson-dsh-session-board-1.0.6.tgz)，在 **Plugins → Add plugin** 里安装。

如果要把交接包发给别人或别的机器，接收方还需要配套 skill；只在本机用可以跳过：

```sh
mkdir "%USERPROFILE%\.dsh\skills\dsh-handoff" 2>nul
copy skills\dsh-handoff\SKILL.md "%USERPROFILE%\.dsh\skills\dsh-handoff\SKILL.md"
```

装完重启 DSH。

## 功能

### 折叠与复原

右侧栏「白板」的轮次列表同时显示**原文**（聊天记录里看到的）和**模型可见**（模型请求里真正看到的）。选中轮次后点「折叠所选」，每轮在原位替换成一条占位消息：

- 模型看不到这些轮的原文，聊天界面仍显示原文；
- 原文留在会话日志里，点「复原」或「复原所选」按轮换回原位；
- 折叠不是官方压缩，只改变模型可见内容，不删日志。

### 任务白板

点「模型总结」让当前模型读会话生成任务清单，支持整段 / 选中轮次 / 最近 10 轮，输出台账（平铺）或看板（已完成 / 进行中 / 待办）。任务可勾选、删除、手动添加；保存在 `~/.dsh/session-board/boards.json`，不写进会话日志。

### 导出交接包

在轮次列表选中若干轮后「导出所选」：可先预览 markdown，再导出到本机或外发。轮次以真实用户输入为界，同轮注入的提醒、时间等上下文不会切断助手回复。

- **本机**：不脱敏，保留绝对路径，可顺手投递到另一个会话；
- **外发**：脱敏密钥、任意 Windows 盘符路径、Unix 主目录路径、主机名、内网地址、邮箱和手机号，先预览再落盘；
- **投递**：已有会话默认只注入下一轮上下文（不自动开跑），勾选后走 `followup` 立即开始；冷会话会先 `resume`；也可新建到当前工作区的空白会话并开跑。

导出文件包含信封（`<!-- dsh-handoff:v1 ... -->`）、交接卡（这一段在干什么 / 已确定的事实 / 动过的东西 / 还差什么）和附录（原始轮次、工具调用）。`skills/dsh-handoff/SKILL.md` 用来告诉接收方这是一份记录而不是当前指令。

### 分叉会话（选轮次）

分叉是 DSH 官方能力。本插件只在侧边栏会话行「⋯」菜单增加 **「分叉会话（选轮次）…」**：选一轮，调用官方 `sessions.fork({ atSeq })` 生成到那一轮为止的历史副本，原对话不动；官方原有的分叉入口不受影响。

### 修改对话工作区

会话行「⋯」→「修改对话工作区」：

- **复制**：把同历史会话建到目标工作区，原会话保留，标题加「（副本）」；
- **移动**：复制后归档原会话。

移动会生成新的会话 id，本插件不会改写原会话的工作区归属。

## 已知限制

- 复原是**逐轮原位、轮内纯文本**：工具卡片、附件、代码块结构不还原，单轮超过 4 万字会截断并注明。
- 折叠只影响模型；折叠点之后的提示词缓存会失效。
- 外发的「文件」列表是从工具参数正则抽取的，偶尔有噪点。
- 移动 / 复制 / 新建后侧栏可能需要刷新才显示新会话。
- 插件不提供一键归档全部；归档前会先列出 id、工作区和首句供确认。

## 会话身份与数据

`session_board_whoami` 返回当前会话 id；`session_board_get` / `session_board_set` / `session_board_summarize` 的 `sessionId` 省略时默认当前会话。

| 位置 | 内容 |
|---|---|
| `~/.dsh/session-board/boards.json` | 每个会话的任务清单 |
| `~/.dsh/session-board/exports/*.md` | 导出的交接包 |
| `~/.dsh/skills/dsh-handoff/SKILL.md` | 接收方 skill |

## 开发

代码在仓库根目录：`index.js`（Host）、`client.js`（浏览器）、`handoff.js`（导出、脱敏、投递）。测试用 Node 内置 test runner：

```sh
npm test
npm pack
```

设计文档见 [docs/design-turn-hide-merge.md](docs/design-turn-hide-merge.md)。
