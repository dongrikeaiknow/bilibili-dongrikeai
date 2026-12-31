# AGENTS.md — 给新 Agent / 维护者的上手指南

欢迎接手。这是一个**没有构建框架、没有 npm 依赖**的小型本地 Web 应用。先读完本页，再动手；大多数“奇怪现象”都来自下面列出的几个约定。

## 一分钟认知

- **项目**：云上观测站 · UP OBSERVATORY，B 站 UP 主的本地个人数据看板。
- **用户**：中文用户；默认不登录 B 站账号，可选粘贴自己的 Cookie 来读完整作品（Cookie 只存本机 `data/bili-cookie.txt`，不导出不上传）；数据只保存在本机。
- **运行形态**：
  1. **本地完整模式**：`node server.js`（或 `启动看板.bat`）提供静态页面 + `/api/*`，可以同步、补录、导入导出、本地保存，也可选保存登录 Cookie。
  2. **静态示例模式**：GitHub Pages 上的 `云上观测站/web/index.html`（或直接双击该文件）没有后端，只展示内置 demo「麦穗观察室」；数据写入控件不可用。
- **技术栈**：Node.js 18+ 标准库 + 原生 HTML/CSS/JS + 本地内置 ECharts 6.1.0。
- **当前版本**：`1.2.1`。v1.1.0 加入「页面档案」与「反馈」工具包；v1.2.0 加入可选登录 Cookie、完整作品列表与总量修复；v1.2.1 增加同步失败/登录失效/当天未同步的顶部提醒（详见下文）。
- **线上地址**：<https://dongrikeaiknow.github.io/bilibili-dongrikeai/>，由仓库根目录的 `index.html` 跳转到 `云上观测站/web/index.html`。

完整人类可读说明在 [`README.md`](README.md)（仓库总览）和 [`云上观测站/README.md`](云上观测站/README.md)（用户手册）。

## 常用命令

在仓库根目录执行：

```powershell
# 1. 合成页面（改了模板 / CSS / JS 之后必须执行）
cd 云上观测站
node scripts/build.js

# 2. 单元测试（19 项；不访问真实 B 站接口，不改默认 data/state.json 和 data/bili-cookie.txt）
node --test

# 3. 本地完整模式（默认 http://127.0.0.1:8787）
node server.js --open
# 不自动打开浏览器：
node server.js

# 4. Windows 一键启动（从仓库根目录运行；等价于 build + server --open）
.\启动看板.bat
.\启动看板.bat --no-open
```

- 不需要 `npm install`，不要往 `package.json` 添加依赖；确实需要新依赖时先征得用户同意。
- 终端里没有 `node` 时，先找本机已安装的 Node 18+（例如本机的 DSH 自带运行时）；`启动看板.bat` 已会自动尝试 PATH、常见安装路径和本机 DSH 运行时。**不要把某台机器上的绝对路径写进源码或提交到仓库。**
- 测试和临时验证请使用临时数据文件（`DATA_FILE` / `COOKIE_FILE`）或测试内存 store，不要读写默认的 `云上观测站/data/state.json` 和 `bili-cookie.txt`。

## 仓库地图

