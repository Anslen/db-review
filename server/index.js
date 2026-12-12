import express from 'express';
import cors from 'cors';
import fs from 'fs';
import path from 'path';
import { randomUUID } from 'crypto';
import { config, publicConfig } from './config.js';
import { initDb, executeSql, pingBackend, getSchemaDescription } from './db/index.js';
import { listProblems, getProblem, importProblems } from './problems.js';
import { judgeSubmission } from './judge.js';
import { postHook } from './hooks.js';

function ensureDir(p) {
  fs.mkdirSync(p, { recursive: true });
}

function saveJson(dir, id, obj) {
  ensureDir(dir);
  const file = path.join(dir, `${id}.json`);
  fs.writeFileSync(file, JSON.stringify(obj, null, 2), 'utf8');
  return obj;
}

function readJsonDir(dir) {
  ensureDir(dir);
  return fs
    .readdirSync(dir)
    .filter((f) => f.endsWith('.json'))
    .map((f) => JSON.parse(fs.readFileSync(path.join(dir, f), 'utf8')));
}

function latestSubmission(problemId) {
  const all = readJsonDir(config.paths.submissions)
    .filter((s) => s.problemId === problemId)
    .sort((a, b) => String(b.createdAt).localeCompare(String(a.createdAt)));
  return all[0] || null;
}

function publicProblem(problem, { includeSolution = false } = {}) {
  if (!problem) return null;
  const {
    referenceSolution,
    judge,
    ...rest
  } = problem;
  const out = { ...rest };
  // 学生端不暴露参考答案与判题期望；agent 导入时仍完整保存在文件里
  if (includeSolution) {
    out.referenceSolution = referenceSolution;
    out.judge = judge;
  } else {
    out.hasAutoJudge = Boolean(judge?.expected || judge?.expectedTableState);
    out.judgeType = judge?.type || (judge?.expected || judge?.expectedTableState ? 'resultset' : 'none');
  }
  return out;
}

const app = express();
app.use(cors());
app.use(express.json({ limit: '2mb' }));
app.use(express.static(path.join(config.root, 'public')));

app.get('/api/health', async (_req, res) => {
  const ping = await pingBackend();
  res.json({
    ok: ping.ok,
    backend: config.dbBackend,
    ping,
    config: publicConfig(),
  });
});

app.get('/api/config', (_req, res) => {
  res.json(publicConfig());
});

app.get('/api/schema', (_req, res) => {
  if (config.dbBackend !== 'mock') {
    return res.json({
      backend: 'mssql',
      note: '真实 SQL Server 模式下请自行查询 INFORMATION_SCHEMA；mock 模式可看本地 schema。',
      tables: {},
    });
  }
  res.json({ backend: 'mock', tables: getSchemaDescription() });
});

app.get('/api/problems', (_req, res) => {
  res.json({ problems: listProblems() });
});

app.get('/api/problems/:id', (req, res) => {
  const problem = getProblem(req.params.id);
  if (!problem) return res.status(404).json({ error: '题目不存在' });
  res.json({ problem: publicProblem(problem) });
});

/** Agent 导入题目：完整 JSON（含 referenceSolution / judge） */
app.post('/api/problems/import', (req, res) => {
  try {
    const saved = importProblems(req.body);
    res.json({ ok: true, count: saved.length, ids: saved.map((p) => p.id) });
  } catch (err) {
    res.status(400).json({ ok: false, error: err.message || String(err) });
  }
});

app.post('/api/execute', async (req, res) => {
  const { sql, problemId } = req.body || {};
  if (!sql || !String(sql).trim()) {
    return res.status(400).json({ ok: false, error: '请先编写 SQL' });
  }
  const problem = problemId ? getProblem(problemId) : null;
  const tables = problem?.judge?.snapshotTables || [];
  try {
    const result = await executeSql(sql, { tablesToSnapshot: tables });
    res.json(result);
  } catch (err) {
    res.status(500).json({
      ok: false,
      backend: config.dbBackend,
      error: err.message || String(err),
      unreachable: true,
    });
  }
});

/**
 * 提交入口（与提问分离）
 * - 服务端判题并落盘
 * - hook kind=submit，带题目、SQL、执行结果、判题结果与差异说明
 * - hook 未配置或失败不影响本地保存
 */
