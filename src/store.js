// All app data lives in the SQLite database built into this Durable Object. There is no outside database.
// The Worker calls its methods directly (RPC). Only the Worker can reach it.
import { DurableObject } from 'cloudflare:workers';

// Each step runs once, in order, inside a transaction. Steps only ever add things; never edit an old one.
const MIGRATIONS = [
  // 1: settings the app keeps for itself.
  `create table if not exists settings (key text primary key, value text not null)`,
];

export class Store extends DurableObject {
  constructor(ctx, env) {
    super(ctx, env);
    this.sql = ctx.storage.sql;
    ctx.blockConcurrencyWhile(async () => this.migrate());
  }

  migrate() {
    this.sql.exec('create table if not exists meta (key text primary key, value text not null)');
    const row = this.sql.exec(`select value from meta where key = 'schema'`).toArray()[0];
    let version = row ? Number(row.value) : 0;
    while (version < MIGRATIONS.length) {
      const next = version + 1;
      this.ctx.storage.transactionSync(() => {
        this.sql.exec(MIGRATIONS[version]);
        this.sql.exec(`insert into meta (key, value) values ('schema', ?) on conflict (key) do update set value = excluded.value`, String(next));
      });
      version = next;
    }
    this.schema = version;
  }

  health() {
    return { schema: this.schema, bytes: this.sql.databaseSize };
  }
}