```text
.
├─ index.html                  GitHub Pages 入口（meta refresh + JS 跳到云上观测站页面）
├─ .nojekyll                   让 Pages 原样提供静态文件
├─ README.md                   仓库总览、在线/本地区别、快速开始、开发与部署
├─ AGENTS.md                   本文件
├─ 启动看板.bat                Windows 一键启动（必须保持 CRLF；根目录 .gitattributes 已约束）
├─ .gitattributes              `*.bat text eol=crlf`
└─ 云上观测站/
   ├─ server.js                HTTP 服务、静态文件、JSON API（可测试的 createApp）
   ├─ package.json             start/open/build/test 脚本；version=1.2.1；node>=18
   ├─ README.md                用户手册 / 功能 / CSV、JSON 示例 / FAQ
   ├─ lib/
   │  ├─ store.js              JSON 持久化、校验、合并、导入导出、错误类
   │  └─ bilibili.js           B 站接口、WBI 签名、登录 Cookie、view 补全与降级策略
   ├─ scripts/build.js         把 template 的占位符替换为 CSS + app.js 输出 index.html
   ├─ web/
   │  ├─ index.template.html   页面 DOM + 内联样式/脚本占位符 + 末尾 cpk-meta / cute-page-kit
   │  ├─ styles.css            手写样式与主题
   │  ├─ app.js                单 IIFE 的前端：状态、API、渲染、ECharts、导入导出
   │  ├─ vendor/echarts.min.js 本地 ECharts 6.1.0（优先加载）
   │  └─ index.html            构建产物（本地服务 & Pages 实际提供的文件）
   ├─ test/                    node:test 测试（store / bilibili / server）
   ├─ data/                    运行时数据（state.json、可选的 bili-cookie.txt）；被 git 忽略
   └─ .gitignore
```

### 源文件 vs 构建产物

- **唯一前端源文件**：`web/index.template.html`、`web/styles.css`、`web/app.js`。
- `web/index.html` 由 `scripts/build.js` 生成，**永远不要手改**；改完源文件必须重新 build，并提交构建产物（本地服务和 Pages 都直接提供它）。
- 根 `index.html` 是 Pages 跳转入口，不是应用页面，不要覆盖。

## 必须遵守的约定

1. **不要提交用户数据**：`云上观测站/data/` 已在 `.gitignore` 中。它可能含用户真实的 B 站档案，不要读取、引用、截图或提交其内容；验证时用临时 `DATA_FILE`。
2. **保持零依赖**：后端只用 Node 标准库，前端无框架、无打包器、无 npm 包。ECharts 作为本地 vendor 文件保留。
3. **缺失值不等于 0**：B 站公开接口拿不到某个指标时保留 `null` / 不写入，绝不能用 0 冒充（作品里的 `view / like / reply / coin / favorite / danmaku` 也一样）；同日合并时，**空值不覆盖旧值**，新值才更新。
4. **本地优先与隐私**：服务默认只监听 `127.0.0.1`；不要加埋点、上传、账号系统。除非明确要求，不要开放到局域网/公网（`HOST=0.0.0.0` 只应作为用户显式配置）。
5. **不提交、不打印登录 Cookie**：登录 Cookie 只存在本机 `data/bili-cookie.txt`（已被 `.gitignore` 忽略，可用 `COOKIE_FILE` 覆盖），不要写进文档、日志、导出 JSON、Issue 或提交；测试用临时 `COOKIE_FILE` 或假客户端。
6. **静态模式必须可用**：页面从 Pages 打开时没有 API，`loadState()` 要落回内置 demo 并禁用写入；不要把静态 demo 弄坏，也不要把“在线演示”写成“在线也能同步”。
7. **构建产物必须同步**：只改源文件而忘记 build，本地页面看起来不会变。提交前检查 `web/index.html` 已更新。
8. **不要删页面档案 / 反馈工具包**：`web/index.template.html` 末尾的 `#cpk-meta` 和内联 `#cute-page-kit` 是 v1.1.0 的功能，构建后原样留在 `web/index.html`。
9. **未经用户明确要求，不要 commit / push / 改远端**；用户要求推送时，先验证，再 `git push origin main`。本仓库远端是 `https://github.com/dongrikeaiknow/bilibili-dongrikeai.git`。
10. **面向用户的中文文案保持一致**：界面文案、错误提示、README / 使用说明都写中文；不要随意改成英文。
11. **Windows 脚本换行**：编辑 `.bat` 后保持 UTF-8（可被 `chcp 65001` 读取）与 CRLF；`.gitattributes` 已指定。

## 数据模型与核心规则（lib/store.js）

默认数据文件 `data/state.json`（`DATA_FILE` 可覆盖）：

