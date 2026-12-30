# dsh-session-board（会话白板）

> 仓库：https://github.com/zyc-joyson/dsh-session-board

![npm](https://img.shields.io/npm/v/@zyc-joyson/dsh-session-board)
![downloads](https://img.shields.io/github/downloads/zyc-joyson/dsh-session-board/total)
![latest](https://img.shields.io/github/v/release/zyc-joyson/dsh-session-board)


一个 DeepSeek Harness 插件：给每个对话一张白板。按轮次折叠/复原对话（模型看不到选中的轮次、聊天界面照旧显示原文）；分叉用的是 DSH 官方原生能力，本插件只在侧边栏会话行「⋯」菜单里补一个**选轮次的入口**；把选中的轮次导出成脱敏交接包并投递到已有或新建会话；另有任务清单总结与工作区迁移。

![右侧栏「白板」标签：上面是任务清单，下面是轮次列表（每轮同时给出原文与模型可见）](docs/images/board.png)


## 安装

从 GitHub 安装（当前推荐）：

```sh
dsh plugin --profile desktop add github:zyc-joyson/dsh-session-board
# 其它 profile 把 desktop 换成对应名字，例如 web
```

从 npm 安装（`@zyc-joyson/dsh-session-board` 发布后可用）：

```sh
dsh plugin --profile desktop add @zyc-joyson/dsh-session-board
```

或下载 tgz 手动安装：

1. 下载 [zyc-joyson-dsh-session-board-1.0.2.tgz](https://github.com/zyc-joyson/dsh-session-board/releases/download/v1.0.2/zyc-joyson-dsh-session-board-1.0.2.tgz)（或到 [Releases](https://github.com/zyc-joyson/dsh-session-board/releases) 取）；
2. DSH → **Plugins → Add plugin**，指向这个 tgz；
3. 可选：把 `skills/dsh-handoff/SKILL.md` 复制到 `%USERPROFILE%\.dsh\skills\dsh-handoff\`，接收方才能认交接包。

下载地址（右键另存为）：

```
https://github.com/zyc-joyson/dsh-session-board/releases/download/v1.0.2/zyc-joyson-dsh-session-board-1.0.2.tgz
```
## 它能做什么

### 1. 总结白板（右侧栏「白板」标签）

- **任务清单**：点「模型总结」，用当前模型读这段对话，生成"做了什么"的清单；
- **两种范围**：整段对话 / 只算选中的轮次 / 最近 10 轮；
- **两种形态**：**台账**（平铺，只列已发生的事）与**看板**（已完成 / 进行中 / 待办）；
- 每条可勾选（完成）、删除、手写添加（＋ 内联输入，回车提交）。
- 数据存 `~/.dsh/session-board/boards.json`，**不写进会话日志**，模型看不到，也不影响对话。

### 2. 轮次双层视图 + 折叠/复原

右侧栏「白板」下半部分是**轮次**列表，每行同时给出：

- **原文**：聊天记录里看到的版本；
- **模型可见**：模型下一次请求里真正看到的内容。

选中若干轮（点选 / Shift 区间），点「折叠所选」——插件会**按轮逐条折叠**，每轮一个占位，占位就在它原来的位置：

- 插件向会话**追加一条占位消息**，用 `surfaceOp: replace` 顶掉那几轮；
- **模型看不见原文了，聊天界面照旧显示原文**（人类转录只取 append 事件，替换件是 model-only）；
- 原文仍在日志里，点「复原」可以让模型重新看见：**逐轮原位换回**，顺序和轮次数量都不变；也可以选中多条已折叠的轮次点「复原所选」批量复原。

白板标题下面那行会显示 `会话标题 · <id 前 8 位> · src=…`，用来确认"我现在操作的是哪条会话"——同名副本很多时这一步很关键。

### 3. 修改对话工作区（会话行菜单）

- **复制**：在目标工作区生成一份同历史的新会话，原会话保留，**标题自动加「（副本）」**（避免出现一堆同名会话）；
- **移动**：复制 + 归档原会话。

> 会话属于哪个工作区，是按**创建时**记录的目录校验的。本插件不改会话 header，所以"移动"＝在目标目录新建同历史会话＋归档原会话，会话 id 会变。

![修改对话工作区：勾选目标工作区（可多选），选移动或复制](docs/images/workspace.png)

### 4. 分叉会话：官方分叉的选轮次入口（侧边栏会话行「⋯」菜单）

**分叉是 DSH 官方原生能力，不是本插件新增的功能。** DSH 自带的「分叉会话」在侧边栏会话行「⋯」菜单和会话底部都有入口，默认从最新完成的轮次分叉。本插件只是复用同一个入口，补一个能指定分叉点的选择器：

- 点法：侧边栏对应会话的「⋯」→「分叉会话（选轮次）…」→ 在列表里点选一轮（每行都是一轮真实提问，右侧是事件序号）；
- 底层调用官方 `sessions.fork({ sessionId, atSeq, increaseTitle: true })`，没有自造分叉逻辑；
- 结果是到那一轮为止的完整历史副本，原对话不动，标题自动记为「原标题 · 第 N 轮分叉」；
- 不想要这个入口可以不用它，官方的三点菜单分叉、快捷键和底部按轮分叉都不受影响。

![分叉会话（选轮次）：每行是一轮真实提问，右侧是事件序号](docs/images/fork.png)

### 5. 导出交接包

在轮次列表选中若干轮 →「导出所选」：

- **预览**：对话框里直接显示整份 markdown（信封 + 交接卡 + 附录）；
- **本机**：不脱敏，路径保留绝对形式；可顺手投递到另一个会话；
- **外发**：抹掉密钥、本机路径、主机名、内网地址、联系方式，先给预览再落盘；
- **打开文件夹**：导出后在资源管理器里定位到那份文件。

投递有三种目标：

| 目标 | 机制 | 你能看到什么 |
|---|---|---|
| 已有对话（默认） | `agent.inject` | 聊天里不新增消息，那句话进入模型下一次请求，**不会自动开始**，要在那边发一句话才生效 |
| 已有对话（勾"投递后自动开始"） | `agent.followup` | 目标会话里出现一条 `[交接包]` 消息，并立刻开跑 |
| 冷会话（没打开） | 先自动 `resume` 再投递 | 同上，不需要你先点开它 |
| 新建对话（当前工作区） | 官方工作区空白会话（0.4 走 `uiWorkspace.connectWorkspace`，旧版 `sessions.create`）+ `followup` | 新会话里出现一条 `[交接包]` 消息，并立刻开跑 |


文件结构固定：信封（`<!-- dsh-handoff:v1 ... -->`）+ 交接卡（这一段在干什么 / 已确定的事实 / 动过的东西 / 还差什么）+ 附录（原始轮次、工具调用）。

![导出对话框：选轮次 → 预览全文 / 选通道 / 选投递目标](docs/images/export.png)

配套 skill（可选）：`skills/dsh-handoff/SKILL.md`。它不属于插件本体，是**给接收方模型看的说明**——让收到 `<!-- dsh-handoff:v1` 的模型把正文当"记录"而不是"当前指令"、不重跑附录里的命令、遇到"源机器文件"时直说没有。

- 只在自己机器上折叠/迁移/导出，不装它也没关系；
- 要把交接包发给别人（或别的机器），**对方需要装**，否则对方模型只会当普通文本读。

安装（装完重启 DSH，技能目录是启动时扫描的）：

```
mkdir "%USERPROFILE%\.dsh\skills\dsh-handoff" 2>nul
copy skills\dsh-handoff\SKILL.md "%USERPROFILE%\.dsh\skills\dsh-handoff\SKILL.md"
```

## 已知限制（请务必读）

1. **复原是逐轮原位的，但轮内是文本级。** 每轮换回原位，顺序和轮数不变；但每轮内部装的是**纯文本**：助手回复会以 user 消息形式放回，工具卡片、附件、代码块结构不还原；单轮超 4 万字会截断并注明。
2. **折叠不是官方压缩（compaction）。** 官方压缩是"模型写摘要替换一段"；这里是"一句占位替换一段"。两者都在日志里留痕，但不要混称。
3. **折叠只影响模型。** 聊天界面永远显示原文，所以状态只能从轮次列表里确认。
4. **缓存**：折叠点之前的 token 前缀不变，可能命中；折叠点之后必然重算。命中与否还取决于服务端缓存是否过期。
5. **导出里的「文件」列表仍可能有噪点**：它是从工具参数里正则抽的路径，偶尔会把非文件也列进来；工具调用本身已按 id 去重。
6. **界面列表可能滞后**：移动/复制/新建后会调用 `sessions.refresh()`，但若通过插件工具在后台触发，侧栏可能仍需手动刷新才看到新会话。
7. **仅本机可读**：外发通道会把路径降级成 `«本地路径»`，接收方没有你的磁盘。
8. **插件不会批量改归档**：任何归档操作都要先列出"id + 工作区 + 第一句话"由你逐条确认；插件界面本身没有一键归档全部。


## 会话身份（避免操作错对象）

插件提供 `session_board_whoami`，直接返回**当前正在运行的会话 id**。`session_board_get` / `session_board_set` / `session_board_summarize` 的 `sessionId` 都可以省略，省略时默认作用于当前会话——这样模型不会因为"猜自己是谁"而操作到副本上。

## 数据与文件



| 位置 | 内容 |
|---|---|
| `~/.dsh/session-board/boards.json` | 每个会话的任务清单 |
| `~/.dsh/session-board/exports/*.md` | 导出的交接包 |
| `~/.dsh/skills/dsh-handoff/SKILL.md` | 接收方技能 |

## 开发

源码在插件仓库根目录：`index.js`（Host）、`client.js`（浏览器）、`handoff.js`（导出/脱敏/投递）。

```powershell
npm pack
# 然后在 Plugins 里 remove → install（指向生成的 tgz）
```

设计文档见 [`docs/design-turn-hide-merge.md`](docs/design-turn-hide-merge.md)。
