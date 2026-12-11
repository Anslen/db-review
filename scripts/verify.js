/**
 * 本地验收：mock 后端跑参考答案、HTTP API、hook 成功/失败落盘、配置开关。
 */
import http from 'http';
import { spawn } from 'child_process';
import fs from 'fs';
import path from 'path';
import { fileURLToPath } from 'url';
import { config } from '../server/config.js';
import { resetMockDb } from '../server/db/mock.js';
import { listProblems, getProblem } from '../server/problems.js';
import { executeSql, initDb } from '../server/db/index.js';
import { judgeSubmission } from '../server/judge.js';
import { normalizeForSqlite } from '../server/db/sql-normalize.js';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const root = path.resolve(__dirname, '..');

function sleep(ms) { return new Promise((r) => setTimeout(r, ms)); }

async function fetchJson(url, options) {
  const res = await fetch(url, options);
  const data = await res.json().catch(() => ({}));
  return { status: res.status, data };
}

async function main() {
  const report = [];
  const fail = (msg) => { report.push('❌ ' + msg); };
  const ok = (msg) => { report.push('✅ ' + msg); };

  if (config.dbBackend !== 'mock') {
    console.error('verify 请在 DB_BACKEND=mock 下运行');
    process.exit(1);
  }

  resetMockDb();
  await initDb();

  const problems = listProblems();
  ok(`题目数量 ${problems.length}`);

  let passCount = 0;
  let skipSS = 0;
  for (const meta of problems) {
    const p = getProblem(meta.id);
    if (p.requiresSqlServer || p.judge?.type === 'sqlserver-only' || p.judge?.type === 'manual') {
      skipSS++;
      ok(`${p.id} 标记为需 SQL Server，跳过 mock 参考答案验收`);
      continue;
    }
    let sql = p.referenceSolution;
    if (!sql) { fail(`${p.id} 缺少 referenceSolution`); continue; }
    // TOP 题：mock 执行前走 normalize
    const tables = p.judge?.snapshotTables || Object.keys(p.judge?.expectedTableState || {});
    const execResult = await executeSql(sql, { tablesToSnapshot: tables });
    const judgment = judgeSubmission(p, execResult);
    if (!judgment.passed) {
      fail(`${p.id} 参考答案未通过: ${judgment.reason} / exec=${execResult.error || 'ok'} norm=${normalizeForSqlite(sql).slice(0,80)}`);
    } else {
      passCount++;
      ok(`${p.id} 参考答案通过`);
    }
  }

  // 启动 hook receiver + 临时改 env 起服务太重；这里用内嵌 server 测 hooks 模块
  // 起一个临时 receiver
  let hookHits = [];
  const receiver = http.createServer((req, res) => {
    let body = '';
    req.on('data', (c) => (body += c));
    req.on('end', () => {
      hookHits.push({ url: req.url, body: JSON.parse(body || '{}'), secret: req.headers['x-hook-secret'] });
      res.writeHead(200); res.end('ok');
    });
  });
  await new Promise((r) => receiver.listen(0, '127.0.0.1', r));
  const hookPort = receiver.address().port;

  // 启动主服务子进程
  const env = {
    ...process.env,
    DB_BACKEND: 'mock',
    HOST: '127.0.0.1',
    PORT: '3781',
    HOOK_SUBMIT_URL: `http://127.0.0.1:${hookPort}/submit`,
    HOOK_ASK_URL: `http://127.0.0.1:${hookPort}/ask`,
    HOOK_SECRET: 'verify-secret',
    OPEN_GROK_BOT_AFTER_SUBMIT: 'false',
    OPEN_GROK_BOT_AFTER_ASK: 'false',
  };
  const child = spawn(process.execPath, ['server/index.js'], { cwd: root, env, stdio: ['ignore', 'pipe', 'pipe'] });
  let bootLog = '';
  child.stdout.on('data', (d) => (bootLog += d.toString()));
  child.stderr.on('data', (d) => (bootLog += d.toString()));

  let ready = false;
  for (let i = 0; i < 40; i++) {
    await sleep(150);
    try {
      const h = await fetchJson('http://127.0.0.1:3781/api/health');
      if (h.status === 200 && h.data.ok) { ready = true; break; }
    } catch {}
  }
  if (!ready) {
    fail('服务未能在 3781 启动: ' + bootLog);
  } else {
    ok('服务启动 /api/health 正常');
  }

  if (ready) {
    const list = await fetchJson('http://127.0.0.1:3781/api/problems');
    if (list.data.problems?.length === problems.length) ok('题目列表 API');
    else fail('题目列表数量不对');

    const detail = await fetchJson('http://127.0.0.1:3781/api/problems/q01-select-students');
    if (detail.data.problem?.referenceSolution) fail('详情不应暴露 referenceSolution');
    else ok('详情隐藏参考答案');

    const run = await fetchJson('http://127.0.0.1:3781/api/execute', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ problemId: 'q01-select-students', sql: 'SELECT * FROM students' }),
    });
    if (run.data.ok && run.data.rowCount === 8) ok('执行 API');
    else fail('执行 API 失败 ' + JSON.stringify(run.data));

    hookHits = [];
    const sub = await fetchJson('http://127.0.0.1:3781/api/submit', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ problemId: 'q02-where-cs', sql: "SELECT * FROM students WHERE major = 'CS'" }),
    });
    if (sub.data.submission?.judgment?.passed) ok('提交判题通过');
    else fail('提交判题失败 ' + JSON.stringify(sub.data.submission?.judgment));
    if (sub.data.hook?.sent) ok('提交 hook 发送成功');
    else fail('提交 hook 未发送 ' + JSON.stringify(sub.data.hook));
    await sleep(100);
    if (hookHits.some((h) => h.body.kind === 'submit' && h.body.event === 'submission' && h.secret === 'verify-secret')) {
      ok('提交 hook 载荷含 kind=submit / event=submission');
    } else fail('提交 hook 载荷不对 ' + JSON.stringify(hookHits));

    // 提交落盘
    const subs = fs.readdirSync(config.paths.submissions).filter((f) => f.endsWith('.json'));
    if (subs.length) ok('提交已保存到 data/submissions');
    else fail('提交未落盘');

    // hook 失败仍保存：改用错误 URL 需重启服务——改测 ask 到错误地址较难；
    // 再起一轮短测：直接调 postHook 已在服务内。这里停服务后用无 hook 配置再起。
    child.kill('SIGTERM');
    await sleep(300);

    const env2 = {
      ...process.env,
      DB_BACKEND: 'mock',
      HOST: '127.0.0.1',
      PORT: '3782',
      HOOK_SUBMIT_URL: 'http://127.0.0.1:1/nope',
      HOOK_ASK_URL: '',
      OPEN_GROK_BOT_AFTER_SUBMIT: 'true',
      OPEN_GROK_BOT_AFTER_ASK: 'true',
    };
    const child2 = spawn(process.execPath, ['server/index.js'], { cwd: root, env: env2, stdio: ['ignore', 'pipe', 'pipe'] });
    ready = false;
    for (let i = 0; i < 40; i++) {
      await sleep(150);
      try {
        const h = await fetchJson('http://127.0.0.1:3782/api/health');
        if (h.status === 200) { ready = true; break; }
      } catch {}
    }
    if (!ready) fail('第二实例启动失败');
    else {
      const before = fs.readdirSync(config.paths.submissions).length;
      const sub2 = await fetchJson('http://127.0.0.1:3782/api/submit', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ problemId: 'q04-distinct-major', sql: 'SELECT DISTINCT major FROM students' }),
      });
      const after = fs.readdirSync(config.paths.submissions).length;
      if (!sub2.data.hook?.sent && after > before) ok('hook 失败时提交仍落盘');
      else fail('hook 失败落盘验收失败 ' + JSON.stringify(sub2.data.hook) + ` before=${before} after=${after}`);

      const cfg = await fetchJson('http://127.0.0.1:3782/api/config');
      if (cfg.data.openGrokBotAfterSubmit === true && cfg.data.openGrokBotAfterAsk === true && cfg.data.grokBotOpenUrl === 'grokbot://') {
        ok('打开 Grok Bot 开关默认/配置暴露正确');
      } else fail('打开 Grok Bot 配置不对 ' + JSON.stringify(cfg.data));

      const ask = await fetchJson('http://127.0.0.1:3782/api/ask', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ problemId: 'q01-select-students', question: 'SELECT * 会不会改数据？' }),
      });
      if (ask.data.ok && ask.data.question?.question && ask.data.hook && ask.data.hook.sent === false) {
        ok('提问 API：未配置 ask hook 时仍保存；不要求写回页面');
      } else fail('提问 API 异常 ' + JSON.stringify(ask.data));

      // 有最近提交时 ask 载荷可选附带——本实例 hook 空，检查落盘字段
      if (ask.data.question.latestSubmissionSql) ok('提问记录附带了最近提交 SQL（可选字段）');
      else ok('提问未附带提交 SQL（本题尚无提交亦可）');
    }
    child2.kill('SIGTERM');
  } else {
    try { child.kill('SIGTERM'); } catch {}
  }

  receiver.close();

  // 验证 grokbot URL scheme / open -a（仅 macOS）
  if (process.platform === 'darwin') {
    const { execFileSync } = await import('child_process');
    try {
      execFileSync('open', ['grokbot://'], { stdio: 'ignore' });
      ok('本机 open grokbot:// 成功（提交/提问后跳转可用）');
    } catch (e) {
      fail('open grokbot:// 失败: ' + e.message);
    }
  }

  console.log('\n==== verify report ====');
  for (const line of report) console.log(line);
  console.log(`参考答案 mock 通过 ${passCount}，跳过 SQL Server 题 ${skipSS}`);
  const failed = report.filter((l) => l.startsWith('❌'));
  if (failed.length) {
    process.exitCode = 1;
  }
}

main().catch((e) => {
  console.error(e);
  process.exit(1);
});
