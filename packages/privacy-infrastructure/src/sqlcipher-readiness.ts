// Preparation only. This probe does not encrypt node:sqlite, provision keys
// or qualify a binding. A qualified native SQLCipher provider is still required.
import { fail } from '../../protocol/src/index.ts';
export interface CipherProbe {
  prepare(sql: string): { get(): Record<string, unknown> | undefined; all(): Record<string, unknown>[] };
}
export function requireSqlCipherBackend(db: CipherProbe): string {
  const row = db.prepare('PRAGMA cipher_version').get();
  const version = row && Object.values(row)[0];
  // Ordinary SQLite silently ignores unknown PRAGMAs: never treat that as encryption.
  if (typeof version !== 'string' || !/^4\.\d+\.\d+(?:\s|$)/.test(version)) fail('SQLCIPHER_BACKEND_REQUIRED',503);
  return version;
}
