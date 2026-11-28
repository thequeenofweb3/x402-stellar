// SPDX-License-Identifier: Apache-2.0
// Minimal typing for the part of node-postgres this package uses. The real
// server path is optional (embedded PGlite is the default), so the full
// @types/pg dependency is not pulled in for it.
declare module "pg" {
  export class Pool {
    constructor(config: { connectionString: string; max?: number });
    query(sql: string, params?: unknown[]): Promise<{ rows: unknown[] }>;
    end(): Promise<void>;
  }
  const pg: { Pool: typeof Pool };
  export default pg;
}
