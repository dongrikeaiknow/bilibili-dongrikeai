# 云上观测站 · UP OBSERVATORY

> 给 B 站 UP 主自己用的本地数据看板：把每一次更新，记成慢慢上升的线。

**云上观测站**是一个不做排行榜、不上传档案的个人数据看板。输入 B 站公开数字 UID，就能把粉丝、关注、总播放、总点赞、总评论、总投币和近期作品一天一天收进本机，慢慢看自己的成长曲线。不登录也能用；想读完整作品列表和总量，可以在页面里粘贴自己的 B 站 Cookie（可选，只存本机）。

- **在线预览（GitHub Pages，静态示例模式）**：<https://dongrikeaiknow.github.io/bilibili-dongrikeai/>
- **本地完整应用**：双击 [`启动看板.bat`](启动看板.bat)
- **用户使用手册（功能、CSV/JSON 格式、常见问题）**：[`云上观测站/README.md`](云上观测站/README.md)
- **给新 Agent / 维护者的上手文档**：[`AGENTS.md`](AGENTS.md)

当前版本：`1.2.1`（2026-12-31，新增可选登录 B 站读完整作品、修复作品统计被当成 0 的问题，并增加同步失败/登录失效/当天未同步的顶部提醒）。

---

## 在线版和本地版有什么区别

| | 在线预览（GitHub Pages） | 本地完整版（`node server.js`） |
| --- | --- | --- |
| 能看到什么 | 内置示例档案「麦穗观察室」 | 你自己保存的真实档案 / 示例档案 |
| 同步 B 站数据 | 不能 | 能（公开接口；可选登录 Cookie 读完整作品列表与总量） |
| 手动补录、删除 | 不能 | 能 |
| 导入 CSV / JSON、导出 JSON | 不能 | 能 |
| 数据保存在哪里 | 不保存，每次打开都是示例 | 只保存在本机 `云上观测站/data/state.json` |
| 主题、图表浏览、页面档案、给 GitHub 提反馈 | 能 | 能 |

在线版是纯静态页面，没有后端 API，因此只适合预览界面。直接双击 `云上观测站/web/index.html` 也是同样的静态示例模式；**要同步、补录、导入导出，必须启动本地服务**。页面在连不上本地服务时会自动进入示例模式并给出提示。

---

## 能做什么

- **公开数据同步**：输入数字 UID，读取粉丝、关注、总播放、总点赞、总评论、总投币和近期作品；同一天多次同步会更新当天记录，不会多出一行。未登录时 B 站常会风控作品列表，拿到多少算多少、缺的指标留空。
- **登录 B 站（可选，v1.2.0）**：在页面里粘贴浏览器里的 B 站 Cookie 并核对登录态，Cookie 只存在本机 `云上观测站/data/bili-cookie.txt`，不导出、不上传，可随时清除；登录后同步能读取完整作品列表和总播放、总评论、总投币。
- **手动补录**：给任意日期记一笔，六个指标至少填一项；留空的格子不会清掉旧数据。
- **历史档案迁移**：CSV 支持中英文表头、多种日期格式、千分位和「万 / 亿」写法；JSON 可以直接导入看板导出的文件。同一天的数据会合并，新的字段覆盖旧值，空字段不动旧值。
- **数据观察**：核心指标卡、成长曲线、作品热度排行、互动构成、作品小档案馆、进阶观察（粉丝 / 关注构成、单作品多指标追踪）、观测日志。
- **顶部提醒（v1.2.1）**：同步失败或完全没取到数据、已保存的 Cookie 失效、今天还没有记录时，看板顶部会常驻显示提示，并带「立即同步」/「更新登录」按钮，直到你处理完为止。
- **导出备份**：把当前 UP 主的资料、记录、时间戳和当次作品列表导出为 JSON。
- **设计**：奶油纸张底色 + 手绘云朵观测员，日间 / 夜间两套皮肤，手机端完整适配。
- **页面档案与反馈（v1.1.0）**：顶栏「反馈」按钮可把问题整理成 GitHub Issue；右下角「页面档案」展示页面名片、改版日志和文件指纹。

完整操作说明和字段解释见 [`云上观测站/README.md`](云上观测站/README.md)。

---

## 快速开始

### 环境

- **Node.js 18 或更高版本**（只使用标准库，不需要 `npm install`）
- Windows / macOS / Linux 均可运行；Windows 提供一键启动脚本

### Windows 一键启动

1. 确认电脑装有 Node.js 18+。
2. 双击仓库根目录的 [`启动看板.bat`](启动看板.bat)。
3. 脚本会先合成页面，再启动本地服务，并自动打开 `http://127.0.0.1:8787`。

