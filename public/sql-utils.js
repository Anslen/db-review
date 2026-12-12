export function esc(value) {
  return String(value ?? '').replace(/[&<>"']/g, (ch) => ({
    '&': '&amp;',
    '<': '&lt;',
    '>': '&gt;',
    '"': '&quot;',
    "'": '&#39;',
  })[ch]);
}

const SQL_KEYWORDS = new Set([
  'SELECT', 'FROM', 'WHERE', 'JOIN', 'INNER', 'LEFT', 'RIGHT', 'FULL', 'OUTER', 'CROSS', 'ON',
  'GROUP', 'BY', 'HAVING', 'ORDER', 'ASC', 'DESC', 'DISTINCT', 'TOP', 'LIMIT', 'OFFSET', 'FETCH', 'NEXT', 'ROWS', 'ONLY',
  'AS', 'AND', 'OR', 'NOT', 'IN', 'EXISTS', 'BETWEEN', 'LIKE', 'IS', 'NULL', 'TRUE', 'FALSE',
  'CASE', 'WHEN', 'THEN', 'ELSE', 'END', 'UNION', 'INTERSECT', 'EXCEPT', 'ALL', 'ANY', 'SOME',
  'INSERT', 'INTO', 'VALUES', 'UPDATE', 'SET', 'DELETE', 'MERGE', 'OUTPUT',
  'CREATE', 'ALTER', 'DROP', 'TRUNCATE', 'TABLE', 'VIEW', 'INDEX', 'TRIGGER', 'PROCEDURE', 'PROC', 'FUNCTION', 'DATABASE', 'USE',
  'BEGIN', 'TRAN', 'TRANSACTION', 'COMMIT', 'ROLLBACK', 'SAVE', 'TRY', 'CATCH', 'THROW', 'RAISERROR',
  'DECLARE', 'EXEC', 'EXECUTE', 'RETURN', 'IF', 'WHILE', 'WITH', 'OVER', 'PARTITION',
  'PRIMARY', 'FOREIGN', 'KEY', 'REFERENCES', 'CONSTRAINT', 'CHECK', 'DEFAULT', 'UNIQUE', 'IDENTITY',
]);

const SQL_FUNCTIONS = new Set([
  'COUNT', 'SUM', 'AVG', 'MIN', 'MAX', 'COALESCE', 'ISNULL', 'NULLIF',
  'CAST', 'CONVERT', 'ROUND', 'CEILING', 'FLOOR', 'ABS',
  'UPPER', 'LOWER', 'LEN', 'LENGTH', 'LTRIM', 'RTRIM', 'TRIM', 'SUBSTRING', 'CONCAT', 'REPLACE',
  'GETDATE', 'CURRENT_TIMESTAMP', 'YEAR', 'MONTH', 'DAY', 'DATEDIFF', 'DATEADD',
  'ROW_NUMBER', 'RANK', 'DENSE_RANK', 'NTILE', 'LAG', 'LEAD',
]);

/**
 * Tokenize & highlight SQL for an aligned <pre> overlay.
 * Preserves exact characters & line breaks so caret alignment stays 1:1.
 */
export function highlightSql(source) {
  const text = String(source ?? '');
  if (!text) return '';

  const tokenRe = /(--[^\n]*|\/\*[\s\S]*?\*\/|N?'(?:''|[^'])*'|\b\d+(?:\.\d+)?\b|\b[A-Za-z_][A-Za-z0-9_]*\b|[=<>!]+|[(),;.*+\-/])/g;
  let out = '';
  let lastIndex = 0;
  let match;

  while ((match = tokenRe.exec(text)) !== null) {
    if (match.index > lastIndex) {
      out += esc(text.slice(lastIndex, match.index));
    }
    const tok = match[0];
    if (tok.startsWith('--') || tok.startsWith('/*')) {
      out += `<span class="tok-cmt">${esc(tok)}</span>`;
    } else if (tok.startsWith("'") || tok.startsWith("N'")) {
      out += `<span class="tok-str">${esc(tok)}</span>`;
    } else if (/^\d/.test(tok)) {
      out += `<span class="tok-num">${esc(tok)}</span>`;
    } else if (/^[A-Za-z_]/.test(tok)) {
      const upper = tok.toUpperCase();
      if (SQL_KEYWORDS.has(upper)) {
        out += `<span class="tok-kw">${esc(tok)}</span>`;
      } else if (SQL_FUNCTIONS.has(upper)) {
        out += `<span class="tok-fn">${esc(tok)}</span>`;
      } else {
        out += esc(tok);
      }
    } else {
      out += `<span class="tok-op">${esc(tok)}</span>`;
    }
    lastIndex = tokenRe.lastIndex;
  }

  if (lastIndex < text.length) {
    out += esc(text.slice(lastIndex));
  }
  // Ensure trailing newline renders a visible final line in <pre>
  if (text.endsWith('\n')) {
    out += ' ';
  }
  return out;
}

