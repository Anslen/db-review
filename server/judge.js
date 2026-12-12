function normalizeCell(v) {
  if (v === null || v === undefined) return null;
  if (typeof v === 'number') return Number.isInteger(v) ? v : Math.round(v * 1000) / 1000;
  if (typeof v === 'boolean') return v ? 1 : 0;
  return String(v).replace(/\s+$/g, '').trim();
}

function rowKey(row, columns) {
  return columns.map((c) => JSON.stringify(normalizeCell(row[c]))).join('|');
}

function sortRows(rows, columns) {
  return [...rows].sort((a, b) => rowKey(a, columns).localeCompare(rowKey(b, columns)));
}

function alignColumns(rows, expectedColumns) {
  return rows.map((r) => {
    const out = {};
    for (const c of expectedColumns) {
      const found = Object.keys(r).find((k) => k.toLowerCase() === c.toLowerCase());
      out[c] = found ? r[found] : undefined;
    }
    return out;
  });
}

export function compareResultSets(actual, expected, { ignoreOrder = true } = {}) {
  if (!expected) {
    return { pass: false, reason: '题目缺少 expected 结果集' };
  }
  const expCols = expected.columns || (expected.rows?.[0] ? Object.keys(expected.rows[0]) : []);
  const actColsRaw = actual.columns || (actual.rows?.[0] ? Object.keys(actual.rows[0]) : []);

  if (expCols.length !== actColsRaw.length) {
    return {
      pass: false,
      reason: `列数不一致：期望 ${expCols.length}，实际 ${actColsRaw.length}`,
      expectedColumns: expCols,
      actualColumns: actColsRaw,
    };
  }

  let mappedActualRows = alignColumns(actual.rows || [], expCols);
  let mappedExpectedRows = (expected.rows || []).map((r) => {
    const out = {};
    for (const c of expCols) {
      const found = Object.keys(r).find((k) => k.toLowerCase() === c.toLowerCase());
      out[c] = found ? r[found] : r[c];
    }
    return out;
  });

  if (ignoreOrder) {
    mappedActualRows = sortRows(mappedActualRows, expCols);
    mappedExpectedRows = sortRows(mappedExpectedRows, expCols);
  }

  if (mappedActualRows.length !== mappedExpectedRows.length) {
    return {
      pass: false,
      reason: `行数不一致：期望 ${mappedExpectedRows.length}，实际 ${mappedActualRows.length}`,
    };
  }

  for (let i = 0; i < mappedExpectedRows.length; i++) {
    for (const c of expCols) {
      const a = normalizeCell(mappedActualRows[i][c]);
      const e = normalizeCell(mappedExpectedRows[i][c]);
      if (a !== e) {
        return {
          pass: false,
          reason: `第 ${i + 1} 行列 ${c} 不匹配：期望 ${JSON.stringify(e)}，实际 ${JSON.stringify(a)}`,
        };
      }
    }
  }
  return { pass: true, reason: '结果集一致' };
}

export function compareTableState(actualState, expectedState) {
  if (!expectedState) return { pass: true, reason: '无表状态检查' };
  for (const [table, rows] of Object.entries(expectedState)) {
    const actualRows = actualState?.[table];
    if (!actualRows) {
      return { pass: false, reason: `缺少表 ${table} 的快照` };
    }
    const cols = rows[0] ? Object.keys(rows[0]) : [];
    const cmp = compareResultSets(
      { columns: cols, rows: actualRows },
      { columns: cols, rows },
      { ignoreOrder: true }
    );
    if (!cmp.pass) {
      return { pass: false, reason: `表 ${table}: ${cmp.reason}` };
    }
  }
  return { pass: true, reason: '表状态一致' };
}

export function judgeSubmission(problem, execResult) {
  if (!execResult?.ok) {
    return {
      passed: false,
      reason: `执行失败：${execResult?.error || '未知错误'}`,
    };
  }

  if (problem.requiresSqlServer && execResult.backend === 'mock') {
    return {
      passed: false,
      reason: '本题需要真实 SQL Server（事务/触发器/存储过程等），当前为 mock 后端，不做通过判定',
      needsSqlServer: true,
    };
  }

  const checks = problem.judge || {};
  if (checks.type === 'manual' || (checks.type === 'sqlserver-only' && execResult.backend !== 'mssql')) {
    return {
      passed: false,
      reason: '本题需人工或 SQL Server 环境验收，自动判题跳过通过',
      needsSqlServer: true,
    };
  }

  if (checks.type === 'sqlserver-only' && checks.requireTransaction) {
    const sqlText = String(execResult.submittedSql || '');
    const hasBegin = /\bBEGIN\s+(TRAN|TRANSACTION)\b/i.test(sqlText);
    const hasCommit = /\bCOMMIT\b/i.test(sqlText);
    if (!hasBegin || !hasCommit) {
      return {
        passed: false,
        reason: '需要用 BEGIN TRANSACTION 开始事务，并用 COMMIT 提交',
      };
    }
  }

  if (checks.expected) {
    const cmp = compareResultSets(execResult, checks.expected, {
      ignoreOrder: checks.ignoreOrder !== false,
    });
    if (!cmp.pass) return { passed: false, reason: cmp.reason };
  }

  if (checks.expectedTableState) {
    const cmp = compareTableState(execResult.tableState || {}, checks.expectedTableState);
    if (!cmp.pass) return { passed: false, reason: cmp.reason };
  }

  if (!checks.expected && !checks.expectedTableState) {
    return { passed: false, reason: '题目未配置可自动比较的 expected / expectedTableState' };
  }

  return { passed: true, reason: '通过' };
}