app.post('/api/submit', async (req, res) => {
  const { sql, problemId } = req.body || {};
  if (!problemId) return res.status(400).json({ ok: false, error: '缺少 problemId' });
  if (!sql || !String(sql).trim()) return res.status(400).json({ ok: false, error: '请先编写 SQL' });

  const problem = getProblem(problemId);
  if (!problem) return res.status(404).json({ ok: false, error: '题目不存在' });

  const tables = problem.judge?.snapshotTables || Object.keys(problem.judge?.expectedTableState || {});
  let execResult;
  try {
    execResult = await executeSql(sql, { tablesToSnapshot: tables });
  } catch (err) {
    execResult = {
      ok: false,
      backend: config.dbBackend,
      error: err.message || String(err),
      unreachable: true,
      columns: [],
      rows: [],
      rowCount: 0,
    };
  }

  const judgment = judgeSubmission(problem, { ...execResult, submittedSql: String(sql) });
  const submission = {
    id: randomUUID(),
    kind: 'submit',
    problemId,
    sql: String(sql),
    createdAt: new Date().toISOString(),
    backend: execResult.backend || config.dbBackend,
    execution: {
      ok: !!execResult.ok,
      error: execResult.error || null,
      unreachable: !!execResult.unreachable,
      columns: execResult.columns || [],
      rows: execResult.rows || [],
      rowCount: execResult.rowCount ?? 0,
      messages: execResult.messages || [],
      rowsAffected: execResult.rowsAffected || null,
      normalizedSql: execResult.normalizedSql || null,
    },
    judgment: {
      passed: !!judgment.passed,
      reason: judgment.reason,
      needsSqlServer: !!judgment.needsSqlServer,
    },
  };
  saveJson(config.paths.submissions, submission.id, submission);

  const hook = await postHook('submit', {
    event: 'submission',
    submissionId: submission.id,
    problem: {
      id: problem.id,
      title: problem.title,
      difficulty: problem.difficulty,
      tags: problem.tags || [],
      summary: problem.summary || '',
      description: problem.description || '',
      requiresSqlServer: !!problem.requiresSqlServer,
    },
    sql: submission.sql,
    execution: submission.execution,
    judgment: submission.judgment,
    // 给 bot 讲解用：期望摘要（不必然等于完整 expected 行，避免过大；完整期望仍在服务端文件）
    expectedHint: problem.judge?.expected
      ? {
          columns: problem.judge.expected.columns,
          rowCount: (problem.judge.expected.rows || []).length,
          ignoreOrder: problem.judge.ignoreOrder !== false,
        }
      : problem.judge?.expectedTableState
        ? { tables: Object.keys(problem.judge.expectedTableState) }
        : null,
  });

  res.json({
    ok: true,
    submission,
    hook,
  });
});

/**
 * 提问入口（与提交分离）
 * - 必带：当前题目 + 问题内容
 * - 可选：该题最近一次提交的 SQL（有则附上）
 * - 解答由 bot 在聊天里文字回复，不写回本应用
 */
app.post('/api/ask', async (req, res) => {
  const { problemId, question } = req.body || {};
  if (!problemId) return res.status(400).json({ ok: false, error: '缺少 problemId' });
  if (!question || !String(question).trim()) {
    return res.status(400).json({ ok: false, error: '请填写问题内容' });
  }
  const problem = getProblem(problemId);
  if (!problem) return res.status(404).json({ ok: false, error: '题目不存在' });

  const latest = latestSubmission(problemId);
  const record = {
    id: randomUUID(),
    kind: 'ask',
    problemId,
    question: String(question).trim(),
    createdAt: new Date().toISOString(),
    latestSubmissionSql: latest?.sql || null,
    latestSubmissionId: latest?.id || null,
  };
  saveJson(config.paths.questions, record.id, record);

  const hook = await postHook('ask', {
    event: 'question',
    questionId: record.id,
    problem: {
      id: problem.id,
      title: problem.title,
      difficulty: problem.difficulty,
      tags: problem.tags || [],
      summary: problem.summary || '',
      description: problem.description || '',
      requiresSqlServer: !!problem.requiresSqlServer,
    },
    question: record.question,
    // 有最近提交才附带，没有就不带
    ...(latest
      ? {
          latestSubmission: {
            id: latest.id,
            sql: latest.sql,
            createdAt: latest.createdAt,
            passed: latest.judgment?.passed ?? null,
            judgmentReason: latest.judgment?.reason ?? null,
          },
        }
      : {}),
  });

  res.json({
    ok: true,
    question: record,
    hook,
    note: '解答会由 bot 在聊天里回复，不会写回本页面。',
  });
});

app.get('/api/submissions', (req, res) => {
  const { problemId } = req.query;
  let items = readJsonDir(config.paths.submissions);
  if (problemId) items = items.filter((s) => s.problemId === problemId);
  items.sort((a, b) => String(b.createdAt).localeCompare(String(a.createdAt)));
  res.json({ submissions: items });
});

app.get('/api/questions', (req, res) => {
  const { problemId } = req.query;
  let items = readJsonDir(config.paths.questions);
  if (problemId) items = items.filter((q) => q.problemId === problemId);
  items.sort((a, b) => String(b.createdAt).localeCompare(String(a.createdAt)));
  res.json({ questions: items });
});

// SPA fallback
app.get('*', (req, res, next) => {
  if (req.path.startsWith('/api/')) return next();
  res.sendFile(path.join(config.root, 'public', 'index.html'));
});

await initDb();
app.listen(config.port, config.host, () => {
  console.log(`[db-review] http://${config.host}:${config.port}  backend=${config.dbBackend}`);
});