/**
 * Lightweight, safe SQL formatter that preserves string literals & comments.
 */
export function formatSql(raw) {
  const input = String(raw ?? '').trim();
  if (!input) return '';

  // Mask strings and comments so formatting never alters them
  const stash = [];
  const masked = input.replace(/(--[^\n]*|\/\*[\s\S]*?\*\/|N?'(?:''|[^'])*')/g, (m) => {
    const key = `__SQL_MASK_${stash.length}__`;
    stash.push(m);
    return key;
  });

  // Normalize whitespace & uppercase keywords
  let s = masked
    .replace(/\r\n/g, '\n')
    .replace(/[ \t]+/g, ' ')
    .replace(/\s*\n\s*/g, ' ')
    .replace(/\b[A-Za-z_][A-Za-z0-9_]*\b/g, (w) => {
      const u = w.toUpperCase();
      if (SQL_KEYWORDS.has(u) || SQL_FUNCTIONS.has(u)) return u;
      return w;
    });

  // Insert clean newlines before major top-level clauses
  const clauses = [
    'LEFT OUTER JOIN',
    'RIGHT OUTER JOIN',
    'FULL OUTER JOIN',
    'INNER JOIN',
    'LEFT JOIN',
    'RIGHT JOIN',
    'FULL JOIN',
    'CROSS JOIN',
    'GROUP BY',
    'ORDER BY',
    'UNION ALL',
    'UNION',
    'FROM',
    'WHERE',
    'HAVING',
    'VALUES',
    'SET',
    'JOIN',
  ];

  // Track parenthesis depth so subqueries stay readable without breaking
  let result = '';
  let depth = 0;
  let i = 0;
  while (i < s.length) {
    if (s[i] === '(') {
      depth++;
      result += '(';
      i++;
      continue;
    }
    if (s[i] === ')') {
      depth = Math.max(0, depth - 1);
      result += ')';
      i++;
      continue;
    }
    if (s[i] === ';') {
      result += ';\n';
      i++;
      while (i < s.length && s[i] === ' ') i++;
      continue;
    }

    if (depth === 0) {
      let matchedClause = null;
      for (const cl of clauses) {
        if (s.slice(i, i + cl.length) === cl) {
          const prevOk = i === 0 || /[\s(]/.test(s[i - 1]);
          const nextCh = s[i + cl.length];
          const nextOk = !nextCh || /[\s(;]/.test(nextCh);
          if (prevOk && nextOk) {
            matchedClause = cl;
            break;
          }
        }
      }
      if (matchedClause) {
        if (result.trim().length > 0 && !result.endsWith('\n')) {
          result = result.trimEnd() + '\n';
        }
        result += matchedClause;
        i += matchedClause.length;
        continue;
      }
    }
    result += s[i];
    i++;
  }

  // Restore masked literals & comments
  result = result.replace(/__SQL_MASK_(\d+)__/g, (_m, idx) => stash[Number(idx)] ?? '');

  return result
    .split('\n')
    .map((line) => line.trimEnd())
    .join('\n')
    .trim();
}

/**
 * Parse problem.schemaNote + optional /api/schema metadata into structured table definitions.
 */
export function parseSchemaNote(schemaNote, liveSchemaTables = {}) {
  const parsed = [];
  const seen = new Set();

  if (schemaNote) {
    const lines = String(schemaNote).split(/\r?\n/);
    for (const rawLine of lines) {
      const line = rawLine.trim();
      if (!line) continue;
      const m = line.match(/^([A-Za-z_][A-Za-z0-9_]*)\s*\(([^)]+)\)(?:\s*--\s*(.*))?$/);
      if (!m) continue;
      const tableName = m[1];
      const rawCols = m[2].split(',').map((c) => c.trim()).filter(Boolean);
      const comment = (m[3] || '').trim();
      const liveMeta = liveSchemaTables?.[tableName] || [];
      const liveByName = new Map(liveMeta.map((c) => [c.name.toLowerCase(), c]));

      const columns = rawCols.map((colName) => {
        const meta = liveByName.get(colName.toLowerCase());
        return {
          name: colName,
          type: meta?.type || '',
          pk: Boolean(meta?.pk),
          notnull: Boolean(meta?.notnull),
        };
      });
      seen.add(tableName.toLowerCase());
      parsed.push({ name: tableName, columns, comment });
    }
  }

  // If schemaNote didn't parse or live schema has extra tables, include them
  if (parsed.length === 0 && liveSchemaTables && typeof liveSchemaTables === 'object') {
    for (const [tableName, cols] of Object.entries(liveSchemaTables)) {
      if (seen.has(tableName.toLowerCase())) continue;
      parsed.push({
        name: tableName,
        columns: (cols || []).map((c) => ({
          name: c.name,
          type: c.type || '',
          pk: Boolean(c.pk),
          notnull: Boolean(c.notnull),
        })),
        comment: '',
      });
    }
  }

  return parsed;
}

