import {
  esc,
  highlightSql,
  formatSql,
  parseSchemaNote,
  renderRichDescription,
  toMarkdownTable,
  toCsv,
  formatTime,
} from './sql-utils.js';

const STORAGE = {
  theme: 'db_review_theme',
  sidebarCollapsed: 'db_review_sidebar_collapsed',
  draftPrefix: 'db_review_draft_',
};

const DIFF_LABEL = {
  easy: '简单',
  medium: '中等',
  hard: '困难',
};

const DIFF_SHORT = {
  easy: '简',
  medium: '中',
  hard: '难',
};

const state = {
  problems: [],
  filterDiff: 'all',
  onlyTodo: false,
  searchQuery: '',
  current: null,
  health: null,
  publicConfig: null,
  liveSchema: {},
  statusMap: new Map(), // Map<problemId, 'passed' | 'attempted'>
  problemSubmissions: [],
  problemQuestions: [],
  leftTab: 'statement', // 'statement' | 'submissions' | 'questions'
  outputTab: 'result', // 'result' | 'preview' | 'info'
  lastResult: null,
  lastPreview: null,
  busy: false,
  paletteIndex: 0,
  paletteMatches: [],
  draftTimer: null,
};

const $ = (id) => document.getElementById(id);

/* ==========================================================================
   API & External App Launch (Preserves exact GrokBot contract)
   ========================================================================== */

async function api(path, options = {}) {
  const res = await fetch(path, {
    ...options,
    headers: { 'Content-Type': 'application/json', ...(options.headers || {}) },
  });
  const data = await res.json().catch(() => ({}));
  if (!res.ok) {
    const err = new Error(data.error || `HTTP ${res.status}`);
    err.data = data;
    throw err;
  }
  return data;
}

function maybeOpenGrokBot(kind) {
  const cfg = state.publicConfig || {};
  const enabled = kind === 'ask' ? cfg.openGrokBotAfterAsk !== false : cfg.openGrokBotAfterSubmit !== false;
  if (!enabled) return;
  const url = cfg.grokBotOpenUrl || 'grokbot://';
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

/* ==========================================================================
   Toast Notifications
   ========================================================================== */

function showToast(message, { actionLabel, onAction, duration = 2400 } = {}) {
  const stack = $('toastStack');
  const toast = document.createElement('div');
  toast.className = 'toast';
  const span = document.createElement('span');
  span.textContent = message;
  toast.appendChild(span);

  if (actionLabel && typeof onAction === 'function') {
    const btn = document.createElement('button');
    btn.className = 'toast-action';
    btn.textContent = actionLabel;
    btn.addEventListener('click', () => {
      onAction();
      toast.remove();
    });
    toast.appendChild(btn);
  }

  stack.appendChild(toast);
  setTimeout(() => {
    toast.style.opacity = '0';
    toast.style.transition = 'opacity 0.18s ease';
    setTimeout(() => toast.remove(), 200);
  }, duration);
}

/* ==========================================================================
   Theme, Sidebar & Mobile Helpers
   ========================================================================== */

function applyTheme(theme) {
  const t = theme === 'dark' ? 'dark' : 'light';
  document.documentElement.setAttribute('data-theme', t);
  try {
    localStorage.setItem(STORAGE.theme, t);
  } catch {}
}

function initTheme() {
  let saved = null;
  try {
    saved = localStorage.getItem(STORAGE.theme);
  } catch {}
  applyTheme(saved || 'light');
}

function isNarrowViewport() {
  return window.innerWidth <= 1100;
}

function setSidebarCollapsed(collapsed) {
  const shell = $('appShell');
  if (isNarrowViewport()) {
    shell.classList.toggle('sidebar-open-mobile', !collapsed);
  } else {
    shell.classList.toggle('sidebar-collapsed', collapsed);
    try {
      localStorage.setItem(STORAGE.sidebarCollapsed, collapsed ? '1' : '0');
    } catch {}
  }
}

function toggleSidebar() {
  const shell = $('appShell');
  if (isNarrowViewport()) {
    shell.classList.toggle('sidebar-open-mobile');
  } else {
    setSidebarCollapsed(!shell.classList.contains('sidebar-collapsed'));
  }
}

function setMobilePane(pane) {
  const shell = $('appShell');
  shell.setAttribute('data-mobile-pane', pane);
  document.querySelectorAll('#mobilePaneSwitch .seg-btn').forEach((btn) => {
    const active = btn.dataset.pane === pane;
    btn.classList.toggle('active', active);
    btn.setAttribute('aria-selected', String(active));
  });
}

/* ==========================================================================
   Draft Storage Helpers
   ========================================================================== */

function loadDraft(problemId, fallbackSql = '') {
  try {
    const saved = localStorage.getItem(STORAGE.draftPrefix + problemId);
    if (saved !== null) return saved;
  } catch {}
  return fallbackSql || '';
}

function saveDraft(problemId, sql) {
  if (!problemId) return;
  try {
    localStorage.setItem(STORAGE.draftPrefix + problemId, sql);
  } catch {}
}

/* ==========================================================================
   SQL Editor Engine (Highlight, Gutter, Tab Indent, Cursor Insert)
   ========================================================================== */

function syncEditorView() {
  const editor = $('sqlEditor');
  const highlight = $('codeHighlight').querySelector('code');
  const gutter = $('codeGutter');
  const val = editor.value;

  highlight.innerHTML = highlightSql(val);

  const lineCount = Math.max(1, val.split('\n').length);
  if (gutter.childElementCount !== lineCount) {
    let html = '';
    for (let i = 1; i <= lineCount; i++) {
      html += `<span>${i}</span>`;
    }
    gutter.innerHTML = html;
  }
  syncEditorScroll();
}

function syncEditorScroll() {
  const editor = $('sqlEditor');
  const highlightPre = $('codeHighlight');
  const gutter = $('codeGutter');
  highlightPre.scrollTop = editor.scrollTop;
  highlightPre.scrollLeft = editor.scrollLeft;
  gutter.scrollTop = editor.scrollTop;
}

function setEditorValue(sql, { persist = true, focus = false } = {}) {
  const editor = $('sqlEditor');
  editor.value = sql;
  syncEditorView();
  if (persist && state.current) {
    saveDraft(state.current.id, sql);
    $('draftIndicator').textContent = '已保存';
  }
  if (focus) editor.focus();
}

function insertAtCursor(snippet) {
  const editor = $('sqlEditor');
  const start = editor.selectionStart ?? editor.value.length;
  const end = editor.selectionEnd ?? editor.value.length;
  const before = editor.value.slice(0, start);
  const after = editor.value.slice(end);
  const needsSpace =
    before.length > 0 &&
    /[A-Za-z0-9_)]$/.test(before) &&
    /^[A-Za-z0-9_]/.test(snippet);
  const text = (needsSpace ? ' ' : '') + snippet;

  editor.value = before + text + after;
  const pos = start + text.length;
  editor.focus();
  editor.setSelectionRange(pos, pos);
  syncEditorView();
  scheduleDraftSave();

  if (window.innerWidth <= 820) setMobilePane('editor');
}

