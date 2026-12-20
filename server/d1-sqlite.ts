import fs from 'node:fs';
import path from 'node:path';
import { DatabaseSync, type SQLInputValue } from 'node:sqlite';

function normalizeParam(value: unknown): SQLInputValue {
  if (value === undefined || value === null) return null;
  if (typeof value === 'boolean') return value ? 1 : 0;
  if (typeof value === 'number' || typeof value === 'string' || typeof value === 'bigint') {
    return value;
  }
  if (value instanceof Uint8Array) return value;
  return String(value);
}

function toPlainObject<T>(row: unknown): T {
  return Object.assign({}, row) as T;
}

function isReadQuery(sql: string): boolean {
  const trimmed = sql.trimStart().toUpperCase();
  return (
    trimmed.startsWith('SELECT') ||
    trimmed.startsWith('PRAGMA') ||
    trimmed.startsWith('WITH') ||
    /\bRETURNING\b/.test(trimmed)
  );
}

class SqliteD1PreparedStatement {
  readonly sql: string;
  readonly sqlite: DatabaseSync;
  readonly params: SQLInputValue[];

  constructor(sqlite: DatabaseSync, sql: string, params: SQLInputValue[] = []) {
    this.sqlite = sqlite;
    this.sql = sql;
    this.params = params;
  }

  bind(...values: unknown[]): SqliteD1PreparedStatement {
    return new SqliteD1PreparedStatement(
      this.sqlite,
      this.sql,
      values.map(normalizeParam)
    );
  }

  async first<T = unknown>(colName?: string): Promise<T | null> {
    const stmt = this.sqlite.prepare(this.sql);
    const row = stmt.get(...this.params) as Record<string, unknown> | undefined;
    if (!row) return null;
    if (colName !== undefined) {
      return (row[colName] ?? null) as T | null;
    }
    return toPlainObject<T>(row);
  }

  async all<T = Record<string, unknown>>() {
    const stmt = this.sqlite.prepare(this.sql);
    const rows = stmt.all(...this.params);
    return {
      results: rows.map((r) => toPlainObject<T>(r)),
      success: true as const,
      meta: {
        duration: 0,
        size_after: 0,
        rows_read: rows.length,
        rows_written: 0,
        last_row_id: 0,
        changed_db: false,
        changes: 0,
      },
    };
  }

  async run() {
    const stmt = this.sqlite.prepare(this.sql);
    const info = stmt.run(...this.params);
    const changes = Number(info.changes ?? 0);
    return {
      results: [] as unknown[],
      success: true as const,
      meta: {
        duration: 0,
        size_after: 0,
        rows_read: 0,
        rows_written: changes,
        last_row_id: Number(info.lastInsertRowid ?? 0),
        changed_db: changes > 0,
        changes,
      },
    };
  }

  async raw<T = unknown[]>(): Promise<T[]> {
    const stmt = this.sqlite.prepare(this.sql);
    const rows = stmt.all(...this.params);
    return rows.map((r) => Object.values(r as Record<string, unknown>) as unknown as T);
  }

  executeSync() {
    const stmt = this.sqlite.prepare(this.sql);
    if (isReadQuery(this.sql)) {
      const rows = stmt.all(...this.params);
      return {
        results: rows.map((r) => toPlainObject(r)),
        success: true as const,
        meta: {
          duration: 0,
          size_after: 0,
          rows_read: rows.length,
          rows_written: 0,
          last_row_id: 0,
          changed_db: false,
          changes: 0,
        },
      };
    }
    const info = stmt.run(...this.params);
    const changes = Number(info.changes ?? 0);
    return {
      results: [] as unknown[],
      success: true as const,
      meta: {
        duration: 0,
        size_after: 0,
        rows_read: 0,
        rows_written: changes,
        last_row_id: Number(info.lastInsertRowid ?? 0),
        changed_db: changes > 0,
        changes,
      },
    };
  }
}

/**
 * Open a local SQLite database file (creating parent directories if needed),
 * run SQL migrations idempotently, and return a Cloudflare D1-compatible wrapper.
 */
export function createSqliteD1(dbPath: string, migrationsDir: string): {
  db: D1Database;
  close: () => void;
} {
  if (dbPath !== ':memory:') {
    fs.mkdirSync(path.dirname(path.resolve(dbPath)), { recursive: true });
  }

  const sqlite = new DatabaseSync(dbPath);
  sqlite.exec('PRAGMA journal_mode = WAL;');
  sqlite.exec('PRAGMA busy_timeout = 5000;');
  sqlite.exec('PRAGMA foreign_keys = ON;');

  applyMigrations(sqlite, migrationsDir);

  const adapter = {
    prepare(sql: string) {
      return new SqliteD1PreparedStatement(sqlite, sql);
    },
    async batch(statements: SqliteD1PreparedStatement[]) {
      if (statements.length === 0) return [];
      sqlite.exec('BEGIN');
      try {
        const results = statements.map((stmt) => stmt.executeSync());
        sqlite.exec('COMMIT');
        return results;
      } catch (err) {
        try {
          sqlite.exec('ROLLBACK');
        } catch {
          // ignore rollback failure
        }
        throw err;
      }
    },
    async exec(sql: string) {
      sqlite.exec(sql);
      return { count: 1, duration: 0 };
    },
    async dump(): Promise<ArrayBuffer> {
      throw new Error('dump() is not supported in local SQLite adapter');
    },
  };

  return {
    db: adapter as unknown as D1Database,
    close: () => sqlite.close(),
  };
}

function applyMigrations(sqlite: DatabaseSync, migrationsDir: string): void {
  sqlite.exec(`
    CREATE TABLE IF NOT EXISTS _app_migrations (
      name TEXT PRIMARY KEY,
      applied_at TEXT NOT NULL
    );
  `);

  const applied = new Set<string>();
  for (const row of sqlite.prepare('SELECT name FROM _app_migrations').all() as Array<{ name: string }>) {
    applied.add(row.name);
  }

  // Also recognize migrations already applied by Wrangler local D1 when migrating an existing .sqlite file
  const hasWranglerTable = sqlite
    .prepare("SELECT name FROM sqlite_master WHERE type = 'table' AND name = 'd1_migrations'")
    .get();
  if (hasWranglerTable) {
    for (const row of sqlite.prepare('SELECT name FROM d1_migrations').all() as Array<{ name: string }>) {
      applied.add(row.name);
    }
  }

  if (!fs.existsSync(migrationsDir)) return;

  const files = fs
    .readdirSync(migrationsDir)
    .filter((f) => f.endsWith('.sql'))
    .sort();

  const insertStmt = sqlite.prepare(
    'INSERT OR IGNORE INTO _app_migrations (name, applied_at) VALUES (?, ?)'
  );

  for (const file of files) {
    if (applied.has(file)) continue;
    const sql = fs.readFileSync(path.join(migrationsDir, file), 'utf8');
    sqlite.exec('BEGIN');
    try {
      sqlite.exec(sql);
      insertStmt.run(file, new Date().toISOString());
      sqlite.exec('COMMIT');
      console.log(`[db] applied migration: ${file}`);
    } catch (err) {
      try {
        sqlite.exec('ROLLBACK');
      } catch {
        // ignore
      }
      throw new Error(`Migration ${file} failed: ${err instanceof Error ? err.message : String(err)}`);
    }
  }
}
