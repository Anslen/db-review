import fs from 'fs';
import path from 'path';
import { config } from './config.js';

function ensureDir(p) {
  fs.mkdirSync(p, { recursive: true });
}

function problemPath(id) {
  return path.join(config.paths.problems, `${id}.json`);
}

export function listProblems() {
  ensureDir(config.paths.problems);
  const files = fs.readdirSync(config.paths.problems).filter((f) => f.endsWith('.json'));
  const items = files.map((f) => {
    const raw = JSON.parse(fs.readFileSync(path.join(config.paths.problems, f), 'utf8'));
    return {
      id: raw.id,
      title: raw.title,
      difficulty: raw.difficulty || 'easy',
      tags: raw.tags || [],
      order: raw.order ?? 999,
      requiresSqlServer: !!raw.requiresSqlServer,
      summary: raw.summary || '',
    };
  });
  const rank = { easy: 1, medium: 2, hard: 3 };
  return items.sort((a, b) => {
    if (a.order !== b.order) return a.order - b.order;
    return (rank[a.difficulty] || 9) - (rank[b.difficulty] || 9);
  });
}

export function getProblem(id) {
  const file = problemPath(id);
  if (!fs.existsSync(file)) return null;
  return JSON.parse(fs.readFileSync(file, 'utf8'));
}

export function saveProblem(problem) {
  if (!problem?.id) throw new Error('题目必须包含 id');
  ensureDir(config.paths.problems);
  const id = String(problem.id);
  if (!/^[a-zA-Z0-9_-]+$/.test(id)) throw new Error('id 只能包含字母数字下划线和短横线');
  const file = problemPath(id);
  fs.writeFileSync(file, JSON.stringify(problem, null, 2), 'utf8');
  return getProblem(id);
}

export function importProblems(payload) {
  const list = Array.isArray(payload) ? payload : payload?.problems || [payload];
  const saved = [];
  for (const p of list) {
    saved.push(saveProblem(p));
  }
  return saved;
}