function scheduleDraftSave() {
  if (!state.current) return;
  $('draftIndicator').textContent = '编辑中';
  clearTimeout(state.draftTimer);
  const pid = state.current.id;
  state.draftTimer = setTimeout(() => {
    saveDraft(pid, $('sqlEditor').value);
    $('draftIndicator').textContent = '已保存';
  }, 300);
}

function handleEditorKeydown(e) {
  const editor = $('sqlEditor');
  const mod = e.metaKey || e.ctrlKey;

  if (mod && e.shiftKey && e.key === 'Enter') {
    e.preventDefault();
    onSubmit();
    return;
  }
  if (mod && e.key === 'Enter') {
    e.preventDefault();
    onRun();
    return;
  }
  if (e.altKey && e.shiftKey && (e.key === 'F' || e.key === 'f')) {
    e.preventDefault();
    onFormatSql();
    return;
  }
  if (e.key === 'Tab') {
    e.preventDefault();
    const start = editor.selectionStart;
    const end = editor.selectionEnd;
    const val = editor.value;
    if (start === end && !e.shiftKey) {
      editor.value = val.slice(0, start) + '  ' + val.slice(end);
      editor.setSelectionRange(start + 2, start + 2);
    } else {
      const lineStart = val.lastIndexOf('\n', start - 1) + 1;
      const selected = val.slice(lineStart, end);
      const lines = selected.split('\n');
      let deltaFirst = 0;
      let deltaTotal = 0;
      const updated = lines.map((line, idx) => {
        if (e.shiftKey) {
          const m = line.match(/^ {1,2}/);
          if (m) {
            if (idx === 0) deltaFirst = -m[0].length;
            deltaTotal -= m[0].length;
            return line.slice(m[0].length);
          }
          return line;
        }
        if (idx === 0) deltaFirst = 2;
        deltaTotal += 2;
        return '  ' + line;
      }).join('\n');
      editor.value = val.slice(0, lineStart) + updated + val.slice(end);
      editor.setSelectionRange(Math.max(lineStart, start + deltaFirst), Math.max(lineStart, end + deltaTotal));
    }
    syncEditorView();
    scheduleDraftSave();
  }
}

/* ==========================================================================
   Progress & Clean Single-Line Sidebar List
   ========================================================================== */

function computeStatusMap(submissions) {
  const map = new Map();
  for (const s of submissions || []) {
    if (!s?.problemId) continue;
    if (s.judgment?.passed) {
      map.set(s.problemId, 'passed');
    } else if (!map.has(s.problemId)) {
      map.set(s.problemId, 'attempted');
    }
  }
  state.statusMap = map;
}

function getProblemStatus(problemId) {
  return state.statusMap.get(problemId) || 'unstarted';
}

function renderMasteryStats() {
  const total = state.problems.length;
  let solved = 0;
  for (const p of state.problems) {
    if (getProblemStatus(p.id) === 'passed') solved++;
  }
  const pct = total ? Math.round((solved / total) * 100) : 0;
  $('solvedCount').textContent = String(solved);
  $('totalCount').textContent = String(total);
  $('masteryFill').style.width = `${pct}%`;
}

function getFilteredProblems() {
  const q = state.searchQuery.trim().toLowerCase();
  return state.problems.filter((p) => {
    if (state.filterDiff !== 'all' && p.difficulty !== state.filterDiff) return false;
    if (state.onlyTodo && getProblemStatus(p.id) === 'passed') return false;
    if (q) {
      const hay = `${p.order ?? ''} ${p.id} ${p.title} ${(p.tags || []).join(' ')} ${p.summary || ''}`.toLowerCase();
      if (!hay.includes(q)) return false;
    }
    return true;
  });
}

function statusGlyphHtml(st) {
  if (st === 'passed') {
    return `<span class="prob-check passed" title="已通过">
      <svg width="13" height="13" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.4" stroke-linecap="round" stroke-linejoin="round"><polyline points="20 6 9 17 4 12"></polyline></svg>
    </span>`;
  }
  if (st === 'attempted') {
    return `<span class="prob-check attempted" title="曾尝试">
      <svg width="8" height="8" viewBox="0 0 8 8" fill="currentColor"><circle cx="4" cy="4" r="3"></circle></svg>
    </span>`;
  }
  return `<span class="prob-check" title="未开始">
    <svg width="8" height="8" viewBox="0 0 8 8" fill="none" stroke="currentColor" stroke-width="1.3"><circle cx="4" cy="4" r="2.8"></circle></svg>
  </span>`;
}

function renderList() {
  renderMasteryStats();
  const listEl = $('problemList');
  const items = getFilteredProblems();

  if (!items.length) {
    listEl.innerHTML = '<div class="list-empty">没有符合条件的题目</div>';
    return;
  }

  listEl.innerHTML = items.map((p) => {
    const st = getProblemStatus(p.id);
    const active = state.current?.id === p.id;
    const numStr = String(p.order ?? '').padStart(2, '0');
    return `
      <button class="prob-item ${active ? 'active' : ''}" data-id="${esc(p.id)}" title="${esc(p.title)}">
        ${statusGlyphHtml(st)}
        <span class="prob-num">${esc(numStr)}</span>
        <span class="prob-title">${esc(p.title)}</span>
        <span class="prob-diff ${esc(p.difficulty)}">${esc(DIFF_SHORT[p.difficulty] || '')}</span>
      </button>
    `;
  }).join('');

  listEl.querySelectorAll('.prob-item').forEach((btn) => {
    btn.addEventListener('click', () => {
      openProblem(btn.dataset.id);
      if (isNarrowViewport()) {
        $('appShell').classList.remove('sidebar-open-mobile');
      }
    });
  });
}

function updateTopbarNavigation() {
  const p = state.current;
  if (!p) {
    $('topbarNum').textContent = '--';
    $('topbarTitle').textContent = '请选择题目';
    $('btnPrevProblem').disabled = true;
    $('btnNextProblem').disabled = true;
    return;
  }
  const numStr = String(p.order ?? '').padStart(2, '0');
  $('topbarNum').textContent = numStr;
  $('topbarTitle').textContent = p.title;

  const idx = state.problems.findIndex((item) => item.id === p.id);
  $('btnPrevProblem').disabled = idx <= 0;
  $('btnNextProblem').disabled = idx < 0 || idx >= state.problems.length - 1;
}

/* ==========================================================================
   Editorial Problem Pane
   ========================================================================== */

