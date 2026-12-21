# 发版流程备忘

本项目通过 GitHub Actions（`.github/workflows/release.yml`）以 `github-actions[bot]` 名义自动发布 GitHub Release，并在发版前串行/并行完成全量校验、多架构 Docker 镜像推送与 Cloudflare Workers 部署。

---

## 1. 触发规则与流水线

| 触发事件 | 执行的工作流 | 产出 |
| --- | --- | --- |
| 推送 `main` 分支 | `ci.yml`、`docker.yml`、`cloudflare.yml` 各自执行 | 验证代码、更新 GHCR `latest` 镜像、部署 Cloudflare Worker |
| 推送 `v*.*.*` 标签 | 仅触发 `release.yml` 统一编排 | 校验版本 → CI 验证 → 推送 GHCR `X.Y.Z` / `X.Y` 镜像 & 部署 Cloudflare → 创建 GitHub Release |

`release.yml` 执行顺序：

```text
git push origin vX.Y.Z
  └─ check        校验 tag (vX.Y.Z) 与 package.json version 一致，定位 release-notes/X.Y.Z.md
       └─ ci      运行单测、typecheck、Cloudflare/Node 双端构建与独立服务冒烟测试
            ├─ docker       构建并推送 linux/amd64 + linux/arm64 镜像至 GHCR，清理孤立层
            └─ cloudflare   编译 Worker；若已配置 Cloudflare Secrets 则执行远程 D1 迁移并部署
                 └─ publish 使用 GITHUB_TOKEN 以 github-actions[bot] 名义创建 Release
```

> 说明：`docker` 与 `cloudflare` 均配置了 job 级串行并发锁，连续执行 `git push origin main` 与 `git push origin vX.Y.Z` 时会自动排队，不会出现 GHCR 清理竞态或 D1 迁移冲突。

---

## 2. 约定

- **版本号**：仅维护在 `package.json` 的 `version` 字段（`X.Y.Z` 格式，如 `1.2.0`）。
- **Git 标签**：严格匹配 `vX.Y.Z`（如 `v1.2.0`），与 `package.json` 不一致时 `check` 阶段直接失败。
- **更新说明**：存放在 `release-notes/<版本>.md`（如 `release-notes/1.2.0.md`），作为 GitHub Release 正文的唯一来源。若未提供该文件，工作流会输出警告并自动回退到 GitHub `--generate-notes`。

---

## 3. 标准发版步骤（以 `v1.2.0` 为例）

### 第一步：更新版本号并编写发布说明

1. 修改 `package.json` 中的 `"version": "1.2.0"`。
2. 新建 `release-notes/1.2.0.md`（参考模板见第 5 节）。

### 第二步：提交并推送到 `main`

```bash
git add package.json release-notes/1.2.0.md
git commit -m "chore(release): prepare v1.2.0"
git push origin main
```

### 第三步：打标签并推送触发自动发版

```bash
git tag v1.2.0
git push origin v1.2.0
```

推送标签后在 GitHub 仓库的 **Actions → Release** 查看进度。全部绿灯后会自动出现 `github-actions[bot]` 发布的 `v1.2.0` Release，且对应的 Docker 镜像 `ghcr.io/miyling/pubg-moyu-checkin:1.2.0` 已就绪。

---

## 4. 覆盖重发同一版本

如果刚发出去发现构建或文案有遗漏，需要在原版本号上修复重发：

```bash
# 1. 提交修复并推送到 main
git push origin main

# 2. 删除远端旧 tag，再将本地 tag 挪到最新提交并重推
git push origin :refs/tags/v1.2.0
git tag -f v1.2.0
git push origin v1.2.0
```

`release.yml` 会重新跑完验证、覆盖推送同名 Docker 标签，并自动删旧建新刷新 GitHub Release（不会破坏作者为 `github-actions[bot]`）。

> 若仅需微调已发布 Release 的文字说明，也可以直接更新 `release-notes/<版本>.md` 或在 GitHub Release 页面在线编辑（直接编辑已发布的 Release 不会改变 `github-actions[bot]` 作者身份）。

---

## 5. `release-notes/<版本>.md` 写作模板

````markdown
## 🎉 pubg-moyu-checkin v1.2.0

一句话概述本版本的核心亮点。

### 新增功能

- **功能名称**：简明描述用户可见的能力与用法。

### 体验与稳定性优化

- **优化项**：说明修复的问题或体验改进。

### 升级说明

- **Docker 自托管**：`docker compose pull && docker compose up -d`（如有新增 SQLite 迁移可顺带注明编号）。
- **Cloudflare Workers + D1**：执行 `pnpm db:migrate:remote && pnpm deploy`（或交由 GitHub Actions 自动迁移部署）。

### Docker 镜像（`linux/amd64` + `linux/arm64`）

```bash
docker pull ghcr.io/miyling/pubg-moyu-checkin:1.2.0
```
````
