import fs from 'fs';
import path from 'path';
import Database from 'better-sqlite3';
import { config } from '../config.js';
import { assertSafeSql, normalizeForSqlite, splitStatements } from './sql-normalize.js';

let db;

export function ensureMockDb() {
  fs.mkdirSync(path.dirname(config.paths.mockDb), { recursive: true });
  const needSeed = !fs.existsSync(config.paths.mockDb);
  db = new Database(config.paths.mockDb);
  db.pragma('foreign_keys = ON');
  if (needSeed) {
    const seed = fs.readFileSync(config.paths.seedSql, 'utf8');
    db.exec(seed);
  }
  return db;
}

export function resetMockDb() {
  if (db) {
    db.close();
    db = null;
  }
  if (fs.existsSync(config.paths.mockDb)) {
    fs.unlinkSync(config.paths.mockDb);
  }
  return ensureMockDb();
}

function getDb() {
  if (!db) ensureMockDb();
  return db;
}

function cloneRows(rows) {
  return rows.map((r) => ({ ...r }));
}

export function snapshotTables(tableNames = []) {
  const database = getDb();
  const names =
    tableNames.length > 0
      ? tableNames
      : database
          .prepare("SELECT name FROM sqlite_master WHERE type='table' AND name NOT LIKE 'sqlite_%' ORDER BY name")
          .all()
          .map((r) => r.name);
  const out = {};
  for (const name of names) {
    out[name] = cloneRows(database.prepare(`SELECT * FROM ${name}`).all());
  }
  return out;
}

export async function executeMock(sql, { readonly = false } = {}) {
  assertSafeSql(sql, config.practiceDatabase);
  const database = getDb();
  const normalized = normalizeForSqlite(sql);
  if (!normalized) {
    return { ok: true, backend: 'mock', columns: [], rows: [], rowCount: 0, messages: ['空语句'] };
  }

  // 写操作在临时事务里跑，readonly 时回滚以保持题面数据稳定；judge 会单独用事务
  const runOnce = (shouldCommit) => {
    const messages = [];
    let columns = [];
    let rows = [];
    let rowCount = 0;
    const tx = database.transaction(() => {
      const stmts = splitStatements(normalized);
      for (const stmt of stmts) {
        const trimmed = stmt.trim();
        if (!trimmed) continue;
        const info = database.prepare(trimmed).run?.length !== undefined ? null : null;
        // better-sqlite3: use prepare + reader detection
        const prepared = database.prepare(trimmed);
        if (prepared.reader) {
          const result = prepared.all();
          columns = result.length ? Object.keys(result[0]) : prepared.columns().map((c) => c.name);
          rows = result;
          rowCount = result.length;
        } else {
          const result = prepared.run();
          rowCount = result.changes ?? 0;
          messages.push(`影响行数: ${rowCount}`);
          columns = [];
          rows = [];
        }
      }
      if (!shouldCommit) {
        throw Object.assign(new Error('__ROLLBACK_READONLY__'), { code: '__ROLLBACK_READONLY__' });
      }
    });

    try {
      tx();
    } catch (err) {
      if (err && err.code === '__ROLLBACK_READONLY__') {
        // expected for execute preview
      } else {
        throw err;
      }
    }

    return {
      ok: true,
      backend: 'mock',
      columns,
      rows,
      rowCount,
      messages,
      normalizedSql: normalized,
    };
  };

  try {
    // 执行预览：默认提交（用户可能要看 INSERT 效果）；题目判题侧会自行 reset/seed。
    // 为避免练习数据被破坏，execute 路由会在外层用快照恢复。
    return runOnce(!readonly ? true : false);
  } catch (err) {
    return {
      ok: false,
      backend: 'mock',
      error: err.message || String(err),
      columns: [],
      rows: [],
      rowCount: 0,
    };
  }
}

/**
 * 在隔离事务中执行用户 SQL，返回结果集与表快照，然后回滚，不污染练习库。
 */
export async function executeMockIsolated(sql, tablesToSnapshot = []) {
  assertSafeSql(sql, config.practiceDatabase);
  const database = getDb();
  const normalized = normalizeForSqlite(sql);
  let columns = [];
  let rows = [];
  let rowCount = 0;
  let messages = [];
  let tableState = {};
  let error = null;

  const outer = database.transaction(() => {
    try {
      const stmts = splitStatements(normalized);
      for (const stmt of stmts) {
        const trimmed = stmt.trim();
        if (!trimmed) continue;
        const prepared = database.prepare(trimmed);
        if (prepared.reader) {
          const result = prepared.all();
          columns = result.length ? Object.keys(result[0]) : prepared.columns().map((c) => c.name);
          rows = result;
          rowCount = result.length;
        } else {
          const result = prepared.run();
          rowCount = result.changes ?? 0;
          messages.push(`影响行数: ${rowCount}`);
          columns = [];
          rows = [];
        }
      }
      tableState = snapshotTables(tablesToSnapshot);
    } catch (err) {
      error = err.message || String(err);
    }
    // 始终回滚，保持题面数据
    throw Object.assign(new Error('__ISOLATED_DONE__'), { code: '__ISOLATED_DONE__' });
  });

  try {
    outer();
  } catch (err) {
    if (!(err && err.code === '__ISOLATED_DONE__')) {
      error = err.message || String(err);
    }
  }

  if (error) {
    return { ok: false, backend: 'mock', error, columns: [], rows: [], rowCount: 0, tableState: {}, messages };
  }
  return {
    ok: true,
    backend: 'mock',
    columns,
    rows,
    rowCount,
    messages,
    tableState,
    normalizedSql: normalized,
  };
}

export function getSchemaDescription() {
  const database = getDb();
  const tables = database
    .prepare("SELECT name FROM sqlite_master WHERE type='table' AND name NOT LIKE 'sqlite_%' ORDER BY name")
    .all()
    .map((t) => t.name);
  const schema = {};
  for (const name of tables) {
    schema[name] = database.prepare(`PRAGMA table_info(${name})`).all().map((c) => ({
      name: c.name,
      type: c.type,
      notnull: !!c.notnull,
      pk: !!c.pk,
      dflt: c.dflt_value,
    }));
  }
  return schema;
}
