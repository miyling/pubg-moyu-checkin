<div align="center">

<img src="docs/logo.svg" width="76" height="76" alt="pubg-moyu-checkin logo" />

# pubg-moyu-checkin · 摸鱼考勤

**面向 PUBG Steam 战队的成员活跃考勤、动态追踪与全赛季战绩看板**

支持 **Docker（Node.js 24 + SQLite）自托管** 与 **Cloudflare Workers + D1 免费托管** 双模式部署

[![CI](https://github.com/miyling/pubg-moyu-checkin/actions/workflows/ci.yml/badge.svg)](https://github.com/miyling/pubg-moyu-checkin/actions/workflows/ci.yml)
[![Docker](https://github.com/miyling/pubg-moyu-checkin/actions/workflows/docker.yml/badge.svg)](https://github.com/miyling/pubg-moyu-checkin/actions/workflows/docker.yml)
[![Cloudflare Workers](https://github.com/miyling/pubg-moyu-checkin/actions/workflows/cloudflare.yml/badge.svg)](https://github.com/miyling/pubg-moyu-checkin/actions/workflows/cloudflare.yml)
[![License: MIT](https://img.shields.io/badge/License-MIT-f5b014.svg)](LICENSE)

</div>

---

## 为什么做这个项目？

PUBG 官方开发者 API 有三个硬限制，让战队管理员很难直接查考勤：
1. **没有战队成员名单接口**：`/clans/{clanId}` 只返回战队名、等级与总人数，不返回成员列表。
2. **仅保留近 14 天对局**：成员超过 14 天不上线后，官方接口直接返回空记录，无法判断到底失踪了 15 天还是 60 天。
3. **默认 10 次/分钟限流**：无法一次性全量轮询大战队。

**摸鱼考勤（`pubg-moyu-checkin`）** 通过本地持久化 SQLite / D1 数据库 + 分片定时增量同步，把这些限制彻底补齐，让战队管理员和队员拥有一块干净、实时、移动端友好的考勤面板。

---

## 核心特性

- **全队活跃健康度与 Bento 概览**：环形活跃率仪表盘、近 14 天全队对局 / 同排开黑 / 活跃人数趋势图、14 天贡献前三与最新吃鸡战报。
- **突破 14 天限制的长期考勤**：持久记录每位成员的 `last_match_at` 与历史对局，默认按 **活跃 ≤3 天 / 预警 ≤10 天 / 严重失活 >30 天** 分级（后台可调），支持一键导出纯文本 / Markdown / CSV 清人名单。
- **全赛季与生涯战绩查询**：成员详情抽屉内置 **当前赛季、全部历史赛季（S1–最新）与生涯总计** 查询，覆盖常规六模式与竞技排位（段位、RP、KD/KDA、场均伤害、吃鸡率、前十率、爆头率）；历史赛季拉取一次后永久归档缓存，零额外配额消耗。
- **自动合成战队动态流**：增量同步自动识别车队/个人大逃杀吃鸡（自动排除 TDM 与 44.2 5v5 爆破模式误报）、成员进退队、战队人数变化与升级、改名追踪、封禁预警与真实老将回归。
- **智能发现车队队友**：解析战队对局时自动发现未录入的同排队友，支持批量核验是否同属本战队，点击「+ 加入」即刻定向拉取该成员最新战绩。
- **公开只读 + 管理员私密免清保护**：普通访客免登录即可看考勤和战绩；管理员登录后可在**列表行内**或详情抽屉维护群昵称、队内角色与**内部免清保护**（前台和未登录接口完全不泄露任何保护标记，仅管理导出清人名单时默认静默跳过）。
- **双模式部署架构**：同一份 Hono + TypeScript 代码既可打包为轻量 Docker 镜像（基于 Node 24 内置 `node:sqlite`，无 `node_modules` 与 C++ 编译依赖），也可直接零成本部署到 Cloudflare Workers + D1 + Cron Triggers。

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

> **使用 GitHub Actions 自动部署到 Cloudflare**：无需在代码仓库里硬编码 `database_id`，只需在 GitHub 仓库的 **Settings → Secrets and variables → Actions** 中配置以下三个 Secret，推送 `main` 分支或手动触发 `Cloudflare Workers` 工作流即可自动执行 D1 迁移并发布：
> - `CLOUDFLARE_API_TOKEN`（需包含 Workers Scripts Edit 与 D1 Edit 权限）
> - `CLOUDFLARE_ACCOUNT_ID`
> - `CLOUDFLARE_D1_DATABASE_ID`

---

## 环境变量说明

| 变量名 | 必填 | 默认值 | 说明 |
| --- | :---: | --- | --- |
| `PUBG_API_KEY` | 是 | — | 在 [PUBG Developer Portal](https://developer.pubg.com/) 申请的 API Key |
| `ADMIN_PASSWORD` | 是 | — | 管理员登录密码（控制战队绑定、导入、同步与私密保护） |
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
| `pnpm build` | 构建 Cloudflare Workers + Static Assets 产物 |
| `pnpm build:node` | 构建独立 Node.js 服务端（`dist/server/index.mjs`）与前端产物 |
| `pnpm start:node` | 裸机直接启动 Node.js + SQLite 生产服务 |

---

## 技术栈

- **Frontend**：React 19 · TypeScript · Vite 7 · HeroUI v3 · Tailwind CSS v4 · Recharts 3 · Lucide
- **Backend**：Hono · Cloudflare Workers / Node.js 24 (`node:sqlite` + `node:http`) · SQLite / Cloudflare D1
- **Data Source**：[PUBG Official Developer API](https://documentation.pubg.com/)

---

## License

[MIT](LICENSE) © 2026 [miyling](https://github.com/miyling)
