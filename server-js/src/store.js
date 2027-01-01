// SQLite with WAL, numbered migrations and JSON key/value helpers for
// per-player and per-game data, on Node's built-in node:sqlite. The schema is
// that of the Go library (server/store), so either can open the other's file.
import { DatabaseSync } from 'node:sqlite';
import { mkdirSync } from 'node:fs';
import { dirname } from 'node:path';

const SCHEMA = `CREATE TABLE IF NOT EXISTS kv_player (
    player_id TEXT NOT NULL, key TEXT NOT NULL, value TEXT NOT NULL,
    updated INTEGER NOT NULL, PRIMARY KEY (player_id, key));
  CREATE TABLE IF NOT EXISTS kv_game (
    key TEXT PRIMARY KEY, value TEXT NOT NULL, updated INTEGER NOT NULL);`;

const unix = () => Math.floor(Date.now() / 1000);

/** A game's database. Everything is synchronous; use `sql` for your own queries. */
export class DB {
  /** Opens (creating if needed) the database. @param {string} path or ":memory:" in tests */
  constructor(path) {
    if (path !== ':memory:') mkdirSync(dirname(path), { recursive: true });
    /** The node:sqlite handle. */
    this.sql = new DatabaseSync(path);
    this.sql.exec('PRAGMA busy_timeout = 5000; PRAGMA journal_mode = WAL; PRAGMA foreign_keys = 1; PRAGMA synchronous = NORMAL;');
    this.sql.exec(SCHEMA);
    /** @type {Map<string, import('node:sqlite').StatementSync>} */
    this._stmts = new Map();
  }

  close() { this._stmts.clear(); this.sql.close(); }

  /** A prepared statement, kept for reuse: db.prepare('SELECT ...').get(a, b). @param {string} sql */
  prepare(sql) {
    let s = this._stmts.get(sql);
    if (!s) this._stmts.set(sql, (s = this.sql.prepare(sql)));
    return s;
  }

  /**
   * Applies migrations[i] for every i >= PRAGMA user_version, in a transaction
   * each. Append new migrations; never edit applied ones.
   * @param {string[]} migrations
   */
  migrate(migrations) {
    const from = Number(this.sql.prepare('PRAGMA user_version').get()?.user_version ?? 0);
    for (let i = from; i < migrations.length; i++) {
      try {
        this.tx(() => { this.sql.exec(migrations[i]); this.sql.exec(`PRAGMA user_version = ${i + 1}`); });
      } catch (e) {
        throw new Error(`store: migration ${i}: ${/** @type {Error} */ (e).message}`, { cause: e });
      }
    }
  }

  /**
   * Runs fn in a transaction, rolled back if it throws. fn must be synchronous:
   * other code would otherwise run inside the transaction.
   * @template T @param {() => T} fn @returns {T}
   */
  tx(fn) {
    this.sql.exec('BEGIN');
    try {
      const v = fn();
      if (v && typeof (/** @type {any} */ (v)).then === 'function') {
        /** @type {any} */ (v).then(null, () => {});
        throw new Error('store: a transaction function must not be async');
      }
      this.sql.exec('COMMIT');
      return v;
    } catch (e) {
      try { this.sql.exec('ROLLBACK'); } catch { /* already rolled back */ }
      throw e;
    }
  }

  /** The value stored for (playerID, key), or undefined. @param {string} playerID @param {string} key @returns {any} */
  playerGet(playerID, key) {
    const row = this.prepare('SELECT value FROM kv_player WHERE player_id=? AND key=?').get(playerID, key);
    return row && JSON.parse(String(row.value));
  }

  /** Stores value as JSON for (playerID, key). @param {string} playerID @param {string} key @param {any} value */
  playerSet(playerID, key, value) {
    this.prepare(`INSERT INTO kv_player(player_id,key,value,updated) VALUES(?,?,?,?)
      ON CONFLICT(player_id,key) DO UPDATE SET value=excluded.value, updated=excluded.updated`)
      .run(playerID, key, JSON.stringify(value ?? null), unix());
  }

  /** The value stored under a game-wide key, or undefined. @param {string} key @returns {any} */
  gameGet(key) {
    const row = this.prepare('SELECT value FROM kv_game WHERE key=?').get(key);
    return row && JSON.parse(String(row.value));
  }

  /** @param {string} key @param {any} value */
  gameSet(key, value) {
    this.prepare(`INSERT INTO kv_game(key,value,updated) VALUES(?,?,?)
      ON CONFLICT(key) DO UPDATE SET value=excluded.value, updated=excluded.updated`)
      .run(key, JSON.stringify(value ?? null), unix());
  }
}
