<div align="center">

<img src="docs/logo.svg" width="76" height="76" alt="pubg-moyu-checkin logo" />

# pubg-moyu-checkin · 摸鱼考勤

**面向 PUBG 多战队的成员活跃考勤、动态追踪、对局明细、全赛季战绩与战术地图看板**

支持 **Docker（Node.js 24 + SQLite）自托管** 与 **Cloudflare Workers + D1 免费托管** 双模式部署

[![Release](https://img.shields.io/github/v/release/miyling/pubg-moyu-checkin?logo=github&color=f5b014)](https://github.com/miyling/pubg-moyu-checkin/releases/latest)
[![CI](https://github.com/miyling/pubg-moyu-checkin/actions/workflows/ci.yml/badge.svg)](https://github.com/miyling/pubg-moyu-checkin/actions/workflows/ci.yml)
[![Docker](https://github.com/miyling/pubg-moyu-checkin/actions/workflows/docker.yml/badge.svg)](https://github.com/miyling/pubg-moyu-checkin/actions/workflows/docker.yml)
[![Cloudflare Workers](https://github.com/miyling/pubg-moyu-checkin/actions/workflows/cloudflare.yml/badge.svg)](https://github.com/miyling/pubg-moyu-checkin/actions/workflows/cloudflare.yml)
[![License: MIT](https://img.shields.io/badge/License-MIT-f5b014.svg)](LICENSE)

</div>

---

## 界面预览

<p align="center">
  <img src="docs/screenshots/dashboard-dark.jpg" alt="摸鱼考勤深色主看板" width="100%" />
</p>

<table>
  <tr>
    <td width="50%">
      <img src="docs/screenshots/dashboard-light.jpg" alt="浅色主题与多战队快捷切换器" width="100%" />
      <p align="center"><sub><b>浅色主题（跟随系统）与多战队快捷切换</b></sub></p>
    </td>
    <td width="50%">
      <img src="docs/screenshots/member-drawer.jpg" alt="成员活跃档案与全赛季战绩" width="100%" />
      <p align="center"><sub><b>成员活跃档案 · 贡献构成、赛季战绩与 30 天热力日历</b></sub></p>
    </td>
  </tr>
  <tr>
    <td width="50%">
      <img src="docs/screenshots/match-roster.jpg" alt="单局同队全员战绩明细" width="100%" />
      <p align="center"><sub><b>近期对局展开 · 单局同队全员详细战绩与 MVP</b></sub></p>
    </td>
    <td width="50%">
      <img src="docs/screenshots/analytics-trends.jpg" alt="长周期活跃趋势与黄金开黑搭档榜" width="100%" />
      <p align="center"><sub><b>开黑与趋势 · 14/30/90 天及全部历史趋势与黄金搭档榜</b></sub></p>
    </td>
  </tr>
  <tr>
    <td width="50%">
      <img src="docs/screenshots/analytics-heatmap-fun.jpg" alt="7×24 战队作息热力图、地图偏好与可配置摸鱼趣味榜" width="100%" />
      <p align="center"><sub><b>作息热力图与摸鱼趣味榜 · 时段占比、地图胜率与 8 项趣味称号</b></sub></p>
    </td>
    <td width="50%">
      <img src="docs/screenshots/tactical-map.jpg" alt="交互式战术地图、密室/固定与随机刷车/刷船点及两点迫击炮测距" width="100%" />
      <p align="center"><sub><b>战术地图工具 · 密室 / 固定与随机刷车 / 刷船点与迫击炮测距</b></sub></p>
    </td>
  </tr>
  <tr>
    <td width="50%">
      <img src="docs/screenshots/admin-sync.jpg" alt="战队阈值、摸鱼趣味榜开关、私密保护与战术地图点位定时热更新" width="100%" />
      <p align="center"><sub><b>战队配置与热更新 · 阈值与趣味榜开关、私密保护与点位定时同步</b></sub></p>
    </td>
    <td width="50%">
      <img src="docs/screenshots/admin-audit.jpg" alt="管理员操作审计日志与字段变更对比" width="100%" />
      <p align="center"><sub><b>管理员操作日志 · 字段变更前后 Diff 与 CSV/JSON 导出</b></sub></p>
    </td>
  </tr>
</table>

---

## 为什么做这个项目？

PUBG 官方开发者 API 有三个硬限制，让战队管理员很难直接查考勤：
1. **没有战队成员名单接口**：`/clans/{clanId}` 只返回战队名、等级与总人数，不返回成员列表。
2. **仅保留近 14 天对局**：成员超过 14 天不上线后，官方接口直接返回空记录，无法判断到底失踪了 15 天还是 60 天。
3. **默认 10 次/分钟限流**：无法一次性全量轮询大战队。

**摸鱼考勤（`pubg-moyu-checkin`）** 通过本地持久化 SQLite / D1 数据库 + 分片定时增量同步，把这些限制彻底补齐，让战队管理员和队员拥有一块干净、实时、移动端友好的考勤面板。

---

## 核心特性

- **多战队同时管理与直达链接**：单套部署可同时管理多个不同战队与平台分片（`steam` / `kakao` / `psn` / `xbox`）；顶部整块战队身份卡支持一键切换，每个战队拥有独立的 `/?clan=<slug>` 分享链接、成员名单、考勤阈值、贡献分权重、动态流、开黑统计、同步时间与同步日志（跨战队组排与同步记录严格隔离，底层共享对局缓存节省 API 配额），后台定时同步自动跨战队轮询。
- **深浅双主题与统一视觉规范**：内置深色 / 浅色双主题（默认跟随系统偏好，首屏无闪烁初始化，支持顶栏一键切换），全局统一 4px 间距体系、CJK 字体对齐与桌面/移动端响应式排版。
- **全队活跃健康度与 Bento 概览**：环形活跃率仪表盘、近 14 天全队对局 / 同排开黑 / 活跃人数趋势图、14 天贡献前三与最新吃鸡战报。
- **突破 14 天限制的长期考勤**：持久记录每位成员的 `last_match_at` 与历史对局，各战队默认按 **活跃 ≤3 天 / 预警 ≤10 天 / 严重失活 >30 天** 分级（后台独立可调）。
- **全赛季战绩与单局全队明细**：成员详情抽屉内置 **当前赛季、全部历史赛季（S1–最新）与生涯总计** 查询（覆盖常规六模式与竞技排位，历史赛季拉取一次后永久归档）；**近期对局卡片支持点击展开查看同队全员详细战绩**（击杀 / 助攻 / 伤害 / 击倒 / 爆头 / 救援 / 存活时长 / 最远击杀 / 阵亡方式），拉取后本地持久化缓存。
- **长周期开黑趋势、7×24 作息热力图与可配置摸鱼趣味榜**：「开黑与趋势」支持切换 **近 14 天 / 近 30 天 / 近 90 天 / 全部历史**（长周期自动按周汇总），内置 **7×24 战队作息热力图**（含白天/黄金晚间/深夜时段占比与高峰发车提醒）、**大逃杀地图偏好与吃鸡胜率**（一键直达对应战术地图）以及 **按战队后台开关控制的 8 项摸鱼趣味榜**（战地华佗、百步穿杨、战队社牛、深夜战神、最佳僚机、吃鸡锦鲤、马拉松老铁、全勤摸鱼王），全部复用本地已落库数据，零额外 API 消耗。
- **交互式战术地图与两点迫击炮测距（支持双链路定时同步）**：免登录即可查阅 **9 张 2048px 官方高清 WebP 懒加载底图**（艾伦格、米拉玛、泰戈、维寒迪、帝斯顿、荣都、萨诺、帕拉莫、卡拉金）与 **3,250+ 分层点位**，精准区分 **密室/安全门、维寒迪熊洞/实验室、地下掩体、100% 固定刷车点、随机刷车点（点击可看刷新概率与中文车型）、刷船点（含气垫船）与滑翔机**；支持滚轮/双指缩放拖拽、1km/100m 网格坐标以及 **两点测距标尺（快捷键 `M`，自动绘制 121–700m 迫击炮射程圈并估算徒步/开车耗时）**。点位数据同时支持 **运行时后台定时热更新**（可配同步周期与自定义 HTTPS JSON 源，失败自动回退内置包）与 **GitHub Actions 每周定时检查并提 PR**（含底图 SHA 增量更新）。
- **自动合成战队动态流**：增量同步自动识别本战队车队 / 个人大逃杀吃鸡（自动排除 TDM 与 44.2 5v5 爆破模式误报）、成员进退队、战队人数变化与升级、改名追踪、封禁预警与真实老将回归。
- **智能发现车队队友**：解析战队对局时按战队隔离自动发现未录入的同排队友，支持批量核验是否同属本战队，点击「+ 加入」即刻定向拉取该成员最新战绩。
- **公开只读 + 管理员专属清人导出与私密保护**：普通访客免登录即可查看考勤、对局、战绩与战术地图；管理员登录后可在**列表行内**或详情抽屉维护群昵称、队内角色、**内部免清保护与截止日期**（前台和未登录接口完全不泄露任何保护标记），并支持按 `7 / 10 / 14 / 30` 天预设一键导出纯文本 / Markdown / CSV 清人名单（默认静默跳过保护成员）。
- **管理员操作日志（只读审计）**：仅管理员可见，自动记录管理员登录成功/失败、退出以及多战队增删改/绑定、阈值权重与趣味榜开关调整、成员导入/编辑/免清保护/移出、发现队友核验/采纳/忽略、手动同步与战术地图点位同步/配置等全部后台操作；完整保存字段变更前后对比、操作上下文与来源 IP（删除战队后仍保留审计留痕），支持在管理后台按全站/当前战队切换、分类状态筛选、关键词搜索、展开详情与一键导出 CSV（带 UTF-8 BOM）/ JSON。
- **双模式部署架构**：同一份 Hono + TypeScript 代码既可打包为轻量 Docker 镜像（基于 Node 24 内置 `node:sqlite`，无 `node_modules` 与 C++ 编译依赖），也可直接零成本部署到 Cloudflare Workers + D1 + Cron Triggers。

---

## 多战队使用说明

1. **新增战队**：管理员登录后，点击顶部或「战队配置与同步 → 多战队管理」中的 **「+ 新增战队」**，支持三种方式创建：
   - **成员 ID 识别（推荐）**：输入任意在队成员的游戏 ID，自动读取战队名称、标签、等级与人数，可选同时将该成员加入监控名单。
   - **Clan ID 绑定**：直接填写官方 `clan.xxxx` 校验绑定。
   - **手动新建**：先创建空战队并导入成员，稍后再补绑 Clan ID。
2. **切换与群内分享**：创建 2 个及以上战队后，顶部战队身份卡自动升级为整块快捷切换器；点击复制链接图标即可得到 `https://你的域名/?clan=<slug>` 直达链接，发到对应战队群即可直达该战队看板。
3. **默认首页与独立配置**：可在「多战队管理」卡片中任选某个战队设为默认首页，或修改其显示名称、URL 标识（`slug`）与平台分片；活跃阈值、贡献分权重、成员批量导入、手动/强制同步、同步日志及清人导出均仅作用于当前选中的战队（也可点击「同步全部战队」统一推进队列）。
4. **老版本无损升级**：旧版单战队数据在执行数据库迁移（Docker 启动自动执行；Cloudflare D1 执行 `pnpm db:migrate:remote` 或由 GitHub Actions 自动应用）后会自动无损转为默认 1 号战队，原有历史同步记录也会准确归属至 1 号战队，不串入后续新增战队。

---

## 快速部署

### 方式一：Docker 自托管（推荐 · VPS / 轻量云 / NAS）

预构建多架构镜像（`linux/amd64`、`linux/arm64`）由 GitHub Actions 自动发布至 GHCR：

```bash
git clone https://github.com/miyling/pubg-moyu-checkin.git
cd pubg-moyu-checkin
cp .env.docker.example .env
# 编辑 .env，填入 PUBG_API_KEY、ADMIN_PASSWORD、SESSION_SECRET
docker compose pull && docker compose up -d
```

服务默认监听 `http://localhost:3000`，SQLite 数据库保存在 `./data/pubg-moyu-checkin.sqlite`。如需自定义域名与 HTTPS，用 Nginx / Caddy 反代至 `127.0.0.1:3000` 并透传 `X-Forwarded-Proto: https` 即可。

<details>
<summary>使用 <code>docker run</code> 直接启动（不克隆仓库）</summary>

```bash
docker run -d \
  --name pubg-moyu-checkin \
  --restart unless-stopped \
  -p 3000:3000 \
  -v "$(pwd)/data:/data" \
  -e PUBG_API_KEY="你的_PUBG_API_KEY" \
  -e ADMIN_PASSWORD="你的管理员密码" \
  -e SESSION_SECRET="随机32位以上密钥" \
  ghcr.io/miyling/pubg-moyu-checkin:latest
```

</details>

<details>
<summary>从本地 Wrangler 开发库无缝迁移数据到 Docker</summary>

如果已在本地通过 `pnpm dev` 导入并同步了成员数据，可直接将 `.wrangler/state/v3/d1/miniflare-D1DatabaseObject/*.sqlite` 复制为 `./data/pubg-moyu-checkin.sqlite` 后启动容器，程序会自动识别已有迁移记录并无缝接管。

</details>

---

### 方式二：Cloudflare Workers + D1（免费套餐零成本运行）

1. 登录 Wrangler 并创建 D1 数据库：

```bash
npx wrangler login
npx wrangler d1 create pubg-moyu-checkin-db
```

将输出的 `database_id` 填入 `wrangler.jsonc` 中的 `d1_databases[0].database_id`。

2. 执行远程建表迁移并配置 Secrets：

```bash
pnpm db:migrate:remote
npx wrangler secret put PUBG_API_KEY
npx wrangler secret put ADMIN_PASSWORD
npx wrangler secret put SESSION_SECRET
```

3. 一键构建并发布（前端静态资源 + Worker API + 每 5 分钟 Cron 定时同步）：

```bash
pnpm deploy
```

> **使用 GitHub Actions 自动部署到 Cloudflare**：无需在代码仓库里硬编码 `database_id` 或域名，只需在 GitHub 仓库的 **Settings → Secrets and variables → Actions** 中配置以下 Secret，推送 `main` 分支或手动触发 `Cloudflare Workers` 工作流即可自动执行 D1 迁移并发布：
> - `CLOUDFLARE_API_TOKEN`（需包含 Workers Scripts Edit 与 D1 Edit 权限）
> - `CLOUDFLARE_ACCOUNT_ID`
> - `CLOUDFLARE_D1_DATABASE_ID`
> - `CLOUDFLARE_CUSTOM_DOMAIN`（可选，自动绑定 Workers 自定义域名）

---

## 环境变量说明

| 变量名 | 必填 | 默认值 | 说明 |
| --- | :---: | --- | --- |
| `PUBG_API_KEY` | 是 | — | 在 [PUBG Developer Portal](https://developer.pubg.com/) 申请的 API Key |
| `ADMIN_PASSWORD` | 是 | — | 管理员登录密码（控制多战队管理、导入、同步、清人导出、私密保护与操作日志） |
| `SESSION_SECRET` | 推荐 | 回退至密码 | HMAC-SHA256 会话签名密钥，建议 32 位以上随机字符串 |
| `DEFAULT_SHARD` | 否 | `steam` | 默认游戏平台分片（`steam` / `kakao` / `psn` / `xbox`） |
| `APP_PORT` / `PORT` | 否 | `3000` | Docker 宿主机映射端口 / Node 服务监听端口 |
| `DATA_DIR` | 否 | `./data` | 自托管模式 SQLite 数据库存放目录 |
| `SYNC_INTERVAL_SECONDS` | 否 | `300` | 自托管模式后台增量同步间隔（秒），设为 `0` 关闭 |
| `HTTPS_PROXY` | 否 | — | 可选出口代理（容器已启用 Node `--use-env-proxy`） |

---

## 本地开发与构建

需要 **Node.js ≥ 22.5**（推荐 Node 24）与 **pnpm**。

```bash
pnpm install
cp .dev.vars.example .dev.vars   # 填入本地 PUBG_API_KEY / ADMIN_PASSWORD / SESSION_SECRET
pnpm db:migrate:local            # 初始化本地 D1 SQLite
pnpm dev                         # 启动全栈开发服务（http://localhost:5173）
```

常用脚本：

| 命令 | 用途 |
| --- | --- |
| `pnpm dev` | 启动 Vite + React HMR + 本地 Cloudflare Worker & D1 |
| `pnpm test` | 运行 Vitest 单元测试 |
| `pnpm typecheck` | 全量类型检查（前端、Worker、Node 服务端） |
| `pnpm maps:sync` | 拉取最新 MIT 开源社区战术地图点位并更新内置数据 |
| `pnpm maps:sync:all` | 同步地图点位并按上游 SHA 增量压制官方 2048px WebP 底图（需本机 `cwebp`） |
| `pnpm build` | 构建 Cloudflare Workers + Static Assets 产物 |
| `pnpm build:node` | 构建独立 Node.js 服务端（`dist/server/index.mjs`）与前端产物 |
| `pnpm start:node` | 裸机直接启动 Node.js + SQLite 生产服务 |

---

## 技术栈

- **Frontend**：React 19 · TypeScript · Vite 7 · HeroUI v3 · Tailwind CSS v4 · Recharts 3 · Lucide
- **Backend**：Hono · Cloudflare Workers / Node.js 24 (`node:sqlite` + `node:http`) · SQLite / Cloudflare D1
- **Data Source**：[PUBG Official Developer API](https://documentation.pubg.com/)
- **Tactical Map Assets & Markers**：官方底图源自 [pubg/api-assets](https://github.com/pubg/api-assets)；密室、固定/随机刷车、刷船、滑翔机与实验室点位参考 MIT 开源社区项目 [adzpm/pubg-map](https://github.com/adzpm/pubg-map)、[molnard-labs/LootLizard](https://github.com/molnard-labs/LootLizard) 与 [SUONSUN9527/pubg-buddy](https://github.com/SUONSUN9527/pubg-buddy)（详见 [public/maps/NOTICE.txt](public/maps/NOTICE.txt)）。

---

## License

[MIT](LICENSE) © 2026 [miyling](https://github.com/miyling)
