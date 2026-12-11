# db-review · 数据库 SQL 练习站

本地运行的类 LeetCode SQL 练习网页（简体中文）。

> **需要配合 Grok Bot 使用。** 提交后的批改讲解和提问后的解答都由 Grok Bot 在聊天里给出。使用前请先配置好 hook（见下文「使用前：配置 hook」），否则提交和提问不会发送给 Grok Bot。

支持：

- 按难度浏览题目、查看题面、在线写 SQL
- **执行**（预览结果）与 **提交**（服务端判题，独立入口）
- **提问**（独立入口；解答由 bot 在聊天里文字回复，不写回页面）
- 可配置 hook，把提交 / 提问分别推给 bot
- 数据库后端可切换：`mock`（本地 SQLite） / `mssql`（真实 SQL Server）
- macOS 下可在提交或提问成功后自动打开 **Grok Bot.app**

> 本仓库是练习工具与自编题目，不含老师课件原文或作业 PDF。

## 快速开始

```bash
git clone https://github.com/Anslen/db-review.git
cd db-review
cp .env.example .env
# 默认 DB_BACKEND=mock，无需 SQL Server
npm install
npm start
```

浏览器打开：<http://127.0.0.1:3780>

开发时可：

```bash
npm run dev          # 改代码自动重启
npm run seed         # 重建 mock SQLite
npm run verify       # 本地验收脚本
```

## 切换数据库后端

| 值 | 含义 |
| --- | --- |
| `mock`（默认） | 本地 SQLite，离线可练；会把常见 T-SQL 子集粗略转成 SQLite |
| `mssql` | 连接真实 SQL Server（通过配置指定地址） |

在 `.env` 或 `config.local.json` 中设置：

```bash
DB_BACKEND=mock   # 或 mssql
```

`mssql` 时填写：

```bash
MSSQL_HOST=...
MSSQL_PORT=1433
MSSQL_DATABASE=SchoolPractice
MSSQL_USER=sa
MSSQL_PASSWORD=...   # 不要提交真实密码
```

也可复制 `config.example.json` → `config.local.json`（已被 gitignore）。

连不上 SQL Server 时，接口会返回清楚的中文错误，并可改回 `DB_BACKEND=mock`。

### mock 与 SQL Server 的差异（务必知道）

- `TOP n`、`NVARCHAR`、`GETDATE()`、`ISNULL`、`dbo.` 等会做**有限**转换；复杂 T-SQL（变量、临时表、触发器、完整事务教学场景）请标 `requiresSqlServer: true` 或等真实库。
- 执行与提交都在隔离逻辑下尽量不永久污染练习数据（mock 用事务回滚）。
- 标记为「需 SQL Server」的题在 mock 下不会判为通过。

## 题目从哪里来

题目是 `data/problems/*.json`，也可由 agent 调用导入接口写入。

### 文件格式（字段说明）

```json
{
  "id": "q01-select-students",
  "order": 1,
  "title": "查出全部学生",
  "difficulty": "easy",
  "tags": ["SELECT"],
  "summary": "一句话摘要",
  "description": "题面（人话说明作用/何时用/SQL Server 怎么写）",
  "hints": ["可选提示"],
  "schemaNote": "相关表结构说明",
  "starterSql": "SELECT ",
  "requiresSqlServer": false,
  "referenceSolution": "SELECT * FROM students",
  "judge": {
    "ignoreOrder": true,
    "expected": {
      "columns": ["sid", "sname"],
      "rows": [{ "sid": "1001", "sname": "Alice" }]
    }
  }
}
```

- `difficulty`: `easy` | `medium` | `hard`
- 写操作题可用 `judge.expectedTableState` + `snapshotTables`
- 仅真实库可判的题：`requiresSqlServer: true` 且/或 `judge.type: "sqlserver-only"`
- **学生端 API 不会返回** `referenceSolution` / `judge` 期望细节

导入示例：

