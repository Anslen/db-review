import sql from 'mssql';
import { config } from '../config.js';
import { assertSafeSql } from './sql-normalize.js';

let pool = null;
let lastError = null;

function buildConfig() {
  return {
    server: config.mssql.host,
    port: config.mssql.port,
    database: config.mssql.database,
    user: config.mssql.user,
    password: config.mssql.password,
    options: {
      encrypt: config.mssql.options.encrypt,
      trustServerCertificate: config.mssql.options.trustServerCertificate,
      enableArithAbort: true,
    },
    connectionTimeout: 5000,
    requestTimeout: 15000,
    pool: { max: 5, min: 0, idleTimeoutMillis: 10000 },
  };
}

export async function getMssqlPool() {
  if (pool) return pool;
  try {
    pool = await sql.connect(buildConfig());
    lastError = null;
    return pool;
  } catch (err) {
    pool = null;
    lastError = err;
    const msg = [
      '无法连接 SQL Server。',
      `目标 ${config.mssql.host}:${config.mssql.port} / 库 ${config.mssql.database}`,
      err.message || String(err),
      '请确认 Manjaro 上的 SQL Server 已启动，并检查 .env / config.local.json。',
      '当前也可把 DB_BACKEND=mock 切回本地模拟。',
    ].join(' ');
    const e = new Error(msg);
    e.cause = err;
    throw e;
  }
}

function safeTableName(name) {
  return /^[A-Za-z_][A-Za-z0-9_]*$/.test(String(name || ''));
}

async function snapshotTables(transaction, tableNames) {
  const out = {};
  for (const name of tableNames) {
    if (!safeTableName(name)) continue;
    const result = await new sql.Request(transaction).query(`SELECT * FROM dbo.[${name}]`);
    out[name] = Array.isArray(result.recordset) ? result.recordset : [];
  }
  return out;
}

async function rollbackQuietly(transaction) {
  try {
    await transaction.rollback();
  } catch {
    // 用户 SQL 若自己 ROLLBACK，外层事务可能已经结束
  }
}

/**
 * 在事务中执行用户 SQL，返回结果集和指定表的快照，然后回滚。
 * 这样执行和提交都不会改掉练习库里的原始数据，插入/修改/删除题也能按改完后的表来判。
 */
export async function executeMssql(rawSql, { tablesToSnapshot = [] } = {}) {
  assertSafeSql(rawSql, config.practiceDatabase);
  let transaction = null;
  try {
    const p = await getMssqlPool();
    transaction = new sql.Transaction(p);
    await transaction.begin();
    const result = await new sql.Request(transaction).query(rawSql);
    const recordsets = Array.isArray(result.recordsets) ? result.recordsets : [];
    const recordset = recordsets.length
      ? recordsets[recordsets.length - 1]
      : (Array.isArray(result.recordset) ? result.recordset : []);
    const columns = recordset.length ? Object.keys(recordset[0]) : [];
    const tableState = await snapshotTables(transaction, tablesToSnapshot);
    await rollbackQuietly(transaction);
    return {
      ok: true,
      backend: 'mssql',
      columns,
      rows: recordset,
      rowCount: recordset.length,
      rowsAffected: result.rowsAffected,
      messages: [],
      tableState,
    };
  } catch (err) {
    if (transaction) await rollbackQuietly(transaction);
    return {
      ok: false,
      backend: 'mssql',
      error: err.message || String(err),
      columns: [],
      rows: [],
      rowCount: 0,
      tableState: {},
      unreachable: /ECONNREFUSED|ETIMEDOUT|Failed to connect|Login failed|getaddrinfo/i.test(
        err.message || ''
      ),
    };
  }
}

export function mssqlStatus() {
  return {
    connected: Boolean(pool),
    lastError: lastError ? lastError.message : null,
    target: `${config.mssql.host}:${config.mssql.port}/${config.mssql.database}`,
  };
}