启动脚本会优先使用 PATH 里的 `node`；找不到时会自动尝试常见安装位置（以及本机已有的 DSH 自带 Node 运行时）。首次打开看到的是示例档案「麦穗观察室」，它只用于预览，不会写入你的数据文件。

不想自动打开浏览器时，可以在 `cmd` 里运行：

```bat
启动看板.bat --no-open
```

### 手动启动（任意系统）

```bash
cd 云上观测站
node scripts/build.js
node server.js --open
```

不要自动打开浏览器就运行 `node server.js`。保持终端窗口开着；关掉窗口或按 `Ctrl+C` 即停止服务。默认只监听 `127.0.0.1:8787`，局域网中的其他设备访问不到。

运行测试：

```bash
cd 云上观测站
node --test
```

### 常用配置

| 环境变量 / 参数 | 默认值 | 说明 |
| --- | --- | --- |
| `PORT` | `8787` | 本地服务端口 |
| `HOST` | `127.0.0.1` | 监听地址；除非明确需要，不建议改成 `0.0.0.0` |
| `DATA_FILE` | `云上观测站/data/state.json` | 本地数据文件位置 |
| `COOKIE_FILE` | 与 `DATA_FILE` 同目录的 `bili-cookie.txt` | 登录 Cookie 的保存位置；页面里粘贴 Cookie 后也会写到这个文件 |
| `--open` / `--no-open` | — | 启动时是否自动打开浏览器；`--no-open` 仅 `启动看板.bat` 支持 |

`启动看板.bat` 会继承当前终端里设置的 `PORT` / `DATA_FILE`。例如：

```powershell
cd 云上观测站
$env:PORT = "8790"
$env:DATA_FILE = "D:\我的观测档案\state.json"
node server.js --open
```

---

## 仓库里有什么

```text
bilibili-dongrikeai/
├─ index.html                 GitHub Pages 入口：跳转到 云上观测站/web/index.html
├─ .nojekyll                  让 GitHub Pages 原样提供静态文件
├─ README.md                  本文件：仓库总览、快速开始、开发与部署
├─ AGENTS.md                  Agent / 维护者上手文档：约束、接口、改动清单
├─ 启动看板.bat               Windows 一键启动（CRLF 换行）
├─ .gitattributes             固定 `.bat` 使用 CRLF
└─ 云上观测站/
   ├─ server.js               本地 HTTP 服务 + 静态文件 + JSON API
   ├─ package.json            脚本入口与 Node 版本要求（零 npm 依赖）
   ├─ README.md               完整用户手册
   ├─ lib/
   │  ├─ store.js             JSON 存储、校验、导入导出、合并规则
   │  └─ bilibili.js          B 站公开接口客户端、WBI 签名、数据整理
   ├─ scripts/
   │  └─ build.js             把模板 + 样式 + 脚本合成为 web/index.html
   ├─ web/
   │  ├─ index.template.html  页面骨架 + 页面档案元数据 + 内联反馈工具包
   │  ├─ styles.css           手写样式、主题、响应式
   │  ├─ app.js               前端状态、交互与 ECharts 图表
   │  ├─ vendor/              本地 ECharts 6.1.0（附说明）
   │  └─ index.html           构建产物（GitHub Pages 实际提供的页面）
   ├─ test/                   node:test 测试：存储、B 站解析、HTTP 接口
   ├─ data/                   运行时创建，默认存 state.json 与 bili-cookie.txt（被 git 忽略）
   └─ .gitignore
```

`云上观测站/web/index.html` 由 `scripts/build.js` 生成，**不要手改**；改 `index.template.html`、`styles.css`、`app.js` 后要重新运行 `node scripts/build.js`，并把构建产物一起提交。

---

## 数据与隐私

- 默认数据文件为 `云上观测站/data/state.json`；`data/` 已忽略，不会随 git 提交。
- 登录 Cookie（可选）存在 `云上观测站/data/bili-cookie.txt`，同样不会进 git，也不会写进导出的 JSON；清除登录时文件会一并删除。
- 数据只保存在本机；没有埋点、账号系统或上传逻辑。
- 联网请求只发往 B 站公开接口（以及本地 ECharts 加载失败时的备用 CDN；通常用不到）。
- 在线演示页不保存真实记录；它展示的内置示例数据只存在于前端脚本里。
- 「反馈」按钮会在你确认提交时打开 GitHub 新建 Issue 页面，并把页面版本、文件指纹等信息放进正文；提交前请检查正文里有没有不想公开的内容。
- 备份或迁移：复制 `云上观测站/data/`，或在页面里导出 JSON。

更细的指标口径与合并规则见 [`云上观测站/README.md`](云上观测站/README.md)，面向维护者的数据结构和限制见 [`AGENTS.md`](AGENTS.md)。

