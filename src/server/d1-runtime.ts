export interface D1Result<T = Record<string, unknown>> {
  results: T[];
  success: boolean;
  meta: {
    changes?: number;
    last_row_id?: number;
  };
}

export type D1SqlValue = string | number | boolean | null | ArrayBuffer | ArrayBufferView;

export interface D1PreparedStatement {
  bind(...values: D1SqlValue[]): D1PreparedStatement;
  first<T = Record<string, unknown>>(columnName?: string): Promise<T | null>;
  all<T = Record<string, unknown>>(): Promise<D1Result<T>>;
  run<T = Record<string, unknown>>(): Promise<D1Result<T>>;
}

export interface D1DatabaseBinding {
  prepare(query: string): D1PreparedStatement;
  exec(query: string): Promise<{ count: number; duration: number }>;
  batch<T = Record<string, unknown>>(statements: D1PreparedStatement[]): Promise<D1Result<T>[]>;
}

let d1Binding: D1DatabaseBinding | null = null;
let runtimeVariables: Record<string, string | undefined> = {};

export function configureD1Database(
  binding: D1DatabaseBinding,
  variables: Record<string, string | undefined> = {},
): void {
  d1Binding = binding;
  runtimeVariables = variables;
}

export function getD1Database(): D1DatabaseBinding | null {
  return d1Binding;
}

export function getRuntimeVariable(name: string): string | undefined {
  return runtimeVariables[name] ?? process.env[name];
}

function toD1SqlValue(value: unknown): D1SqlValue {
  if (
    value === null ||
    typeof value === 'string' ||
    typeof value === 'number' ||
    typeof value === 'boolean' ||
    value instanceof ArrayBuffer ||
    ArrayBuffer.isView(value)
  ) {
    return value;
  }
  if (value === undefined) return null;
  throw new TypeError(`Unsupported D1 SQL parameter type: ${typeof value}`);
}

function bind(
  binding: D1DatabaseBinding,
  sql: string,
  params: unknown[],
): D1PreparedStatement {
  const statement = binding.prepare(sql);
  return params.length > 0
    ? statement.bind(...params.map(toD1SqlValue))
    : statement;
}

export function createD1Adapter(binding: D1DatabaseBinding) {
  return {
    prepare(sql: string) {
      return {
        async get<T = Record<string, unknown>>(...params: unknown[]): Promise<T | undefined> {
          const result = await bind(binding, sql, params).first<T>();
          return result ?? undefined;
        },
        async all<T = Record<string, unknown>>(...params: unknown[]): Promise<T[]> {
          const result = await bind(binding, sql, params).all<T>();
          return result.results;
        },
        async run(...params: unknown[]): Promise<{ changes: number; lastInsertRowid: number }> {
          const result = await bind(binding, sql, params).run();
          return {
            changes: result.meta.changes ?? 0,
            lastInsertRowid: result.meta.last_row_id ?? 0,
          };
        },
      };
    },
    async exec(sql: string): Promise<void> {
      const statement = sql.trim().toUpperCase();
      if (statement === 'BEGIN' || statement === 'BEGIN TRANSACTION' || statement === 'COMMIT' || statement === 'ROLLBACK') {
        throw new Error('D1 does not support interactive transactions; use D1Database.batch() for atomic writes.');
      }
      await binding.exec(sql);
    },
    async batch(statements: Array<{ sql: string; params: unknown[] }>) {
      const prepared = statements.map(({ sql, params }) => bind(binding, sql, params));
      return binding.batch(prepared);
    },
  };
}
