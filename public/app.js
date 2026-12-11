const state = {
  problems: [],
  filter: 'all',
  current: null,
  health: null,
  publicConfig: null,
};

function maybeOpenGrokBot(kind) {
  const cfg = state.publicConfig || {};
  const enabled = kind === 'ask' ? cfg.openGrokBotAfterAsk !== false : cfg.openGrokBotAfterSubmit !== false;
  if (!enabled) return;
  const url = cfg.grokBotOpenUrl || 'grokbot://';
  // 用户刚点过提交/提问，属于手势触发；用隐藏 iframe 打开 URL scheme，尽量不离开练习页
  try {
    const iframe = document.createElement('iframe');
    iframe.style.display = 'none';
    iframe.src = url;
    document.body.appendChild(iframe);
    setTimeout(() => iframe.remove(), 2000);
  } catch (_) {
    window.location.href = url;
  }
}

const diffLabel = { easy: '简单', medium: '中等', hard: '困难' };

async function api(path, options) {
  const res = await fetch(path, {
    headers: { 'Content-Type': 'application/json', ...(options?.headers || {}) },
    ...options,
  });
  const data = await res.json().catch(() => ({}));
  if (!res.ok) {
    const err = new Error(data.error || `HTTP ${res.status}`);
    err.data = data;
    throw err;
  }
  return data;
}

function esc(s) {
  return String(s ?? '').replace(/[&<>"']/g, (c) => ({
    '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;',
  })[c]);
}

function renderList() {
  const el = document.getElementById('problemList');
  const items = state.problems.filter((p) => state.filter === 'all' || p.difficulty === state.filter);
  el.innerHTML = items.map((p) => `
    <button class="item ${state.current?.id === p.id ? 'active' : ''}" data-id="${esc(p.id)}">
      <div class="meta">
        <span class="badge ${esc(p.difficulty)}">${diffLabel[p.difficulty] || p.difficulty}</span>
        ${p.requiresSqlServer ? '<span class="badge ss">需 SQL Server</span>' : ''}
        <span style="color:var(--muted);font-size:11px">#${esc(p.order ?? '')}</span>
      </div>
      <div class="title">${esc(p.title)}</div>
    </button>
  `).join('') || '<div class="empty">暂无题目</div>';
  el.querySelectorAll('.item').forEach((btn) => {
    btn.addEventListener('click', () => openProblem(btn.dataset.id));
  });
}

function renderTable(columns, rows) {
  if (!columns?.length) return '<div class="muted">（无结果集）</div>';
  const head = columns.map((c) => `<th>${esc(c)}</th>`).join('');
  const body = (rows || []).map((r) =>
    `<tr>${columns.map((c) => `<td>${esc(r[c])}</td>`).join('')}</tr>`
  ).join('');
  return `<div style="overflow:auto"><table><thead><tr>${head}</tr></thead><tbody>${body}</tbody></table></div>`;
}

function renderDetail() {
  const p = state.current;
  const root = document.getElementById('content');
  if (!p) {
    root.innerHTML = '<div class="empty">从左侧选择一道题开始。</div>';
    return;
  }
  document.getElementById('currentTitle').textContent = p.title;
  root.innerHTML = `
    <section class="pane">
      <h2>${esc(p.title)}</h2>
      <div class="meta" style="display:flex;gap:8px;align-items:center;">
        <span class="badge ${esc(p.difficulty)}">${diffLabel[p.difficulty] || p.difficulty}</span>
        ${p.requiresSqlServer ? '<span class="badge ss">需 SQL Server</span>' : ''}
      </div>
      <div class="tags">${(p.tags || []).map((t) => `<span class="tag">${esc(t)}</span>`).join('')}</div>
      <div class="desc">${esc(p.description || p.summary || '')}</div>
      ${(Array.isArray(p.hints) ? p.hints.length : p.hints) ? `<div class="hint"><strong>提示</strong>\n${esc(Array.isArray(p.hints) ? p.hints.join('\n') : p.hints)}</div>` : ''}
      ${p.schemaNote ? `<div class="schema"><strong>相关表</strong>\n${esc(p.schemaNote)}</div>` : ''}
    </section>
    <section class="pane editor-wrap">
      <textarea class="sql" id="sqlEditor" spellcheck="false" placeholder="在此编写 SQL（SQL Server 语法；mock 模式会尽量自动转换）">${esc(p.starterSql || '')}</textarea>
      <div class="actions">
        <button class="btn run" id="btnRun">执行</button>
        <button class="btn submit" id="btnSubmit">提交</button>
        <button class="btn ask" id="btnAskToggle">提问</button>
        <button class="btn ghost" id="btnReset">恢复模板</button>
      </div>
      <div class="ask-box" id="askBox">
        <div style="margin-bottom:6px;color:var(--muted);font-size:12px;">
          提问会通过独立 hook 发给 bot；解答在聊天里文字回复，不会写回本页。可不先提交。
        </div>
        <textarea id="askInput" placeholder="描述你的疑问，例如：这题为什么要用 JOIN？我的 WHERE 写在哪？"></textarea>
        <button class="btn ask" id="btnAskSend">发送提问</button>
      </div>
      <div class="result" id="resultBox"><h3>结果</h3><div class="muted">执行或提交后显示于此。</div></div>
    </section>
  `;

  document.getElementById('btnRun').onclick = onRun;
  document.getElementById('btnSubmit').onclick = onSubmit;
  document.getElementById('btnAskToggle').onclick = () => {
    document.getElementById('askBox').classList.toggle('open');
  };
  document.getElementById('btnAskSend').onclick = onAsk;
  document.getElementById('btnReset').onclick = () => {
    document.getElementById('sqlEditor').value = p.starterSql || '';
  };
}