function renderLeftPane() {
  const body = $('problemPaneBody');
  const p = state.current;

  $('submissionTabCount').textContent = String(state.problemSubmissions.length);
  $('questionTabCount').textContent = String(state.problemQuestions.length);

  document.querySelectorAll('#leftTabs .tab-btn').forEach((btn) => {
    const active = btn.dataset.tab === state.leftTab;
    btn.classList.toggle('active', active);
    btn.setAttribute('aria-selected', String(active));
  });

  if (!p) {
    body.innerHTML = '<div class="empty-state">从左侧选择一道题目开始练习</div>';
    return;
  }

  if (state.leftTab === 'statement') {
    renderStatementTab(body, p);
  } else if (state.leftTab === 'submissions') {
    renderSubmissionsTab(body);
  } else {
    renderQuestionsTab(body);
  }
}

function renderStatementTab(container, p) {
  const numStr = String(p.order ?? '').padStart(2, '0');
  const st = getProblemStatus(p.id);
  const hintsArr = Array.isArray(p.hints) ? p.hints : (p.hints ? [p.hints] : []);
  const tables = parseSchemaNote(p.schemaNote, state.liveSchema);

  const schemaHtml = tables.length
    ? `
      <section class="schema-section">
        <div class="schema-header">
          <span class="schema-heading">数据表结构</span>
          <span class="schema-tip">点击表名或字段插入 SQL</span>
        </div>
        <div class="schema-list">
          ${tables.map((t) => `
            <div class="schema-row">
              <div class="schema-row-top">
                <button class="schema-table-link" type="button" data-insert-token="${esc(t.name)}" title="插入表名 ${esc(t.name)}">${esc(t.name)}</button>
                <button class="schema-preview-link" type="button" data-preview-table="${esc(t.name)}" title="预览 ${esc(t.name)} 表数据">预览 ↗</button>
              </div>
              <div class="schema-cols-line">
                ${t.columns.map((c) => `
                  <button class="col-token" type="button" data-insert-token="${esc(c.name)}" title="插入字段 ${esc(c.name)}${c.type ? ` (${c.type})` : ''}">${c.pk ? '<span class="col-pk-dot">★</span>' : ''}${esc(c.name)}</button>
                `).join('')}
              </div>
              ${t.comment ? `<div class="schema-note-line">${esc(t.comment)}</div>` : ''}
            </div>
          `).join('')}
        </div>
      </section>
    `
    : (p.schemaNote
      ? `<section class="schema-section"><div class="schema-header"><span class="schema-heading">数据表结构</span></div><div class="schema-raw-fallback">${esc(p.schemaNote)}</div></section>`
      : '');

  container.innerHTML = `
    <article class="article-wrap">
      <div class="problem-meta-line">
        <span class="meta-num">#${esc(numStr)}</span>
        <span class="meta-sep">·</span>
        <span class="meta-diff ${esc(p.difficulty)}">${esc(DIFF_LABEL[p.difficulty] || p.difficulty)}</span>
        ${p.requiresSqlServer ? '<span class="meta-sep">·</span><span class="meta-ss">需 SQL Server</span>' : ''}
        ${st === 'passed' ? '<span class="meta-sep">·</span><span class="meta-solved">已通过</span>' : ''}
      </div>

      <h1 class="problem-title">${esc(p.title)}</h1>

      ${(p.tags && p.tags.length)
        ? `<div class="problem-tags">${p.tags.map((t) => `<span class="topic-tag">${esc(t)}</span>`).join('')}</div>`
        : '<div style="height:16px"></div>'
      }

      ${p.requiresSqlServer ? `
        <div class="ss-notice">
          本题涉及真实 SQL Server 语义（如显式事务）。当前引擎：${esc(state.health?.backend === 'mssql' ? 'SQL Server（已连接）' : 'SQLite Mock（仅作预览）')}。
        </div>
      ` : ''}

      ${renderRichDescription(p.description, p.summary)}

      ${hintsArr.length ? `
        <details class="hints-disclosure">
          <summary>查看提示（${hintsArr.length}）</summary>
          <div class="hints-content">${esc(hintsArr.join('\n'))}</div>
        </details>
      ` : ''}

      ${schemaHtml}
    </article>
  `;

  container.querySelectorAll('[data-insert-token]').forEach((btn) => {
    btn.addEventListener('click', () => {
      insertAtCursor(btn.dataset.insertToken);
      showToast(`已插入 ${btn.dataset.insertToken}`, { duration: 1400 });
    });
  });

  container.querySelectorAll('[data-preview-table]').forEach((btn) => {
    btn.addEventListener('click', () => previewTableData(btn.dataset.previewTable));
  });
}

function renderSubmissionsTab(container) {
  const list = state.problemSubmissions;
  if (!list.length) {
    container.innerHTML = '<div class="empty-state">这道题还没有提交记录</div>';
    return;
  }

  container.innerHTML = `
    <div class="history-list">
      ${list.map((s, idx) => {
        const j = s.judgment || {};
        const cls = j.passed ? 'pass' : (j.needsSqlServer ? 'warn' : 'fail');
        const label = j.passed ? '通过' : (j.needsSqlServer ? '需 SQL Server' : '未通过');
        const reasonText = (j.passed && j.reason === '通过')
          ? ''
          : (j.reason || s.execution?.error || '');
        return `
          <article class="history-item">
            <div class="history-head">
              <span class="history-status ${cls}">${label}</span>
              <span class="history-meta">${esc(formatTime(s.createdAt))}</span>
            </div>
            ${reasonText ? `<div class="history-reason">${esc(reasonText)}</div>` : ''}
            <pre class="history-sql">${highlightSql(s.sql || '')}</pre>
            <div class="history-foot">
              <span>${esc(s.backend || '')}${s.execution?.rowCount !== undefined ? ` · ${s.execution.rowCount} 行` : ''}</span>
              <button class="ghost-action" type="button" data-load-sub="${idx}">载入编辑器</button>
            </div>
          </article>
        `;
      }).join('')}
    </div>
  `;

  container.querySelectorAll('[data-load-sub]').forEach((btn) => {
    btn.addEventListener('click', () => {
      const item = state.problemSubmissions[Number(btn.dataset.loadSub)];
      if (!item) return;
      setEditorValue(item.sql || '', { persist: true, focus: true });
      showToast('已载入该次提交的 SQL');
      if (window.innerWidth <= 820) setMobilePane('editor');
    });
  });
}

function renderQuestionsTab(container) {
  const list = state.problemQuestions;
  if (!list.length) {
    container.innerHTML = '<div class="empty-state">这道题还没有提问记录</div>';
    return;
  }

  container.innerHTML = `
    <div class="history-list">
      ${list.map((q) => `
        <article class="history-item">
          <div class="history-head">
            <span class="history-status">已发送给 Bot</span>
            <span class="history-meta">${esc(formatTime(q.createdAt))}</span>
          </div>
          <div class="question-body">${esc(q.question)}</div>
          ${q.latestSubmissionSql
            ? `<pre class="history-sql">${highlightSql(q.latestSubmissionSql)}</pre>`
            : '<div class="history-foot">未附带历史提交 SQL</div>'
          }
        </article>
      `).join('')}
    </div>
  `;
}