```json
{
  "version": 1,
  "activeUid": "123456",
  "accounts": {
    "123456": {
      "uid": "123456",
      "profile": {},
      "records": [
        {
          "date": "2026-12-23",
          "ts": 1766500000000,
          "source": "sync",
          "fans": 12000,
          "following": 25,
          "total_play": 360000,
          "total_like": 18000,
          "total_comment": 900,
          "total_coin": 1200,
          "note": "",
          "videos": [],
          "videoCoverage": "full",
          "videoCount": 10
        }
      ],
      "createdAt": 1766500000000,
      "updatedAt": 1766500000000
    }
  }
}
```

关键点：

- UID 是数字字符串（`normalizeUid`，1–20 位）；日期是严格的 `YYYY-MM-DD`（`normalizeDate`），范围为 2000–2100 年；核心统计指标键为 `fans / following / total_play / total_like / total_comment / total_coin`。
- `source` 仅允许 `sync / manual / csv / import`；`videoCoverage` 允许 `full / partial / none`。
- 每日一条记录；`saveRecord` / 导入同一天记录使用 `mergeRecord`：有值的新字段覆盖旧值，空白、`null`、未提供的字段保留旧值。
- 一次导入最多 5000 天；入站 JSON 请求体有大小上限（`BODY_LIMIT`）。
- 写文件使用内存队列与临时文件重命名，避免并发写坏；数据文件损坏（解析失败）时会先另存为 `.broken-*`，不要静默覆盖。
- `ValidationError`（输入不合法）与 `BiliError`（B 站接口失败/风控）会转成用户可读错误；`createApp` 返回 `{ server, store, bili }` 便于测试注入。
- 登录 Cookie（可选）保存在 `data/bili-cookie.txt`（与数据文件同目录，`COOKIE_FILE` 可覆盖），不属于 state，不进入导出。`BiliClient.setCookie()` / `whoami()` 负责使用与核对；`/api/auth*`（见下表）负责保存、读取与清除。
- 登录后 `arc/search` 会返回完整列表，但列表项（vlist）只带顶层 `play / comment / video_review`，没有 `like / coin / favorite`；`listVideos()` 发现缺明细时逐条调用 `view` 补全。任何一条缺字段，对应总量就留 `null`，`total_like` 缺时回退资料卡 `like_num`。

## HTTP API（server.js）

本地完整模式下可用；所有写操作（非 GET/HEAD 的 `/api/*`）有同源校验（`assertSameOrigin`），跨站请求会被拒绝。成功响应一般是 `{ ok: true, ... }`，失败是 `{ ok: false, error }`，可能带 `code`。静态文件来自 `云上观测站/web/`，有路径边界与安全响应头。

| 方法与路径 | 请求 | 返回 / 说明 |
| --- | --- | --- |
| `GET /api/health` | — | `{ ok: true, app: '云上观测站', time }` |
| `GET /api/state` | — | `{ ok: true, state, today }`（`state` 含所有账号与记录） |
| `GET /api/export?uid=...` | UID | 下载 JSON：`{ app, version: 1, exportedAt, uid, profile, records }`；不存在返回 404 |
| `POST /api/activate` | `{ uid }` | 设为当前账号；返回最新 state |
| `POST /api/sync` | `{ uid }` | 调 `BiliClient.sync(uid)`，保存当日 sync 记录；返回 `record, created, warnings, syncedAt, videoCoverage, videoCount, state`；同一 UID 有并发合并锁 |
| `POST /api/records` | `{ uid, date, ...metrics, note? }` | 手动补录；至少一个指标；同日合并旧值；返回 `record, created, state` |
| `DELETE /api/records?uid=...&date=...` | — | 删除该 UID 指定日期记录；返回 `{ deleted, state }` |
| `GET /api/auth` | — | 核对登录状态：`{ ok, saved, status: { isLogin, uname, mid } \| null, warning? }` |
| `POST /api/auth/cookie` | `{ cookie }` | 要求含 `SESSDATA`；调用 B 站 `nav` 核对登录态，成功写入 `bili-cookie.txt` 并返回 `{ ok, saved: true, status }`；格式不对或未被认出返回 400 |
| `DELETE /api/auth/cookie` | — | 清除内存与文件里的 Cookie，返回 `{ ok, saved: false, status: null }` |
| `POST /api/import` | `{ uid, records: [...] }` | 批量导入；返回 `{ summary: { added, updated, skipped }, state }`；空导入会报验证错误 |