/**
 * Format inline SQL keywords / identifiers inside Chinese problem explanations.
 */
function formatInlineText(text) {
  const escaped = esc(text);
  // Highlight single-quoted literals like 'CS', 'Database', 'T02' and SQL terms / identifiers
  return escaped.replace(
    /(&#39;[^&#]+&#39;|\b(?:SELECT|FROM|WHERE|JOIN|INNER JOIN|LEFT JOIN|GROUP BY|HAVING|ORDER BY|DISTINCT|IS NULL|IS NOT NULL|NOT EXISTS|EXISTS|NOT IN|BETWEEN|TOP|INSERT|INTO|VALUES|UPDATE|SET|DELETE|BEGIN TRANSACTION|BEGIN TRAN|COMMIT|ROLLBACK|COUNT|AVG|MAX|MIN|SUM|NULL|students|teachers|courses|choices|sid|sname|gender|grade|major|tid|tname|salary|title|cid|cname|hour|score)\b)/g,
    '<code class="inline-code">$1</code>'
  );
}

/**
 * Render problem description into structured editorial blocks:
 * - Objective callout card if a paragraph starts with "目标："
 * - Clean explanation paragraphs with highlighted lead-in labels
 */
export function renderRichDescription(description, summary) {
  const raw = String(description || summary || '').trim();
  if (!raw) return '<p class="desc-empty">暂无题目描述。</p>';

  const blocks = raw.split(/\n{2,}/).map((b) => b.trim()).filter(Boolean);
  let objectiveHtml = '';
  const bodyParts = [];

  for (const block of blocks) {
    if (!objectiveHtml && /^目标[：:]/.test(block)) {
      const content = block.replace(/^目标[：:]\s*/, '');
      objectiveHtml = `
        <div class="objective-block">
          <div class="objective-text">${formatInlineText(content).replace(/\n/g, '<br />')}</div>
        </div>
      `;
      continue;
    }

    const lines = block.split('\n').map((line) => {
      const labelMatch = line.match(/^(何时用[^：:]*[：:]|SQL Server 写法[：:]|提示[：:]|注意[：:])\s*(.*)$/);
      if (labelMatch) {
        return `<span class="desc-note-label">${esc(labelMatch[1])}</span> ${formatInlineText(labelMatch[2])}`;
      }
      return formatInlineText(line);
    });
    bodyParts.push(`<p>${lines.join('<br />')}</p>`);
  }

  return `${objectiveHtml}<div class="desc-body">${bodyParts.join('')}</div>`;
}

/**
 * Convert query result into a Markdown table string.
 */
export function toMarkdownTable(columns, rows) {
  if (!columns?.length) return '';
  const clean = (v) => (v === null || v === undefined ? 'NULL' : String(v).replace(/\|/g, '\\|').replace(/\r?\n/g, ' '));
  const head = `| ${columns.map(clean).join(' | ')} |`;
  const sep = `| ${columns.map(() => '---').join(' | ')} |`;
  const body = (rows || []).map((r) => `| ${columns.map((c) => clean(r[c])).join(' | ')} |`);
  return [head, sep, ...body].join('\n');
}

/**
 * Convert query result into CSV string.
 */
export function toCsv(columns, rows) {
  if (!columns?.length) return '';
  const cell = (v) => {
    if (v === null || v === undefined) return '';
    const s = String(v);
    if (/[",\r\n]/.test(s)) return `"${s.replace(/"/g, '""')}"`;
    return s;
  };
  const lines = [columns.map(cell).join(',')];
  for (const r of rows || []) {
    lines.push(columns.map((c) => cell(r[c])).join(','));
  }
  return lines.join('\n');
}

/**
 * Format ISO timestamp into clean Chinese relative / local string.
 */
export function formatTime(iso) {
  if (!iso) return '';
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return String(iso);
  const diffSec = Math.floor((Date.now() - d.getTime()) / 1000);
  if (diffSec >= 0 && diffSec < 45) return '刚刚';
  if (diffSec >= 45 && diffSec < 3600) return `${Math.floor(diffSec / 60)} 分钟前`;
  const pad = (n) => String(n).padStart(2, '0');
  return `${pad(d.getMonth() + 1)}-${pad(d.getDate())} ${pad(d.getHours())}:${pad(d.getMinutes())}`;
}