/* ==========================================================================
   Borderless Output Workbench & Data Grid
   ========================================================================== */

function renderDataGrid(columns, rows) {
  if (!columns?.length) return null;
  const safeRows = rows || [];
  const numCols = new Set();
  for (const c of columns) {
    const sample = safeRows.find((r) => r[c] !== null && r[c] !== undefined);
    if (sample && typeof sample[c] === 'number') numCols.add(c);
  }

  const thead = `<th class="col-idx">#</th>${columns.map((c) => `<th class="${numCols.has(c) ? 'is-num' : ''}">${esc(c)}</th>`).join('')}`;
  const tbody = safeRows.length
    ? safeRows.map((row, idx) => {
      const cells = columns.map((c) => {
        const val = row[c];
        if (val === null || val === undefined) {
          return `<td class="${numCols.has(c) ? 'is-num' : ''}" data-copy="NULL" title="NULL（点击复制）"><span class="null-val">NULL</span></td>`;
        }
        const text = String(val);
        return `<td class="${typeof val === 'number' || numCols.has(c) ? 'is-num' : ''}" data-copy="${esc(text)}" title="${esc(text)}（点击复制）">${esc(text)}</td>`;
      }).join('');
      return `<tr><td class="col-idx">${idx + 1}</td>${cells}</tr>`;
    }).join('')
    : `<tr><td colspan="${columns.length + 1}" style="text-align:center;color:var(--ink-3);padding:24px">返回 0 行结果</td></tr>`;

  return `
    <div class="grid-scroll">
      <table class="data-grid">
        <thead><tr>${thead}</tr></thead>
        <tbody>${tbody}</tbody>
      </table>
    </div>
  `;
}

function bindGridCellCopy(container) {
  container.querySelectorAll('td[data-copy]').forEach((td) => {
    td.addEventListener('click', async () => {
      const text = td.dataset.copy ?? '';
      try {
        await navigator.clipboard.writeText(text);
        showToast(`已复制：${text.length > 26 ? text.slice(0, 26) + '…' : text}`, { duration: 1500 });
      } catch {}
    });
  });
}

function getActiveTableDataset() {
  if (state.outputTab === 'preview' && state.lastPreview?.columns?.length) {
    return { columns: state.lastPreview.columns, rows: state.lastPreview.rows || [] };
  }
  if (state.outputTab === 'result' && state.lastResult?.columns?.length) {
    return { columns: state.lastResult.columns, rows: state.lastResult.rows || [] };
  }
  return null;
}

function renderOutput() {
  const body = $('outputBody');
  const rowBadge = $('resultRowBadge');
  const previewTab = $('tabTablePreview');
  const execMeta = $('execMeta');
  const btnMd = $('btnCopyMd');
  const btnCsv = $('btnCopyCsv');

  if (state.lastPreview) {
    previewTab.hidden = false;
    $('tabTablePreviewLabel').textContent = state.lastPreview.tableName;
  } else {
    previewTab.hidden = true;
    if (state.outputTab === 'preview') state.outputTab = 'result';
  }

  if (state.lastResult && Array.isArray(state.lastResult.columns) && state.lastResult.columns.length > 0) {
    rowBadge.hidden = false;
    rowBadge.textContent = String(state.lastResult.rows?.length ?? 0);
  } else {
    rowBadge.hidden = true;
  }

  document.querySelectorAll('#outputTabs .tab-btn').forEach((tab) => {
    const active = tab.dataset.out === state.outputTab;
    tab.classList.toggle('active', active);
    tab.setAttribute('aria-selected', String(active));
  });

  const dataset = getActiveTableDataset();
  btnMd.hidden = !dataset;
  btnCsv.hidden = !dataset;

  if (state.outputTab === 'preview' && state.lastPreview && !state.lastPreview.loading) {
    const rowsLen = state.lastPreview.rows?.length ?? 0;
    const ms = state.lastPreview.durationMs != null ? ` · ${state.lastPreview.durationMs}ms` : '';
    execMeta.textContent = state.lastPreview.error ? '失败' : `${rowsLen} 行${ms}`;
  } else if (state.lastResult && !state.lastResult.loading) {
    const parts = [];
    if (state.lastResult.kind === 'run') parts.push('预览成功');
    if (state.lastResult.durationMs != null) parts.push(`${state.lastResult.durationMs}ms`);
    execMeta.textContent = parts.join(' · ');
  } else {
    execMeta.textContent = '';
  }

  // Table Preview Tab — directly shows clean data grid with zero extra banners
  if (state.outputTab === 'preview') {
    const pv = state.lastPreview;
    if (!pv) {
      body.innerHTML = '<div class="output-empty"><p>点击数据表右侧「预览」查看表内容</p></div>';
      return;
    }
    if (pv.loading) {
      body.innerHTML = `<div class="output-empty"><p><span class="spinner"></span>正在读取 ${esc(pv.tableName)}…</p></div>`;
      return;
    }
    if (pv.error) {
      body.innerHTML = `<pre class="error-block">${esc(pv.error)}</pre>`;
      return;
    }
    body.innerHTML = renderDataGrid(pv.columns, pv.rows) || '<div class="dml-note">该表暂无数据。</div>';
    bindGridCellCopy(body);
    return;
  }

  // Execution Info Tab
  if (state.outputTab === 'info') {
    const r = state.lastResult;
    if (!r) {
      body.innerHTML = '<div class="output-empty"><p>运行或提交后在此查看执行详情</p></div>';
      return;
    }
    const rowsAff = Array.isArray(r.rowsAffected) ? r.rowsAffected.join(', ') : (r.rowsAffected ?? '—');
    body.innerHTML = `
      <div class="info-list">
        <div class="info-row"><span class="info-k">操作</span><span class="info-v">${esc(r.kindLabel || r.kind)}</span></div>
        <div class="info-row"><span class="info-k">引擎</span><span class="info-v">${esc(r.backend || state.health?.backend || '—')}</span></div>
        <div class="info-row"><span class="info-k">耗时</span><span class="info-v">${r.durationMs != null ? `${r.durationMs} ms` : '—'}</span></div>
        <div class="info-row"><span class="info-k">返回行数</span><span class="info-v">${r.rowCount ?? (r.rows?.length ?? 0)}</span></div>
        <div class="info-row"><span class="info-k">影响行数</span><span class="info-v">${esc(rowsAff)}</span></div>
        ${r.hookNote ? `<div class="info-row"><span class="info-k">Hook</span><span class="info-v">${esc(r.hookNote)}</span></div>` : ''}
        ${r.messages?.length ? `<div class="info-row"><span class="info-k">消息</span><span class="info-v">${esc(r.messages.join('\n'))}</span></div>` : ''}
        ${r.normalizedSql ? `<div class="info-row"><span class="info-k">SQLite 转换</span><span class="info-v">${esc(r.normalizedSql)}</span></div>` : ''}
      </div>
    `;
    return;
  }

  // Primary Result Tab
  const r = state.lastResult;
  if (!r) {
    body.innerHTML = `
      <div class="output-empty">
        <p>按 ⌘↵ 或点击「执行预览」查看查询结果</p>
        <span>也可以点击左侧数据表右侧的「预览」直接查看原始表数据</span>
      </div>
    `;
    return;
  }

  if (r.loading) {
    body.innerHTML = `<div class="output-empty"><p><span class="spinner"></span>${esc(r.loadingText || '执行中…')}</p></div>`;
    return;
  }

  if (r.kind === 'ask') {
    body.innerHTML = `
      <div class="verdict-strip pass">
        <div class="verdict-top">
          <span class="verdict-title">提问已发送</span>
          <span class="verdict-note">${esc(r.hookNote)}</span>
        </div>
        <div class="verdict-detail">${esc(r.note || '解答将由 Bot 在聊天中回复。')}</div>
      </div>
    `;
    return;
  }

  if (r.kind === 'error') {
    body.innerHTML = `
      <div class="verdict-strip fail">
        <div class="verdict-top">
          <span class="verdict-title">${esc(r.title || '执行失败')}</span>
        </div>
      </div>
      <pre class="error-block">${esc(r.error)}</pre>
    `;
    return;
  }

  if (r.kind === 'submit') {
    const j = r.judgment || {};
    const cls = j.passed ? 'pass' : (j.needsSqlServer ? 'warn' : 'fail');
    const titleText = j.passed ? '通过' : (j.needsSqlServer ? '需 SQL Server 环境' : '未通过');
    const grid = renderDataGrid(r.columns, r.rows);
    const reasonLine = (j.passed && j.reason === '通过') ? '结果集与期望完全一致' : (j.reason || '');

    let extraHtml = '';
    if (r.error) {
      extraHtml = `<pre class="error-block">${esc(r.error)}</pre>`;
    } else if (grid) {
      extraHtml = grid;
    } else {
      const msgs = r.messages?.length ? r.messages.join('；') : '语句已执行（无返回结果集，已按表状态判题）。';
      extraHtml = `<div class="dml-note">${esc(msgs)}</div>`;
    }

    body.innerHTML = `
      <div class="verdict-strip ${cls}">
        <div class="verdict-top">
          <span class="verdict-title">${titleText}</span>
          <span class="verdict-note">${esc(r.hookNote)}</span>
        </div>
        ${reasonLine ? `<div class="verdict-detail">${esc(reasonLine)}</div>` : ''}
      </div>
      ${extraHtml}
    `;
    bindGridCellCopy(body);
    return;
  }

  // kind === 'run' -> Straight into the clean Data Grid (status already shown in header)
  const grid = renderDataGrid(r.columns, r.rows);
  if (grid) {
    body.innerHTML = grid;
    bindGridCellCopy(body);
  } else {
    const msgs = (r.messages || []).filter(Boolean);
    body.innerHTML = `<div class="dml-note">${esc(msgs.length ? msgs.join('；') : '执行完成（无返回结果集；预览已自动隔离回滚，不修改原表）。')}</div>`;
  }
}

