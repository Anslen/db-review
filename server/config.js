import fs from 'fs';
import path from 'path';
import { fileURLToPath } from 'url';
import dotenv from 'dotenv';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const root = path.resolve(__dirname, '..');

dotenv.config({ path: path.join(root, '.env') });

function readJsonIfExists(filePath) {
  if (!fs.existsSync(filePath)) return {};
  return JSON.parse(fs.readFileSync(filePath, 'utf8'));
}

const fileConfig = {
  ...readJsonIfExists(path.join(root, 'config.example.json')),
  ...readJsonIfExists(path.join(root, 'config.local.json')),
};

function parseHeaders(raw) {
  if (!raw) return {};
  if (typeof raw === 'object') return raw;
  try {
    return JSON.parse(raw);
  } catch {
    return {};
  }
}

function parseBool(envVal, fileVal, defaultVal) {
  if (envVal !== undefined && envVal !== null && String(envVal).trim() !== '') {
    return ['1', 'true', 'yes', 'on'].includes(String(envVal).trim().toLowerCase());
  }
  if (typeof fileVal === 'boolean') return fileVal;
  if (fileVal !== undefined && fileVal !== null && String(fileVal).trim() !== '') {
    return ['1', 'true', 'yes', 'on'].includes(String(fileVal).trim().toLowerCase());
  }
  return defaultVal;
}

export const config = {
  root,
  host: process.env.HOST || fileConfig.host || '127.0.0.1',
  port: Number(process.env.PORT || fileConfig.port || 3780),
  dbBackend: (process.env.DB_BACKEND || fileConfig.dbBackend || 'mock').toLowerCase(),
  practiceDatabase: process.env.PRACTICE_DATABASE || fileConfig.practiceDatabase || 'SchoolPractice',
  mssql: {
    host: process.env.MSSQL_HOST || fileConfig.mssql?.host || '127.0.0.1',
    port: Number(process.env.MSSQL_PORT || fileConfig.mssql?.port || 1433),
    database: process.env.MSSQL_DATABASE || fileConfig.mssql?.database || 'SchoolPractice',
    user: process.env.MSSQL_USER || fileConfig.mssql?.user || 'sa',
    password: process.env.MSSQL_PASSWORD || fileConfig.mssql?.password || '',
    options: {
      encrypt: String(process.env.MSSQL_ENCRYPT || fileConfig.mssql?.options?.encrypt || 'false') === 'true',
      trustServerCertificate:
        String(
          process.env.MSSQL_TRUST_SERVER_CERTIFICATE ||
            fileConfig.mssql?.options?.trustServerCertificate ||
            'true'
        ) === 'true',
    },
  },
  hooks: {
    submitUrl: process.env.HOOK_SUBMIT_URL || fileConfig.hooks?.submitUrl || '',
    askUrl: process.env.HOOK_ASK_URL || fileConfig.hooks?.askUrl || '',
    secret: process.env.HOOK_SECRET || fileConfig.hooks?.secret || '',
    headers: {
      ...parseHeaders(fileConfig.hooks?.headers),
      ...parseHeaders(process.env.HOOK_HEADERS),
    },
  },
  // macOS：提交/提问成功后是否自动打开 Grok Bot.app（默认开）
  openGrokBotAfterSubmit: parseBool(
    process.env.OPEN_GROK_BOT_AFTER_SUBMIT,
    fileConfig.openGrokBotAfterSubmit,
    true
  ),
  openGrokBotAfterAsk: parseBool(
    process.env.OPEN_GROK_BOT_AFTER_ASK,
    fileConfig.openGrokBotAfterAsk,
    true
  ),
  grokBotOpenUrl: process.env.GROK_BOT_OPEN_URL || fileConfig.grokBotOpenUrl || 'grokbot://',
  paths: {
    problems: path.join(root, 'data', 'problems'),
    submissions: path.join(root, 'data', 'submissions'),
    questions: path.join(root, 'data', 'questions'),
    runtime: path.join(root, 'data', 'runtime'),
    seedSql: path.join(root, 'data', 'school_seed.sql'),
    mockDb: path.join(root, 'data', 'runtime', 'school_mock.sqlite'),
  },
};

export function publicConfig() {
  return {
    dbBackend: config.dbBackend,
    host: config.host,
    port: config.port,
    practiceDatabase: config.practiceDatabase,
    hooksConfigured: {
      submit: Boolean(config.hooks.submitUrl),
      ask: Boolean(config.hooks.askUrl),
    },
    openGrokBotAfterSubmit: config.openGrokBotAfterSubmit,
    openGrokBotAfterAsk: config.openGrokBotAfterAsk,
    grokBotOpenUrl: config.grokBotOpenUrl,
    mssql: {
      host: config.mssql.host,
      port: config.mssql.port,
      database: config.mssql.database,
      user: config.mssql.user,
      // 故意不返回密码
    },
  };
}
