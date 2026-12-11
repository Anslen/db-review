/**
 * 把常见 T-SQL 子集尽量转成 SQLite 可执行的语句。
 * 仅用于本地模拟；真实 SQL Server 路径不做改写。
 */
export function normalizeForSqlite(sql) {
  let s = String(sql || '');

  // 去掉批次分隔符与常见会话设置
  s = s.replace(/^\s*GO\s*$/gim, '');
  s = s.replace(/^\s*USE\s+\w+\s*;?\s*$/gim, '');
  s = s.replace(/^\s*SET\s+NOCOUNT\s+ON\s*;?\s*$/gim, '');
  s = s.replace(/^\s*SET\s+ANSI_NULLS\s+ON\s*;?\s*$/gim, '');
  s = s.replace(/^\s*SET\s+QUOTED_IDENTIFIER\s+ON\s*;?\s*$/gim, '');
  s = s.replace(/^\s*PRINT\s+N?'[^']*'\s*;?\s*$/gim, '');

  // schema 前缀
  s = s.replace(/\bdbo\./gi, '');

  // 类型与函数
  s = s.replace(/\bNVARCHAR\s*\(\s*\d+\s*\)/gi, 'TEXT');
  s = s.replace(/\bVARCHAR\s*\(\s*\d+\s*\)/gi, 'TEXT');
  s = s.replace(/\bCHAR\s*\(\s*\d+\s*\)/gi, 'TEXT');
  s = s.replace(/\bNCHAR\s*\(\s*\d+\s*\)/gi, 'TEXT');
  s = s.replace(/\bDATETIME2?\b/gi, 'TEXT');
  s = s.replace(/\bGETDATE\s*\(\s*\)/gi, "datetime('now')");
  s = s.replace(/\bSYSDATETIME\s*\(\s*\)/gi, "datetime('now')");
  s = s.replace(/\bLEN\s*\(/gi, 'LENGTH(');
  s = s.replace(/\bISNULL\s*\(/gi, 'IFNULL(');
  s = s.replace(/\bNEWID\s*\(\s*\)/gi, "lower(hex(randomblob(16)))");

  // TOP n -> LIMIT n（简单情况）
  s = s.replace(/SELECT\s+TOP\s+(\d+)\s+/gi, 'SELECT ');
  // 若原有 TOP，在语句末追加 LIMIT（粗略）
  const topMatch = String(sql || '').match(/SELECT\s+TOP\s+(\d+)\s+/i);
  if (topMatch && !/\bLIMIT\b/i.test(s)) {
    s = s.replace(/;?\s*$/, ` LIMIT ${topMatch[1]};`);
  }

  // IDENTITY / 自增粗略处理
  s = s.replace(/\bINT\s+IDENTITY\s*\(\s*\d+\s*,\s*\d+\s*\)/gi, 'INTEGER');
  s = s.replace(/\bIDENTITY\s*\(\s*\d+\s*,\s*\d+\s*\)/gi, '');

  // BIT
  s = s.replace(/\bBIT\b/gi, 'INTEGER');

  // 去掉方括号
  s = s.replace(/\[([^\]]+)\]/g, '$1');

  return s.trim();
}

export function splitStatements(sql) {
  const text = String(sql || '');
  const parts = [];
  let buf = '';
  let inSingle = false;
  for (let i = 0; i < text.length; i++) {
    const ch = text[i];
    if (ch === "'" ) {
      buf += ch;
      if (inSingle && text[i + 1] === "'") {
        buf += text[++i];
      } else {
        inSingle = !inSingle;
      }
      continue;
    }
    if (!inSingle && ch === ';') {
      const stmt = buf.trim();
      if (stmt) parts.push(stmt);
      buf = '';
      continue;
    }
    buf += ch;
  }
  const last = buf.trim();
  if (last) parts.push(last);
  return parts;
}

/** 粗略拦截危险跨库操作 */
export function assertSafeSql(sql, practiceDatabase) {
  const upper = String(sql || '').toUpperCase();
  const forbidden = [
    /DROP\s+DATABASE\b/,
    /ALTER\s+DATABASE\b/,
    /CREATE\s+DATABASE\b/,
    /BACKUP\s+DATABASE\b/,
    /RESTORE\s+DATABASE\b/,
    /SHUTDOWN\b/,
    /XP_CMDSHELL\b/,
    /OPENROWSET\b/,
    /OPENDATASOURCE\b/,
  ];
  for (const re of forbidden) {
    if (re.test(upper)) {
      throw new Error(`出于安全限制，不允许执行此类语句：${re}`);
    }
  }
  // 禁止显式切换到非练习库
  const useMatch = String(sql || '').match(/\bUSE\s+([A-Za-z0-9_\[\]]+)/i);
  if (useMatch) {
    const db = useMatch[1].replace(/[\[\]]/g, '');
    if (db.toLowerCase() !== String(practiceDatabase).toLowerCase() && db.toLowerCase() !== 'schoolpractice') {
      throw new Error(`只允许使用练习库 ${practiceDatabase}，拒绝 USE ${db}`);
    }
  }
}