---

## 开发与维护

- 运行时只用 Node.js 标准库；前端是原生 HTML / CSS / JavaScript，没有打包器，也没有 `npm install` 步骤。
- 前端改动流程：改源文件 → `node scripts/build.js` → `node --test` → 手动检查受影响的页面流程。
- `web/index.html` 是构建产物，但必须随源文件一起提交，因为本地服务和 GitHub Pages 都直接提供它。
- 版本号同时记录在 `云上观测站/package.json` 和 `web/index.template.html` 的 `cpk-meta` 中；改页面时同步更新 `changelog`。
- 更完整的命令、API、数据模型、测试清单和完成条件见 [`AGENTS.md`](AGENTS.md)。

### 页面档案与反馈工具包（v1.1.0）

`web/index.template.html` 末尾内联了两段内容，构建后会原样进入 `web/index.html`：

1. `<script id="cpk-meta" type="application/json">`：页面 ID、版本、更新日期、摘要、改版日志、文件指纹和反馈仓库。
2. `<script id="cute-page-kit">`：页面档案与反馈工具包；它负责右下角「页面档案」按钮、顶栏 / 移动端「反馈」入口和 GitHub Issue 表单。

反馈默认提交到本仓库 `dongrikeaiknow/bilibili-dongrikeai` 的 Issues；没有专属仓库或属于分享库时按工具包约定回到 `dongrikeaiknow/issues`。日常修改页面内容时，**不要删掉这两段内联脚本**；新增可定位区域时同步更新 `sections`，并维护版本号和 `changelog`。

### GitHub Pages 部署

- 仓库根目录的 `index.html` 是 Pages 入口，会跳转到 `云上观测站/web/index.html`；`.nojekyll` 确保文件按原样提供。
- 推送到 `main` 后，GitHub Pages 会直接提供这份静态页面（默认地址：<https://dongrikeaiknow.github.io/bilibili-dongrikeai/>）。
- Pages 没有后端，因此线上页面只提供示例浏览、主题切换、页面档案与反馈；同步、补录、导入导出和本地保存只在运行 `server.js` 时可用。
- 如果 Pages 尚未生效，检查仓库 Settings → Pages 是否已设置为从 `main` 分支根目录部署。

---

## 常见问题

**双击 `启动看板.bat` 提示没有找到 Node.js？**

安装 Node.js 18 或更高版本后重试；脚本也会自动尝试常见安装位置。只是在浏览器里打开在线预览不需要 Node。

**页面显示「没有连接到本地服务」或自动变成示例档案？**

说明当前没有可用的本地 `server.js`（或是从 GitHub Pages / 直接双击 HTML 打开的）。运行 `启动看板.bat`，保持窗口开着，再刷新或点页面上的「重新连接」。

**同步只成功了一部分 / 出现 403 / -352？**

B 站对未登录的公开接口有风控：作品列表可能只给一部分，拿不到的指标保持为空（不是 0），不会清掉旧值。可以在页面里点「登录 B 站」，粘贴自己浏览器里的 Cookie 后再同步，就能读取完整作品列表和总量；不登录时稍后重试、或先手动补录 / 导入 CSV。

**页面顶部的提醒是什么意思？怎么消掉？**

顶部常驻提示有三种：同步失败（说明原因，点「立即同步」重试）、已保存的登录 Cookie 失效（点「更新登录」重新粘贴 Cookie）、今天还没有记录（点「立即同步」收下今天的读数）。处理成功后提示会自动消失。登录 Cookie 一般长期有效，但退出登录、换设备登录、改密码或到期后会失效，届时按提示更新一次即可。

**图表一直显示「正在铺开图表」？**

确认 `web/vendor/echarts.min.js` 还在，且页面是从本地服务打开的；也可以点页面上的「重新加载图表」。本地图表加载失败时才会尝试 CDN。

**修改了模板、CSS 或 JS，刷新页面却没变化？**

重新运行 `node scripts/build.js`。要改的是 `web/index.template.html`、`web/styles.css` 或 `web/app.js`，不是 `web/index.html`。

**端口 8787 被占用？**

关掉旧的终端窗口，或用 `PORT` 换一个端口（见上面的「常用配置」）。

---

## 技术栈

- 运行时：Node.js 18+，仅标准库；零 npm 依赖
- 后端：`node:http`、JSON 文件持久化（原子写入，内存写队列）
- 前端：原生 HTML / CSS / JavaScript + ECharts 6.1.0（本地内置）
- 测试：`node:test` + `node:assert/strict`
- 部署：GitHub Pages（静态示例）+ 本机 Node 服务（完整功能）
