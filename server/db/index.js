import { config } from '../config.js';
import {
  ensureMockDb,
  executeMockIsolated,
  getSchemaDescription,
  resetMockDb,
  snapshotTables,
} from './mock.js';
import { executeMssql, getMssqlPool, mssqlStatus } from './mssql.js';

export async function initDb() {
  if (config.dbBackend === 'mssql') {
    // 不在启动时强制连接，避免 Manjaro 离线导致进程起不来
    return { backend: 'mssql', note: '启动时未强制连接，首次执行时再连' };
  }
  ensureMockDb();
  return { backend: 'mock', schema: getSchemaDescription() };
}

export async function executeSql(sql, options = {}) {
  if (config.dbBackend === 'mssql') {
    return executeMssql(sql, options);
  }
  return executeMockIsolated(sql, options.tablesToSnapshot || []);
}

export async function pingBackend() {
  if (config.dbBackend === 'mssql') {
    try {
      await getMssqlPool();
      return { ok: true, backend: 'mssql', ...mssqlStatus() };
    } catch (err) {
      return { ok: false, backend: 'mssql', error: err.message, ...mssqlStatus() };
    }
  }
  ensureMockDb();
  return { ok: true, backend: 'mock', schemaTables: Object.keys(getSchemaDescription()) };
}

export { getSchemaDescription, resetMockDb, snapshotTables };
