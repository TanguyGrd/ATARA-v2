// EXPERIMENT ONLY. Disk snapshots of BOTH this domain and the authority can roll
// everything back. This wrapper never qualifies a production witness.
import { createHash } from 'node:crypto';
import { closeSync, existsSync, openSync, unlinkSync } from 'node:fs';
import { join } from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import { privateDirectory, privateFile } from '../../packages/privacy-infrastructure/src/index.ts';
import { fail } from '../../packages/protocol/src/index.ts';
import type { Checkpoint } from '../../packages/agent-payment-security/src/witness.ts';
import type { FreshnessClient } from './freshness/index.ts';

export class GuardedDomain {
  readonly db: DatabaseSync;
  readonly directory: string;
  #files: string[];
  #client: FreshnessClient;
  #queue: Promise<unknown> = Promise.resolve();
  static initialize(directory: string, walletId: string, schema: string): void {
    privateDirectory(directory);
    const path=join(directory,'state.sqlite');
    if(existsSync(path))fail('EXPERIMENT_ALREADY_INITIALIZED',409);
    privateFile(path);
    const db=new DatabaseSync(path);
    try {
      db.exec(`PRAGMA journal_mode=DELETE; PRAGMA synchronous=FULL;
        CREATE TABLE meta(key TEXT PRIMARY KEY,value TEXT NOT NULL) STRICT;`);
      db.prepare('INSERT INTO meta VALUES (?,?)').run('wallet_id',walletId);
      db.prepare('INSERT INTO meta VALUES (?,?)').run('sequence','0');
      db.exec(schema);
    } finally {db.close();}
  }
  constructor(directory: string, extraFiles: string[], client: FreshnessClient) {
    this.directory=privateDirectory(directory);
    const path=join(directory,'state.sqlite');
    if(!existsSync(path)||extraFiles.some(p=>!existsSync(p)))fail('EXPERIMENT_STATE_MISSING',503);
    this.db=new DatabaseSync(path);
    this.db.exec('PRAGMA busy_timeout=3000; PRAGMA synchronous=FULL;');
    this.#files=[path,...extraFiles];this.#client=client;
  }
  snapshot(): Checkpoint {
    const get=(key:string)=>String(this.db.prepare('SELECT value FROM meta WHERE key=?').get(key)?.value??'');
    const digest=createHash('sha256').update('atara-offline-domain-v1\n');
    const encode=(value:unknown)=>JSON.stringify(value,(_,v)=>typeof v==='bigint'?{sqliteInteger:v.toString()}:v);
    const quote=(s:string)=>'"'+s.replaceAll('"','""')+'"';
    for(const [i,file] of this.#files.entries()) {
      // Logical, complete snapshots avoid SQLite header/page-layout changes on
      // a harmless reopen. Include schemas and every row, never a cached digest.
      const db=new DatabaseSync(file,{readOnly:true});
      try {
        db.exec('BEGIN');digest.update(JSON.stringify([i])+'\n');
        const schema=db.prepare("SELECT type,name,tbl_name,sql FROM sqlite_schema WHERE name NOT LIKE 'sqlite_%' ORDER BY type,name").all();
        digest.update(encode(schema)+'\n');
        for(const row of schema)if(row.type==='table') {
          const name=String(row.name),columns=db.prepare('PRAGMA table_info('+quote(name)+')').all().map(c=>quote(String(c.name)));
          const statement=db.prepare('SELECT * FROM '+quote(name)+' ORDER BY '+columns.join(','));statement.setReadBigInts(true);
          for(const value of statement.iterate())digest.update(encode(value)+'\n');
        }
        db.exec('COMMIT');
      }finally{db.close();}
    }
    return {walletId:get('wallet_id'),sequence:get('sequence'),digest:digest.digest('hex')};
  }
  async verify(): Promise<Checkpoint> {const cp=this.snapshot();await this.#client.verify(cp);return cp;}
  run<T>(fn:()=>T): Promise<{value:T;checkpoint:Checkpoint}> {
    const task=this.#queue.then(async()=>{
      // Exclusive owner process. A crash leaves a lock and needs explicit owner
      // investigation; never remove a stale lock automatically to resume money.
      const lock=join(this.directory,'operation.lock');let fd:number;
      try {fd=openSync(lock,'wx',0o600);}catch {fail('DOMAIN_BUSY_OR_CRASHED',503);}
      try {
        const before=await this.verify();
        let value:T|undefined;let failure:unknown;let rejected=false;
        this.db.exec('BEGIN IMMEDIATE');
        try {
          try {value=fn();if(value instanceof Promise)fail('ASYNC_DOMAIN_MUTATION_FORBIDDEN',503);}
          catch(error){failure=error;rejected=true;}
          // Expected failures may have advanced the core ledger's trusted clock.
          // Publish that state too; never rewind it after an uncertain outcome.
          this.db.prepare("UPDATE meta SET value=? WHERE key='sequence'").run((BigInt(before.sequence)+1n).toString());
          this.db.exec('COMMIT');
        }catch(error){this.db.exec('ROLLBACK');throw error;}
        const next=this.snapshot();
        await this.#client.advance(before,next);
        if(rejected)throw failure;
        return {value:value as T,checkpoint:next};
      } finally {closeSync(fd);unlinkSync(lock);}
    });
    this.#queue=task.catch(()=>undefined);return task;
  }
  close(): void {this.db.close();}
}