/* ==========================================================================
   Practice Actions (Run, Submit, Preview, Ask)
   ========================================================================== */

function setBusy(busy) {
  state.busy = busy;
  $('btnRun').disabled = busy;
  $('btnSubmit').disabled = busy;
  $('btnAskSend').disabled = busy;
}

async function onRun() {
  if (!state.current || state.busy) return;
  const sql = $('sqlEditor').value;
  if (!sql.trim()) {
    showToast('请先编写 SQL 语句');
    $('sqlEditor').focus();
    return;
  }

  setBusy(true);
  state.outputTab = 'result';
  state.lastResult = { loading: true, loadingText: '正在执行预览…' };
  renderOutput();

  const t0 = performance.now();
  try {
    const data = await api('/api/execute', {
      method: 'POST',
      body: JSON.stringify({ sql, problemId: state.current.id }),
    });
    const durationMs = Math.round(performance.now() - t0);
    if (!data.ok) {
      state.lastResult = {
        kind: 'error',
        kindLabel: '执行预览失败',
        title: 'SQL 执行失败',
        error: data.error || '未知错误',
        backend: data.backend,
        durationMs,
      };
    } else {
      state.lastResult = {
        kind: 'run',
        kindLabel: '执行预览',
        backend: data.backend,
        columns: data.columns || [],
        rows: data.rows || [],
        rowCount: data.rowCount ?? (data.rows?.length || 0),
        rowsAffected: data.rowsAffected,
        messages: data.messages || [],
        normalizedSql: data.normalizedSql || null,
        durationMs,
      };
    }
  } catch (err) {
    state.lastResult = {
      kind: 'error',
      kindLabel: '执行请求失败',
      title: '请求失败',
      error: err.message,
      durationMs: Math.round(performance.now() - t0),
    };
  } finally {
    setBusy(false);
    renderOutput();
  }
}

async function onSubmit() {
  if (!state.current || state.busy) return;
  const sql = $('sqlEditor').value;
  if (!sql.trim()) {
    showToast('请先编写 SQL 再提交判题');
    $('sqlEditor').focus();
    return;
  }

  setBusy(true);
  state.outputTab = 'result';
  state.lastResult = { loading: true, loadingText: '正在提交并判题…' };
  renderOutput();

  const t0 = performance.now();
  try {
    const data = await api('/api/submit', {
      method: 'POST',
      body: JSON.stringify({ sql, problemId: state.current.id }),
    });
    const durationMs = Math.round(performance.now() - t0);
    const sub = data.submission;
    const j = sub.judgment || {};
    const ex = sub.execution || {};
    const hookNote = data.hook?.sent
      ? 'Hook 已发送'
      : `已本地保存（Hook 未发送：${data.hook?.reason || '未配置'}）`;

    state.lastResult = {
      kind: 'submit',
      kindLabel: '提交判题',
      backend: sub.backend,
      judgment: j,
      error: ex.error || null,
      columns: ex.columns || [],
      rows: ex.rows || [],
      rowCount: ex.rowCount ?? (ex.rows?.length || 0),
      rowsAffected: ex.rowsAffected,
      messages: ex.messages || [],
      normalizedSql: ex.normalizedSql || null,
      hookNote,
      durationMs,
    };

    if (j.passed) {
      state.statusMap.set(state.current.id, 'passed');
      showToast('本题判题通过');
    } else if (!state.statusMap.has(state.current.id)) {
      state.statusMap.set(state.current.id, 'attempted');
    }
    state.problemSubmissions = [sub, ...state.problemSubmissions];
    renderList();
    renderLeftPane();
    maybeOpenGrokBot('submit');
  } catch (err) {
    state.lastResult = {
      kind: 'error',
      kindLabel: '提交失败',
      title: '提交失败',
      error: err.message,
      durationMs: Math.round(performance.now() - t0),
    };
  } finally {
    setBusy(false);
    renderOutput();
  }
}

