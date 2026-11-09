import test from 'node:test';
import assert from 'node:assert/strict';
import { DatabaseSync } from 'node:sqlite';
import { requireSqlCipherBackend } from '../packages/privacy-infrastructure/src/sqlcipher-readiness.ts';
import { code } from './support/fixtures.ts';
test('encryption readiness rejects the actual unencrypted SQLite backend',()=>{
  const db=new DatabaseSync(':memory:');
  try { assert.throws(()=>requireSqlCipherBackend(db),code('SQLCIPHER_BACKEND_REQUIRED')); } finally {db.close();}
});
test('SQLCipher probe requires a recognized backend, not a configured boolean',()=>{
  for(const value of [undefined,true,'','3.4.2','enabled']) {
    const db={prepare(){return {get(){return value===undefined?undefined:{cipher_version:value};},all(){return [];}};}};
    assert.throws(()=>requireSqlCipherBackend(db),code('SQLCIPHER_BACKEND_REQUIRED'));
  }
});
