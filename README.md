# Ovis 增强版

[Ovis](https://github.com/ovis-sh/ovis) 是 [herdr](https://github.com/herdrdev/herdr) 的网页和手机客户端，可以在浏览器里和电脑上跑着的 Claude Code、Codex 这些 Agent 聊天。

我自己每天在用，顺手改了 11 处。这个仓库是改好的完整源码，基于官方 0.5.19，装上就能用。它是个人修改版，和 Ovis 官方无关。

![搜索会话](docs/plus/session-search.png)

## 改了什么

### 搜索所有会话

左侧栏顶部多了「搜索会话」，快捷键 `⌘⇧F`。Claude Code、Codex、Antigravity、OMP 在这台电脑上聊过的内容都能搜，右边直接预览，命中的那句会定位出来。中英文之间有没有空格、词的先后顺序都不影响，搜「Figma导出」能找到标题是「集成 Figma 导出功能」的会话。

Claude Code 和 Codex 的会话还能在每行的「⋯」里重命名、删除。给标签页改名时，会话标题也跟着改，关掉以后照样按新名字搜得到。删除不能恢复；开了 `ccs` 同步的话，其他电脑上的那份也会删。

- 会话还开着，就切过去；已经关了，就在原来的目录里恢复，接着聊。
- 不输关键词时，列出近 30 天关掉的会话，误关了可以从这里找回来。
- 每天自动跑的定时任务标题都差不多，默认收起。

搜索靠 [`ccs`](https://github.com/osen77/cc-session)，我写的另一个开源命令行工具，安装时会一起装好。

### 回到会话，先看到自己问了什么

回答一长，自己的提问早就滚没了，隔一会儿回来想不起这个会话在做什么。现在聊天顶部会留一行，写着眼前这段回答对应的提问。点文字能展开全文，对着下面的回答看；点右边的箭头跳到那条提问。

如果你只回了「👌 修吧」这种短句，后面会带上它之前那条完整的提问。

### 之前的会话，看得出是哪个

在工作区上点右键打开「之前的会话」，标题改成会话自己的名字，下面显示你最后说的那句话。官方版显示的是第一句话，聊久了很难对上号。

### 只写了文件名也能点开

Agent 经常只说「已保存到 `report.md`」，不带目录，点了打不开。现在会翻这段对话里提到过的路径，找到那个文件再打开。

### 侧边栏更紧凑

去掉了工作区前的图标、树形连线和多余的缩进，工作区名称变淡，Agent 更显眼，一屏能多看几行。

### 点一下就新建标签页

工作区标题右侧多了一个「+」，点一下就在这个工作区新开标签页，不再弹窗。用的是你上次在新建弹窗里选的 Agent，鼠标停上去能看到这次会开哪个；想换一个，从「⋯」里的「新建 Agent 标签页」选一次就行。启动失败时才会弹出原来的窗口，写明原因。

### 上下文用了多少，直接看数字

输入框旁的圆环换成百分比，比如 `42%`，表示已经用掉的部分。鼠标停上去能看到具体 Token 数。Agent 没有报告窗口大小时，按 1M 估算。

### Antigravity 切模型

在聊天框点模型名就能切模型，点旁边的档位能切推理强度。新建会话时，同一个模型只列一行，并记住你上次选的。如果你自定义过 `agy` 的状态栏，模型和用量也能读出来。

### 给 Claude 发消息更稳

官方 0.5.19 里，长消息或电脑很忙的时候，发出去可能只弹一条警告，文字却留在终端的输入框里没有提交。这里把官方在 0.5.19 之后合并的几处修复提前搬了过来，另外补了一处：发送前的检查比较慢时，会提前换上新的 herdr 连接，检查一通过就发，不会因为连接被断开而失败（已[提交给官方](https://github.com/ovis-sh/ovis/pull/8195)）。

粘贴后等 5 秒还看不到文字时，仍然会提示未确认，免得没看清内容就按下回车。

### Claude 跑命令时正文不再跳

Claude Code 执行命令时，手机上的正文会一出一没地跳动，这里修好了。同样的修复已经[提交给官方](https://github.com/ovis-sh/ovis/pull/7731)。

### `~/.claude/projects` 可以是软链接

把 Claude 的会话记录挪到外接硬盘、再用软链接指回来的话，官方版会显示空对话。这里放行了这一个目录，条件是链接和它指向的目录都属于你自己。

## 安装

目前只在 macOS（Apple 芯片）上用过。Linux 理论上能装，还没试过；Windows 不支持。

需要先有：

- [herdr](https://herdr.dev) 0.9.3 或更新
- [Bun](https://bun.sh) 1.5 或更新：`curl -fsSL https://bun.sh/install | bash`

**1. 装过官方版的，先停掉并移除。** 设置会保留。没装过就跳过这步。

```bash
herdr plugin action invoke devswha.ovis.stop
herdr plugin list            # 看 devswha.ovis 是怎么装的
herdr plugin unlink devswha.ovis      # 用官网脚本装的
herdr plugin uninstall devswha.ovis   # 用 herdr plugin install 装的
```

**2. 安装这个版本。** 会在你的电脑上从源码构建。

```bash
herdr plugin install osen77/ovis-plus
herdr plugin action invoke devswha.ovis.start
```

然后打开 <http://127.0.0.1:7317>。以后 herdr 启动时它会跟着启动。

安装时会顺带把 `ccs` 装到 `~/.local/bin`，搜索会话要用。已经装过的不会动，版本低于 0.6.6 会提示你升级。万一没装上，Ovis 照样能用，只是搜不了会话，可以自己补装：

```bash
curl -fsSL https://raw.githubusercontent.com/osen77/cc-session/master/install.sh | bash
```

手机连接、Tailscale、访问口令这些和官方版一样，看[官方文档](docs/guide.md)。默认只有本机能访问，要开给别的设备，先按文档设好口令。

## 更新

我跟进官方新版本后，Ovis 里会照常出现更新提示，点「更新」就行，补丁会一起带上。

不要再跑官网的安装脚本，它会换回官方版。

## 换回官方版

```bash
herdr plugin action invoke devswha.ovis.stop
herdr plugin uninstall devswha.ovis
curl -fsSL https://ovis.sh/install.sh | sh
```

`ccs` 会留在电脑上，不要的话删掉 `~/.local/bin/ccs`。

## 只想要其中几个

补丁都在 [`local-patches/patches`](local-patches/patches)，互不依赖，可以单独打到官方源码上：

```bash
git clone --branch v0.5.19 https://github.com/ovis-sh/ovis.git
local-patches/apply.sh ./ovis session-search context-percent
```

| 目录 | 对应功能 |
|---|---|
| `session-search` | 搜索所有会话 |
| `chat-query-bar` | 聊天顶部显示对应的提问 |
| `session-history-titles` | 之前的会话显示标题和最后一句 |
| `context-file-paths` | 只写文件名也能点开 |
| `sidebar-flat-tree` | 紧凑侧边栏 |
| `quick-new-tab` | 一键新建标签页 |
| `context-percent` | 上下文百分比 |
| `agy-launch` | Antigravity 切模型 |
| `claude-send-reliable` | 给 Claude 发消息更稳 |
| `claude-preview-blink` | 修复正文跳动 |
| `claude-symlink-projects` | 会话目录可以是软链接 |
| `protohub-connect` | 桌面版登录 ProtoHub 后自动配好 OMP 和 ph-cli |
| `home-screen-pairing` | iPhone 加到主屏幕的图标打开就连上，不用再扫码 |
| `omp-model-switch` | OMP 聊天里点模型名就能换模型和思考强度 |
| `skill-market` | 设置里的技能市场：从 ProtoHub 一键安装技能和 MCP；只有 GitHub 链接的技能新开对话让 OMP 装，仓库变了显示有更新；MCP 装给选中的一个 Agent，默认 OMP，要登录的在浏览器里点一次「允许」；`ovis://market?item=mcp:figma` 直接打开那一项 |

跟进官方新版本用 `local-patches/release.sh`，用法写在文件开头。

## 给自己的 ProtoHub 打包桌面版

桌面版可以在构建时指定一台 ProtoHub。用户第一次打开时点「登录 ProtoHub」，在浏览器里点允许，OMP、模型、密钥和 `ph-cli` 就都装好了。电脑上原有的 OMP 设置和其他供应商会保留，改动前先备份。没有指定地址的构建不会出现这个页面。

```bash
cd apps/desktop
OVIS_PROTOHUB_URL=https://hub.example.com \
OVIS_PROTOHUB_FALLBACK_URL=https://hub2.example.com \
OVIS_BUILD_RELAY_URL=wss://ovis.example.com \
OVIS_BUILD_RELAY_APP_URL=https://ovis.example.com \
bun scripts/build.ts
```

`OVIS_PROTOHUB_FALLBACK_URL` 是同一台 ProtoHub 的另一个地址，可以不写。平时都走第一个地址，它连不上时，登录和更新才换到这个；手机连接和模型请求不会换。

后两行是手机连接用的自建中继，可以不写。中继用 `local-patches/relay-host/install.sh` 装在一台 Mac 上，它只听本机端口，HTTPS 反代要自己配。中继只转发端到端加密的内容。升级 Ovis 后要重跑一次，手机页面得和电脑端同一版。

### 发布和自动更新

指定了 ProtoHub 的构建也从那里更新：登录时拿到一枚只能下更新包的凭据，启动时和之后每小时检查一次，下好后点「重启以更新」或退出时换上。它不读上游的更新源。

```bash
local-patches/publish-desktop.sh            # Apple 芯片和 Intel 一起打包、检查、发布
local-patches/publish-desktop.sh --dry-run  # 只打包和检查
```

地址和证书名写在 `~/.config/ovis-plus/desktop.env`，格式见脚本开头。版本号自动递增，0.5.19 的第一次发布是 0.5.19001。每一版必须用同一张证书签名，换了证书，装过的人就更新不了；脚本发现签名身份变了会停下。

### 模型配置跟着走

登录之后，App 启动时和每小时向 ProtoHub 取一次这个人的模型配置，有变化就并进 OMP：新模型带好上下文、输出上限和图片张数，默认模型换成最新的，下架的拿掉。自己改过的设置不会被动。

`ph-cli` 没有 Windows 版，Windows 上会跳过这一步。

## 已知限制

- 搜索面板只有中文，也只搜装了 Ovis 的这台电脑，远程电脑上的会话搜不到。
- 恢复会话时用 Agent 的默认模型，不会还原当时选的模型。

## 许可证

Ovis 由 devswha 及贡献者开发，采用 [MIT 许可证](LICENSE)，这里的修改也一样。`ccs` 同样是 MIT。官方说明见 [README.upstream.md](README.upstream.md)。
