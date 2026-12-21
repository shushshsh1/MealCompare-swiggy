// SQLite persistence using Node's built-in node:sqlite (Node >= 22.13). Migrations are plain SQL files applied in order.
import fs from 'fs';
import path from 'path';
import { DatabaseSync } from 'node:sqlite';
import { MIGRATIONS } from './migrations.js';

export type DB = DatabaseSync;
let db: DatabaseSync | null = null;

export function openDb(file: string): DatabaseSync {
  if (file !== ':memory:') fs.mkdirSync(path.dirname(file), { recursive: true });
  const d = new DatabaseSync(file);
  d.exec('PRAGMA journal_mode = WAL; PRAGMA foreign_keys = ON;');
  migrate(d);
  return d;
}

export function migrate(d: DatabaseSync) {
  d.exec('CREATE TABLE IF NOT EXISTS schema_migrations (name TEXT PRIMARY KEY, applied_at INTEGER NOT NULL)');
  const done = new Set((d.prepare('SELECT name FROM schema_migrations').all() as { name: string }[]).map((r) => r.name));
  for (const m of MIGRATIONS) {
    if (done.has(m.name)) continue;
    d.exec('BEGIN');
    try {
      d.exec(m.sql);
      d.prepare('INSERT INTO schema_migrations (name, applied_at) VALUES (?, ?)').run(m.name, Date.now());
      d.exec('COMMIT');
    } catch (e) {
      d.exec('ROLLBACK');
      throw e;
    }
  }
}

export function initDb(file: string) { db = openDb(file); return db; }
export function setDb(d: DatabaseSync) { db = d; }
export function getDb(): DatabaseSync {
  if (!db) throw new Error('Database not initialised');
  return db;
}
