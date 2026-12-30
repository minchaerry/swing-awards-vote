// 로컬 테스트용 D1 어댑터 (Node 22 내장 node:sqlite 기반, 파일/프로덕션 코드 아님)
import { DatabaseSync } from 'node:sqlite';
import fs from 'node:fs';

function normParam(p) {
  if (p === undefined) return null;
  if (typeof p === 'boolean') return p ? 1 : 0;
  return p;
}

class D1Statement {
  constructor(db, sql, params) {
    this.db = db;
    this.sql = sql;
    this.params = params || [];
  }

  bind(...params) {
    return new D1Statement(
      this.db,
      this.sql,
      params.map(normParam)
    );
  }

  async first(col) {
    const stmt = this.db.prepare(this.sql);
    const row = stmt.get(...this.params);
    if (!row) return null;
    const plain = Object.assign({}, row);
    return col ? plain[col] : plain;
  }

  async all() {
    const stmt = this.db.prepare(this.sql);
    const rows = stmt.all(...this.params).map(function (row) {
      return Object.assign({}, row);
    });
    return { results: rows, success: true, meta: {} };
  }

  async run() {
    const stmt = this.db.prepare(this.sql);
    const info = stmt.run(...this.params);
    return {
      success: true,
      results: [],
      meta: {
        last_row_id: Number(info.lastInsertRowid),
        changes: Number(info.changes),
      },
    };
  }
}

export class D1Adapter {
  constructor(sqlite) {
    this.db = sqlite;
  }

  prepare(sql) {
    return new D1Statement(this.db, sql, []);
  }

  async batch(statements) {
    const results = [];
    this.db.exec('BEGIN');
    try {
      for (const statement of statements) {
        results.push(await statement.run());
      }
      this.db.exec('COMMIT');
    } catch (err) {
      this.db.exec('ROLLBACK');
      throw err;
    }
    return results;
  }
}

export function createD1(schemaPath) {
  const db = new DatabaseSync(':memory:');
  const schema = fs.readFileSync(schemaPath, 'utf8');
  db.exec(schema);
  return new D1Adapter(db);
}