服务默认端口 8787。`PORT`、`HOST`、`DATA_FILE`、`COOKIE_FILE` 是环境变量；`--open` 或 `AUTO_OPEN=1` 会触发打开浏览器。`启动看板.bat` 支持 `--no-open` 关闭这一行为。若设置了 `DATA_FILE`，Cookie 文件默认落在同一目录的 `bili-cookie.txt`。

## 前端改动指南（web/）

- `web/index.template.html`：完整页面骨架、弹窗、内联 SVG 图标、内联 `<style>/*__STYLES__*/</style>` 与 `<script>/*__APP_JS__*/</script>`。保留两个占位符给 `scripts/build.js`。
- `web/styles.css`：奶油云朵风格、CSS 变量、日/夜主题、响应式（≤768px 汉堡菜单）。改样式请在 `:root` / `[data-theme="night"]` 变量体系里做，不要改成深色默认。
- `web/app.js`：单个 IIFE，约 3600 行；`state` 管理当前视图 / 离线 / demo / 筛选条件；`loadState()` 断网自动回退 demo；`render()` 由状态驱动；`renderCharts()` 延迟加载 ECharts；`init()` 绑定事件并首次加载。
- 新增/调整交互后，至少手动验证：示例模式、真实（可先用临时测试数据）模式的增删改查、导入导出、主题切换、窄屏菜单和至少一次 `node --test`。
- 顶部提醒在 `renderAlert()`：按优先级显示同步失败（`state.syncError`）、已保存 Cookie 失效（`state.auth.saved && !auth.status?.isLogin`）、当天还没记录（`最新记录日期 !== shanghaiToday()`）；`renderWarnings()` 读取 `record.videoCoverage`（不是 `coverage`）来保留部分数据提示，并给出「立即同步 / 更新登录」按钮。
- 表单位禁用逻辑在 `updateControls()`；demo/离线时 `addRecordBtn`、`importCsvBtn`、`importJsonBtn`、`exportJsonBtn` 应被禁用，但同时保留可浏览图表。
- ECharts 加载顺序：先本地 `/vendor/echarts.min.js`，失败再 CDN；不要硬编码依赖外网才能显示图表。

### 页面档案与反馈（v1.1.0 引入）

`web/index.template.html` 末尾有：

- `<script id="cpk-meta" type="application/json">`：`pageId`、`title`、`version`、`updated`、`summary`、`sections`、`changelog`、`file`（repo/path/fingerprints）、`feedback`（repo / fallbackRepo / shareRepos）。当前 version 1.2.1、repo `dongrikeaiknow/bilibili-dongrikeai`、fallback `dongrikeaiknow/issues`。
- `<script id="cute-page-kit">`：纯前端、零依赖的页面档案 + 反馈组件。生成顶栏 / 移动端「反馈」入口与右下角「页面档案」；提交时打开 GitHub 新建 Issue（带页面 ID、路径、版本、指纹）。

维护规则：

- 不要删除或重排到 `</body>` 之外导致失效；构建后确认 `web/index.html` 同时包含 `#cpk-meta` 与 `#cute-page-kit`。
- 页面有可感知的改版时，同步更新 `cpk-meta` 的 `version`、`updated`、`summary`、`changelog`，并在 `package.json` 提升 `version`（两处保持一致）。新增可定位区域时可更新 `sections`。
- `file.sha256` / `page.sha256` 是当前记录的文件指纹；如你重算了指纹再改，不要伪造或把过期值用于安全判断。v1.1.0 留下的旧指纹与构建产物对不上，v1.2.0 起两处暂记为 `null`（页面显示「未登记」）。工具包版本号在注释里（当前 1.3.0），升级工具包时以工具包头部注释为准。
- 反馈默认发到本仓库 Issues；除非需求明确，不要改 `feedback.repo` / `fallbackRepo`。

