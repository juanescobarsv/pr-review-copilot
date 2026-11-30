export interface QueryResult<T> {
  rows: T[];
  rowCount: number;
}

/** Minimal database port. Implemented over `pg` in production and in memory in tests. */
export interface Db {
  query<T = Record<string, unknown>>(sql: string, params?: unknown[]): Promise<QueryResult<T>>;
  /** Runs `fn` in one transaction: commit when it resolves, roll back when it throws. */
  transaction<T>(fn: (tx: Db) => Promise<T>): Promise<T>;
}