async function onRun() {
  const sql = document.getElementById('sqlEditor').value;
  const box = document.getElementById('resultBox');
  box.innerHTML = '<h3>执行中…</h3>';
  try {
    const data = await api('/api/execute', {
      method: 'POST',
      body: JSON.stringify({ sql, problemId: state.current.id }),
    });
    if (!data.ok) {
      box.innerHTML = `<h3 class="fail">执行失败</h3><pre>${esc(data.error)}</pre>`;
      return;
    }
    box.innerHTML = `
      <h3>执行成功 <span style="color:var(--muted);font-weight:400">(${esc(data.backend)})</span></h3>
      ${(data.messages || []).map((m) => `<div>${esc(m)}</div>`).join('')}
      ${renderTable(data.columns, data.rows)}
    `;
  } catch (err) {
    box.innerHTML = `<h3 class="fail">请求失败</h3><pre>${esc(err.message)}</pre>`;
  }
}

async function onSubmit() {
  const sql = document.getElementById('sqlEditor').value;
  const box = document.getElementById('resultBox');
  box.innerHTML = '<h3>提交判题中…</h3>';
  try {
    const data = await api('/api/submit', {
      method: 'POST',
      body: JSON.stringify({ sql, problemId: state.current.id }),
    });
    const j = data.submission.judgment;
    const ex = data.submission.execution;
    const hookNote = data.hook?.sent
      ? `hook 已发送（submit）`
      : `hook 未发送：${esc(data.hook?.reason || '未配置')}；提交已保存在本地`;
    box.innerHTML = `
      <h3 class="${j.passed ? 'pass' : 'fail'}">${j.passed ? '通过' : '未通过'}</h3>
      <div>${esc(j.reason)}</div>
      <div style="margin-top:8px;color:var(--muted)">${hookNote}</div>
      ${ex.error ? `<pre style="margin-top:8px">${esc(ex.error)}</pre>` : renderTable(ex.columns, ex.rows)}
    `;
    maybeOpenGrokBot('submit');
  } catch (err) {
    box.innerHTML = `<h3 class="fail">提交失败</h3><pre>${esc(err.message)}</pre>`;
  }
}

async function onAsk() {
  const question = document.getElementById('askInput').value;
  const box = document.getElementById('resultBox');
  try {
    const data = await api('/api/ask', {
      method: 'POST',
      body: JSON.stringify({ problemId: state.current.id, question }),
    });
    const hookNote = data.hook?.sent
      ? '提问 hook 已发送（ask），请到聊天里看 bot 文字回复。'
      : `提问已保存；hook 未发送：${esc(data.hook?.reason || '未配置')}`;
    box.innerHTML = `
      <h3>提问已提交</h3>
      <div>${esc(data.note || '')}</div>
      <div style="margin-top:8px;color:var(--muted)">${hookNote}</div>
    `;
    document.getElementById('askInput').value = '';
    maybeOpenGrokBot('ask');
  } catch (err) {
    box.innerHTML = `<h3 class="fail">提问失败</h3><pre>${esc(err.message)}</pre>`;
  }
}

async function openProblem(id) {
  const data = await api(`/api/problems/${encodeURIComponent(id)}`);
  state.current = data.problem;
  renderList();
  renderDetail();
}

async function refreshHealth() {
  const el = document.getElementById('healthStatus');
  try {
    const data = await api('/api/health');
    state.health = data;
    state.publicConfig = data.config || state.publicConfig;
    if (data.ok) {
      el.className = 'status ok';
      el.textContent = `后端正常 · ${data.backend}${data.backend === 'mssql' ? ' · ' + (data.ping.target || '') : ' · SQLite 模拟'}`;
    } else {
      el.className = 'status bad';
      el.textContent = `数据库不可用：${data.ping?.error || '未知错误'}`;
    }
  } catch (err) {
    el.className = 'status bad';
    el.textContent = `无法连接本地服务：${err.message}`;
  }
}

function bindFilters() {
  document.querySelectorAll('#filters .chip').forEach((chip) => {
    chip.addEventListener('click', () => {
      document.querySelectorAll('#filters .chip').forEach((c) => c.classList.remove('active'));
      chip.classList.add('active');
      state.filter = chip.dataset.diff;
      renderList();
    });
  });
}

async function boot() {
  bindFilters();
  await refreshHealth();
  const data = await api('/api/problems');
  state.problems = data.problems || [];
  renderList();
  if (state.problems[0]) openProblem(state.problems[0].id);
  setInterval(refreshHealth, 15000);
}

boot().catch((err) => {
  document.getElementById('content').innerHTML = `<div class="empty">启动失败：${esc(err.message)}</div>`;
});