## 测试、构建与提交检查

当前测试清单（`node --test`，此前 19/19 通过）：

- `test/store.test.js`（7）：UID/日期校验、record 清洗、保存/合并/删除/持久化、同日合并视频保留旧统计、批量导入与并发、损坏备份、导出。
- `test/bilibili.test.js`（9）：WBI 置换与签名、视频清洗与缺失留空、完整列表总量、缺明细时 view 补全、明细缺失时总量留空与总获赞回退、登录 Cookie 与 whoami、风控降级不伪造、资料失败处理。
- `test/server.test.js`（3）：HTTP 同步→补录→导入→删除→导出全流程；登录 Cookie 的保存/核对/重启加载/清除；同源校验与静态路径边界。

测试用 `node:test` + `node:assert/strict`；不联网访问真实 B 站、不碰默认数据文件。若改后端行为，补充对应断言；如仅改文档，也要重跑 build 与测试确认无意外产物差异。

提交前清单：

- [ ] 改了模板/CSS/JS 吗？→ 已 `node scripts/build.js`，`web/index.html` 已更新。
- [ ] 改了 `cpk-meta` / 版本吗？→ `package.json` 与模板内版本、changelog 一致。
- [ ] `node --test` 全绿。
- [ ] `git status --short` 中没有 `data/`、临时文件、测试产物或个人绝对路径。
- [ ] `git diff --check` 无空白错误；`.bat` 保持 CRLF。
- [ ] 文档（根 README、云上观测站 README、AGENTS.md）与实际行为一致。
- [ ] 用户明确要求时才 commit / push；推送后核对远端 HEAD。

## 常见坑

- **页面改了不生效**：改了 `index.template.html` 但没有 build；直接改 `web/index.html` 会在下次 build 被覆盖。
- **找不到启动入口**：Windows 一键启动脚本在仓库根目录 `启动看板.bat`（`云上观测站/` 里没有），脚本内部会 `cd` 到 `云上观测站` 再执行 build 与 `server.js`；直接双击 `云上观测站/web/index.html` 只会进入静态示例模式。
- **静态页面同步按钮不能用**：这是预期；在线/直接 double-click 是 demo 模式。本地运行 `启动看板.bat` 再试。
- **“同步成功但数字为 0”**：不应出现；`arc/search` 的 vlist 只带 `play / comment / video_review`，点赞、投币等必须逐条调 `view` 补全；任何缺字段的状态都留 `null` 并给出提示，避免伪造 0 或把部分相加造假。`store.normalizeVideo` 也不再会把缺失统计改成 0。
- **在测试里覆盖真实数据**：默认 `DATA_FILE` 是 `云上观测站/data/state.json`；测试请用临时目录 / `DATA_FILE` 覆盖。
- **Windows `.bat` 乱码或解析错位**：确保 UTF-8 无 BOM + CRLF，并保留首行 `chcp 65001`；编辑后实际运行一次或用临时 `PORT`/`--no-open` 验证。
- **页面档案“反馈”路由错了**：检查 `cpk-meta.feedback` 和 `cute-page-kit` 的 `resolveFeedbackTarget` 约定；本仓库应投到本仓库 Issues，分享属性页面才投到 fallback。

## 相关文档

- 仓库总览 / 在线与本地区别 / 部署：[`README.md`](README.md)
- 用户手册 / CSV、JSON 示例 / 常见问题：[`云上观测站/README.md`](云上观测站/README.md)
- ECharts 本地文件说明：[`云上观测站/web/vendor/README.md`](云上观测站/web/vendor/README.md)
- 页面档案元数据与工具包：`云上观测站/web/index.template.html` 末尾的 `#cpk-meta`、`#cute-page-kit`（内联注释）