async function previewTableData(tableName) {
  if (!tableName || !/^[A-Za-z_][A-Za-z0-9_]*$/.test(tableName)) return;

  state.outputTab = 'preview';
  state.lastPreview = { tableName, loading: true };
  renderOutput();

  if (window.innerWidth <= 820) setMobilePane('editor');

  const t0 = performance.now();
  try {
    const data = await api('/api/execute', {
      method: 'POST',
      body: JSON.stringify({
        sql: `SELECT * FROM ${tableName}`,
        problemId: state.current?.id,
      }),
    });
    const durationMs = Math.round(performance.now() - t0);
    if (!data.ok) {
      state.lastPreview = { tableName, error: data.error || '查询失败', durationMs };
    } else {
      state.lastPreview = {
        tableName,
        columns: data.columns || [],
        rows: data.rows || [],
        rowCount: data.rowCount ?? (data.rows?.length || 0),
        durationMs,
      };
    }
  } catch (err) {
    state.lastPreview = { tableName, error: err.message, durationMs: Math.round(performance.now() - t0) };
  }
  renderOutput();
}

function openAskDrawer() {
  if (!state.current) return;
  const p = state.current;
  const numStr = String(p.order ?? '').padStart(2, '0');
  $('askProblemName').textContent = `#${numStr} ${p.title}`;

  const latest = state.problemSubmissions[0];
  if (latest) {
    const status = latest.judgment?.passed ? '通过' : '未通过';
    $('askAttachmentInfo').textContent = `自动附带最近一次提交 SQL（${status} · ${formatTime(latest.createdAt)}）`;
  } else {
    $('askAttachmentInfo').textContent = '仅附带题干（暂无提交记录）';
  }

  $('askOverlay').hidden = false;
  setTimeout(() => $('askInput').focus(), 40);
}

function closeAskDrawer() {
  $('askOverlay').hidden = true;
}

async function onAskSend() {
  if (!state.current || state.busy) return;
  const question = $('askInput').value.trim();
  if (!question) {
    showToast('请先输入你的问题');
    $('askInput').focus();
    return;
  }

  setBusy(true);
  try {
    const data = await api('/api/ask', {
      method: 'POST',
      body: JSON.stringify({ problemId: state.current.id, question }),
    });
    const hookNote = data.hook?.sent
      ? 'Hook 已发送 (ask)'
      : `已本地保存（Hook 未发送：${data.hook?.reason || '未配置'}）`;

    state.outputTab = 'result';
    state.lastResult = {
      kind: 'ask',
      kindLabel: '提问',
      note: data.note,
      hookNote,
    };
    if (data.question) {
      state.problemQuestions = [data.question, ...state.problemQuestions];
      renderLeftPane();
    }
    $('askInput').value = '';
    closeAskDrawer();
    renderOutput();
    showToast('提问已发送，请到聊天查看 Bot 回复');
    maybeOpenGrokBot('ask');
  } catch (err) {
    showToast(`提问失败：${err.message}`, { duration: 3200 });
  } finally {
    setBusy(false);
  }
}

function onFormatSql() {
  const editor = $('sqlEditor');
  const before = editor.value;
  const formatted = formatSql(before);
  if (!formatted || formatted === before) {
    showToast('SQL 格式已整洁', { duration: 1500 });
    return;
  }
  setEditorValue(formatted, { persist: true, focus: true });
  showToast('已格式化 SQL', {
    actionLabel: '撤销',
    onAction: () => setEditorValue(before, { persist: true, focus: true }),
    duration: 3000,
  });
}

function onResetSql() {
  if (!state.current) return;
  const editor = $('sqlEditor');
  const prev = editor.value;
  const template = state.current.starterSql || '';
  if (prev === template) {
    showToast('当前已是初始模板', { duration: 1500 });
    return;
  }
  setEditorValue(template, { persist: true, focus: true });
  showToast('已重置为初始模板', {
    actionLabel: '撤销',
    onAction: () => setEditorValue(prev, { persist: true, focus: true }),
    duration: 3600,
  });
}

/* ==========================================================================
   Problem Loading
   ========================================================================== */

async function openProblem(id, { pushHash = true } = {}) {
  try {
    const [detailRes, subRes, askRes] = await Promise.all([
      api(`/api/problems/${encodeURIComponent(id)}`),
      api(`/api/submissions?problemId=${encodeURIComponent(id)}`).catch(() => ({ submissions: [] })),
      api(`/api/questions?problemId=${encodeURIComponent(id)}`).catch(() => ({ questions: [] })),
    ]);

    const problem = detailRes.problem;
    state.current = problem;
    state.problemSubmissions = subRes.submissions || [];
    state.problemQuestions = askRes.questions || [];
    state.lastResult = null;
    state.outputTab = 'result';

    if (pushHash && window.location.hash !== `#${problem.id}`) {
      history.replaceState(null, '', `#${problem.id}`);
    }

    const draft = loadDraft(problem.id, problem.starterSql || '');
    setEditorValue(draft, { persist: false, focus: false });
    $('draftIndicator').textContent = draft !== (problem.starterSql || '') ? '已恢复草稿' : '已保存';

    updateTopbarNavigation();
    renderList();
    renderLeftPane();
    renderOutput();
  } catch (err) {
    showToast(`加载题目失败：${err.message}`, { duration: 3200 });
  }
}

function stepProblem(delta) {
  if (!state.current || !state.problems.length) return;
  const idx = state.problems.findIndex((p) => p.id === state.current.id);
  const next = state.problems[idx + delta];
  if (next) openProblem(next.id);
}

/* ==========================================================================
   Health Status & Popover
   ========================================================================== */

