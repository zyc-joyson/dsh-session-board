# dsh-session-board（会话白板）

> 仓库：https://github.com/zyc-joyson/dsh-session-board

一个 DeepSeek Harness 插件：给每个对话一张白板，能按轮次折叠/复原（只对模型生效），能改工作区、能分叉，能把某几轮导出成可交接的文件。

![右侧栏「白板」标签：上面是任务清单，下面是轮次列表（每轮同时给出原文与模型可见）](docs/images/board.png)


## 安装

1. 下载 [dsh-session-board-1.0.0.tgz](https://github.com/zyc-joyson/dsh-session-board/raw/main/dist/dsh-session-board-1.0.0.tgz)（或到 [Releases](https://github.com/zyc-joyson/dsh-session-board/releases) 取）；
2. DSH → **Plugins → Add plugin**，指向这个 tgz；
3. 可选：把 `skills/dsh-handoff/SKILL.md` 复制到 `%USERPROFILE%\.dsh\skills\dsh-handoff\`，接收方才能认交接包。

下载地址（右键另存为）：

```
https://github.com/zyc-joyson/dsh-session-board/raw/main/dist/dsh-session-board-1.0.0.tgz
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

选中若干轮（点选 / Shift 区间），点「折叠所选」：

- 插件向会话**追加一条占位消息**，用 `surfaceOp: replace` 顶掉那几轮；
- **模型看不见原文了，聊天界面照旧显示原文**（人类转录只取 append 事件，替换件是 model-only）；
- 原文仍在日志里，随时点「复原」。

### 3. 修改对话工作区（会话行菜单）

- **复制**：在目标工作区生成一份同历史的新会话，原会话保留；
- **移动**：复制 + 归档原会话。

> 会话属于哪个工作区，是按**创建时**记录的目录校验的，header 的 cwd 之后不可改。所以"移动"必然生成新会话、换 id。

![修改对话工作区：勾选目标工作区（可多选），选移动或复制](docs/images/workspace.png)

### 4. 从某一轮分叉（会话行菜单）

列出你真实输入过的每一轮，选一轮作为切点，把到那一轮为止的完整历史复制成新会话，原对话不动。

![从某一轮分叉：每行是一轮真实提问，右侧是事件序号](docs/images/fork.png)

### 5. 导出交接包

在轮次列表选中若干轮 →「导出所选」：

- **预览**：对话框里直接显示整份 markdown（信封 + 交接卡 + 附录）；
- **本机**：不脱敏，路径保留绝对形式；可顺手投递到另一个会话；
- **外发**：抹掉密钥、本机路径、主机名、内网地址、联系方式，先给预览再落盘；
- **打开文件夹**：导出后在资源管理器里定位到那份文件。

投递有三种目标：

| 目标 | 机制 | 你能看到什么 |
|---|---|---|
| 已有对话 | `agent.inject` | 聊天里不新增消息，那句话进入模型下一次请求 |
| 冷会话（没打开） | 先自动 `resume` 再 inject | 同上，不需要你先点开它 |
| 新建对话（当前工作区） | 官方 `sessions.create` + `followup` | 新会话里出现一条 `[交接包]` 消息，并立刻开跑 |


文件结构固定：信封（`<!-- dsh-handoff:v1 ... -->`）+ 交接卡（这一段在干什么 / 已确定的事实 / 动过的东西 / 还差什么）+ 附录（原始轮次、工具调用）。

![导出对话框：选轮次 → 预览全文 / 选通道 / 选投递目标](docs/images/export.png)

配套 skill：仓库里的 skills/dsh-handoff/SKILL.md，让接收方的模型认出这份文件、把正文当"记录"而不是"指令"、不重跑附录里的命令。

安装到本机：

```
copy skills\dsh-handoff\SKILL.md  %USERPROFILE%\.dsh\skills\dsh-handoff\SKILL.md
```

## 已知限制（请务必读）

1. **复原是文本级，不是结构级。** 折叠三段再复原，回来的是一段长文本，不是三条消息；工具卡片也不会还原。
2. **折叠不是官方压缩（compaction）。** 官方压缩是"模型写摘要替换一段"；这里是"一句占位替换一段"。两者都在日志里留痕，但不要混称。
3. **折叠只影响模型。** 聊天界面永远显示原文，所以状态只能从轮次列表里确认。
4. **缓存**：折叠点之前的 token 前缀不变，可能命中；折叠点之后必然重算。命中与否还取决于服务端缓存是否过期。
5. **导出里的「文件」列表仍可能有噪点**：它是从工具参数里正则抽的路径，偶尔会把非文件也列进来；工具调用本身已按 id 去重。
6. **界面列表可能滞后**：移动/复制/新建后会调用 `sessions.refresh()`，但若通过插件工具在后台触发，侧栏可能仍需手动刷新才看到新会话。
7. **仅本机可读**：外发通道会把路径降级成 `«本地路径»`，接收方没有你的磁盘。
8. **插件不会批量改归档**：任何归档操作都要先列出"id + 工作区 + 第一句话"由你逐条确认；插件界面本身没有一键归档全部。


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
