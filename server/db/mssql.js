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

export async function executeMssql(rawSql) {
  assertSafeSql(rawSql, config.practiceDatabase);
  try {
    const p = await getMssqlPool();
    const request = p.request();
    const result = await request.query(rawSql);
    const recordset = Array.isArray(result.recordset) ? result.recordset : [];
    const columns = recordset.length ? Object.keys(recordset[0]) : [];
    return {
      ok: true,
      backend: 'mssql',
      columns,
      rows: recordset,
      rowCount: recordset.length,
      rowsAffected: result.rowsAffected,
      messages: [],
    };
  } catch (err) {
    return {
      ok: false,
      backend: 'mssql',
      error: err.message || String(err),
      columns: [],
      rows: [],
      rowCount: 0,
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