function renderHealthPopover() {
  const h = state.health;
  const body = $('healthPopoverBody');
  if (!h) {
    body.innerHTML = '<div style="color:var(--ink-3)">检测中…</div>';
    return;
  }
  const cfg = h.config || {};
  body.innerHTML = `
    <div class="pop-row"><span class="pop-k">状态</span><span class="pop-v" style="color:${h.ok ? 'var(--ok)' : 'var(--err)'}">${h.ok ? '正常' : '异常'}</span></div>
    <div class="pop-row"><span class="pop-k">引擎</span><span class="pop-v">${esc(h.backend || '—')}</span></div>
    ${h.ping?.target ? `<div class="pop-row"><span class="pop-k">实例</span><span class="pop-v">${esc(h.ping.target)}</span></div>` : ''}
    ${cfg.practiceDatabase ? `<div class="pop-row"><span class="pop-k">数据库</span><span class="pop-v">${esc(cfg.practiceDatabase)}</span></div>` : ''}
    <div class="pop-row"><span class="pop-k">Submit Hook</span><span class="pop-v">${cfg.hooksConfigured?.submit ? '已配置' : '未配置'}</span></div>
    <div class="pop-row"><span class="pop-k">Ask Hook</span><span class="pop-v">${cfg.hooksConfigured?.ask ? '已配置' : '未配置'}</span></div>
    ${!h.ok && h.ping?.error ? `<pre class="error-block" style="margin:6px 0 0">${esc(h.ping.error)}</pre>` : ''}
  `;
}

async function refreshHealth() {
  const trigger = $('btnHealth');
  const text = $('healthText');
  try {
    const data = await api('/api/health');
    state.health = data;
    state.publicConfig = data.config || state.publicConfig;

    $('dialectBadge').textContent = data.backend === 'mssql' ? 'T-SQL' : 'SQLite';

    if (data.ok) {
      trigger.className = 'health-trigger ok';
      if (data.backend === 'mssql') {
        const dbName = data.config?.practiceDatabase || 'SQL Server';
        text.textContent = dbName;
      } else {
        text.textContent = 'SQLite Mock';
      }
    } else {
      trigger.className = 'health-trigger bad';
      text.textContent = '数据库异常';
    }
  } catch (err) {
    state.health = { ok: false, ping: { error: err.message } };
    trigger.className = 'health-trigger bad';
    text.textContent = '服务离线';
  }
  renderHealthPopover();
}

/* ==========================================================================
   Quick Jump Palette (Cmd+K)
   ========================================================================== */

function openPalette() {
  $('quickJumpOverlay').hidden = false;
  const input = $('paletteInput');
  input.value = '';
  state.paletteIndex = 0;
  renderPaletteList('');
  setTimeout(() => input.focus(), 20);
}

function closePalette() {
  $('quickJumpOverlay').hidden = true;
}

function renderPaletteList(query) {
  const q = query.trim().toLowerCase();
  const matches = state.problems.filter((p) => {
    if (!q) return true;
    const hay = `${p.order ?? ''} ${p.id} ${p.title} ${(p.tags || []).join(' ')} ${DIFF_LABEL[p.difficulty] || ''}`.toLowerCase();
    return hay.includes(q);
  });
  state.paletteMatches = matches;
  if (state.paletteIndex >= matches.length) state.paletteIndex = 0;

  const list = $('paletteList');
  if (!matches.length) {
    list.innerHTML = '<div class="list-empty">未找到匹配题目</div>';
    return;
  }

  list.innerHTML = matches.map((p, idx) => {
    const numStr = String(p.order ?? '').padStart(2, '0');
    const st = getProblemStatus(p.id);
    return `
      <button class="palette-item ${idx === state.paletteIndex ? 'selected' : ''}" data-pal-idx="${idx}" type="button">
        <div class="palette-item-left">
          ${statusGlyphHtml(st)}
          <span class="prob-num">${esc(numStr)}</span>
          <span class="palette-item-title">${esc(p.title)}</span>
        </div>
        <span class="prob-diff ${esc(p.difficulty)}">${esc(DIFF_LABEL[p.difficulty] || p.difficulty)}</span>
      </button>
    `;
  }).join('');

  list.querySelectorAll('.palette-item').forEach((btn) => {
    btn.addEventListener('click', () => {
      const target = state.paletteMatches[Number(btn.dataset.palIdx)];
      if (target) {
        closePalette();
        openProblem(target.id);
      }
    });
  });
}

/* ==========================================================================
   Resizable Splitters
   ========================================================================== */

function initSplitters() {
  const resizerH = $('resizerH');
  const problemPane = $('problemPane');
  const workbench = $('workbench');

  resizerH.addEventListener('mousedown', (e) => {
    e.preventDefault();
    resizerH.classList.add('dragging');
    const rect = workbench.getBoundingClientRect();
    const onMove = (ev) => {
      const pct = ((ev.clientX - rect.left) / rect.width) * 100;
      problemPane.style.width = `${Math.max(24, Math.min(72, pct))}%`;
    };
    const onUp = () => {
      resizerH.classList.remove('dragging');
      window.removeEventListener('mousemove', onMove);
      window.removeEventListener('mouseup', onUp);
    };
    window.addEventListener('mousemove', onMove);
    window.addEventListener('mouseup', onUp);
  });
  resizerH.addEventListener('dblclick', () => {
    problemPane.style.width = '45%';
  });

  const resizerV = $('resizerV');
  const editorSection = $('editorSection');
  const studioPane = $('studioPane');

  resizerV.addEventListener('mousedown', (e) => {
    e.preventDefault();
    resizerV.classList.add('dragging');
    const rect = studioPane.getBoundingClientRect();
    const onMove = (ev) => {
      const pct = ((ev.clientY - rect.top) / rect.height) * 100;
      editorSection.style.height = `${Math.max(28, Math.min(78, pct))}%`;
    };
    const onUp = () => {
      resizerV.classList.remove('dragging');
      window.removeEventListener('mousemove', onMove);
      window.removeEventListener('mouseup', onUp);
    };
    window.addEventListener('mousemove', onMove);
    window.addEventListener('mouseup', onUp);
  });
  resizerV.addEventListener('dblclick', () => {
    editorSection.style.height = '56%';
  });
}

/* ==========================================================================
   Events & Bootstrap
   ========================================================================== */