```bash
curl -X POST http://127.0.0.1:3780/api/problems/import   -H 'Content-Type: application/json'   -d @data/problems/q01-select-students.json
```

也可一次传 `{ "problems": [ ... ] }`。

练习库 schema 见 `data/school_seed.sql`（students / teachers / courses / choices）。

## 使用前：配置 hook

本项目需要配合 Grok Bot 使用。请先在 Grok Bot 中准备好接收提交和提问的 hook 地址，再把地址和密钥填进 `.env`（或 `config.local.json`）：

```bash
HOOK_SUBMIT_URL=https://example.com/hooks/submit
HOOK_ASK_URL=https://example.com/hooks/ask
HOOK_SECRET=your-hook-secret
# 可选额外头（JSON 字符串）
HOOK_HEADERS={}
```

配置好后再启动服务。提交和提问会通过 hook 发送给 Grok Bot；hook 未配置或发送失败时，记录仍会保存在本地，但 Grok Bot 收不到。若配置了 secret，请求会同时带 `Authorization: Bearer <secret>` 和 `X-Hook-Secret`，前者用于 Grok Bot 的 webhook。**真实 URL/密钥不要提交进仓库。**

可以用下面的本地接收脚本检查 hook 是否能正常发送：

```bash
node scripts/hook-receiver.js
# 然后在 .env 里把 HOOK_*_URL 指到 http://127.0.0.1:3799/submit 与 /ask
```

## 提交 vs 提问（两个入口）

页面上是两个独立按钮；服务端是两个独立 API；hook 的 `kind` / `event` 也不同，方便 bot 分辨。

| | 提交 | 提问 |
| --- | --- | --- |
| 按钮 | 「提交」 | 「提问」→ 填写后「发送提问」 |
| API | `POST /api/submit` | `POST /api/ask` |
| hook | `HOOK_SUBMIT_URL`，`kind=submit`，`event=submission` | `HOOK_ASK_URL`，`kind=ask`，`event=question` |
| 行为 | 服务端判题 → 落盘 → hook（失败也保留本地记录） | 落盘 → hook；**解答在聊天里由 bot 文字回复，不写回本应用** |
| 载荷要点 | 题目、用户 SQL、执行结果/报错、判题结果与差异说明 | **至少**当前题目 + 问题；若该题有最近一次提交，可附带其 SQL（没有就不带） |

## 提交/提问后打开 Grok Bot（macOS）

两个开关，**默认都打开**：

```bash
OPEN_GROK_BOT_AFTER_SUBMIT=true
OPEN_GROK_BOT_AFTER_ASK=true
GROK_BOT_OPEN_URL=grokbot://
```

或在 `config.local.json`：

```json
{
  "openGrokBotAfterSubmit": true,
  "openGrokBotAfterAsk": true,
  "grokBotOpenUrl": "grokbot://"
}
```

页面在提交/提问成功后，若对应开关为真，会打开 `grokBotOpenUrl`（默认 `grokbot://`）。仅适配 macOS 上的 Grok Bot 桌面端。

## API 一览

- `GET /api/health` · `GET /api/config` · `GET /api/schema`
- `GET /api/problems` · `GET /api/problems/:id`
- `POST /api/problems/import`
- `POST /api/execute` · `POST /api/submit` · `POST /api/ask`
- `GET /api/submissions?problemId=` · `GET /api/questions?problemId=`

## 当前内置题目（概览）

约 20 题，从基础到复杂，覆盖 SELECT / WHERE / ORDER BY / DISTINCT / NULL / INSERT·UPDATE·DELETE / JOIN / GROUP BY·HAVING / 子查询 / EXISTS / TOP，以及 1 道需真实 SQL Server 的事务题。

运行 `npm run verify` 会在 mock 上核对参考答案并冒烟测试 API / hook。

## 安全与隐私

- `.env`、`config.local.json`、本地 sqlite、提交与提问记录目录已在 `.gitignore`
- 不要把真实 SQL Server 密码、hook 密钥、私钥、课件原文或作业 PDF 推进公开仓库