function bindEvents() {
  $('btnToggleSidebar').addEventListener('click', toggleSidebar);
  $('sidebarBackdrop').addEventListener('click', () => $('appShell').classList.remove('sidebar-open-mobile'));

  $('btnThemeToggle').addEventListener('click', () => {
    const cur = document.documentElement.getAttribute('data-theme');
    applyTheme(cur === 'dark' ? 'light' : 'dark');
  });

  document.querySelectorAll('#mobilePaneSwitch .seg-btn').forEach((btn) => {
    btn.addEventListener('click', () => setMobilePane(btn.dataset.pane));
  });

  $('btnPrevProblem').addEventListener('click', () => stepProblem(-1));
  $('btnNextProblem').addEventListener('click', () => stepProblem(1));
  $('btnOpenQuickJump').addEventListener('click', openPalette);

  $('btnHealth').addEventListener('click', (e) => {
    e.stopPropagation();
    const pop = $('healthPopover');
    pop.hidden = !pop.hidden;
    if (!pop.hidden) renderHealthPopover();
  });
  $('btnRefreshHealth').addEventListener('click', async () => {
    await refreshHealth();
    showToast('已刷新连接状态', { duration: 1400 });
  });
  document.addEventListener('click', (e) => {
    const pop = $('healthPopover');
    if (!pop.hidden && !pop.contains(e.target) && !$('btnHealth').contains(e.target)) {
      pop.hidden = true;
    }
  });

  $('searchInput').addEventListener('input', (e) => {
    state.searchQuery = e.target.value;
    renderList();
  });

  document.querySelectorAll('#diffFilters .filter-link').forEach((btn) => {
    btn.addEventListener('click', () => {
      document.querySelectorAll('#diffFilters .filter-link').forEach((b) => b.classList.remove('active'));
      btn.classList.add('active');
      state.filterDiff = btn.dataset.diff;
      renderList();
    });
  });

  $('btnToggleTodo').addEventListener('click', () => {
    state.onlyTodo = !state.onlyTodo;
    const btn = $('btnToggleTodo');
    btn.classList.toggle('active', state.onlyTodo);
    btn.setAttribute('aria-pressed', String(state.onlyTodo));
    renderList();
  });

  document.querySelectorAll('#leftTabs .tab-btn').forEach((btn) => {
    btn.addEventListener('click', () => {
      state.leftTab = btn.dataset.tab;
      renderLeftPane();
    });
  });

  document.querySelectorAll('#outputTabs .tab-btn').forEach((tab) => {
    tab.addEventListener('click', () => {
      state.outputTab = tab.dataset.out;
      renderOutput();
    });
  });

  $('btnCopyMd').addEventListener('click', async () => {
    const ds = getActiveTableDataset();
    if (!ds) return;
    try {
      await navigator.clipboard.writeText(toMarkdownTable(ds.columns, ds.rows));
      showToast('已复制为 Markdown');
    } catch {}
  });

  $('btnCopyCsv').addEventListener('click', async () => {
    const ds = getActiveTableDataset();
    if (!ds) return;
    try {
      await navigator.clipboard.writeText(toCsv(ds.columns, ds.rows));
      showToast('已复制为 CSV');
    } catch {}
  });

  const editor = $('sqlEditor');
  editor.addEventListener('input', () => {
    syncEditorView();
    scheduleDraftSave();
  });
  editor.addEventListener('scroll', syncEditorScroll);
  editor.addEventListener('keydown', handleEditorKeydown);

  $('btnFormatSql').addEventListener('click', onFormatSql);
  $('btnResetSql').addEventListener('click', onResetSql);
  $('btnRun').addEventListener('click', onRun);
  $('btnSubmit').addEventListener('click', onSubmit);

  $('btnOpenAsk').addEventListener('click', openAskDrawer);
  $('btnCloseAsk').addEventListener('click', closeAskDrawer);
  $('btnCancelAsk').addEventListener('click', closeAskDrawer);
  $('askOverlay').addEventListener('click', (e) => {
    if (e.target === $('askOverlay')) closeAskDrawer();
  });
  $('btnAskSend').addEventListener('click', onAskSend);
  $('askInput').addEventListener('keydown', (e) => {
    if ((e.metaKey || e.ctrlKey) && e.key === 'Enter') {
      e.preventDefault();
      onAskSend();
    }
  });
  document.querySelectorAll('.prompt-link').forEach((btn) => {
    btn.addEventListener('click', () => {
      const input = $('askInput');
      input.value = btn.dataset.prompt || '';
      input.focus();
    });
  });

  $('quickJumpOverlay').addEventListener('click', (e) => {
    if (e.target === $('quickJumpOverlay')) closePalette();
  });
  $('paletteInput').addEventListener('input', (e) => {
    state.paletteIndex = 0;
    renderPaletteList(e.target.value);
  });
  $('paletteInput').addEventListener('keydown', (e) => {
    const len = state.paletteMatches.length;
    if (e.key === 'ArrowDown' && len) {
      e.preventDefault();
      state.paletteIndex = (state.paletteIndex + 1) % len;
      renderPaletteList($('paletteInput').value);
    } else if (e.key === 'ArrowUp' && len) {
      e.preventDefault();
      state.paletteIndex = (state.paletteIndex - 1 + len) % len;
      renderPaletteList($('paletteInput').value);
    } else if (e.key === 'Enter' && len) {
      e.preventDefault();
      const target = state.paletteMatches[state.paletteIndex];
      if (target) {
        closePalette();
        openProblem(target.id);
      }
    }
  });

  document.addEventListener('keydown', (e) => {
    const mod = e.metaKey || e.ctrlKey;
    if (mod && (e.key === 'k' || e.key === 'K')) {
      e.preventDefault();
      if ($('quickJumpOverlay').hidden) openPalette();
      else closePalette();
      return;
    }
    if (e.key === 'Escape') {
      if (!$('quickJumpOverlay').hidden) closePalette();
      else if (!$('askOverlay').hidden) closeAskDrawer();
      else if (!$('healthPopover').hidden) $('healthPopover').hidden = true;
      return;
    }
    const tag = document.activeElement?.tagName;
    if (e.key === '[' && tag !== 'INPUT' && tag !== 'TEXTAREA' && tag !== 'SELECT') {
      e.preventDefault();
      toggleSidebar();
    }
  });

  window.addEventListener('hashchange', () => {
    const hashId = window.location.hash.replace(/^#/, '');
    if (hashId && state.current?.id !== hashId && state.problems.some((p) => p.id === hashId)) {
      openProblem(hashId, { pushHash: false });
    }
  });
}

async function boot() {
  initTheme();
  setMobilePane('problem');

  try {
    if (!isNarrowViewport() && localStorage.getItem(STORAGE.sidebarCollapsed) === '1') {
      $('appShell').classList.add('sidebar-collapsed');
    }
  } catch {}

  bindEvents();
  initSplitters();
  syncEditorView();

  const [, problemsRes, subsRes, schemaRes] = await Promise.all([
    refreshHealth(),
    api('/api/problems'),
    api('/api/submissions').catch(() => ({ submissions: [] })),
    api('/api/schema').catch(() => ({ tables: {} })),
  ]);

  state.problems = problemsRes.problems || [];
  state.liveSchema = schemaRes.tables || {};
  computeStatusMap(subsRes.submissions || []);
  renderList();

  const hashId = window.location.hash.replace(/^#/, '');
  const initial = state.problems.find((p) => p.id === hashId) || state.problems[0];
  if (initial) {
    await openProblem(initial.id, { pushHash: true });
  }

  setInterval(refreshHealth, 15000);
}

boot().catch((err) => {
  $('problemPaneBody').innerHTML = `<div class="empty-state">启动失败：${esc(err.message)}</div>`;
});
