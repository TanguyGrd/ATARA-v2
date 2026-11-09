import {readFileSync,writeFileSync,unlinkSync,mkdirSync} from 'node:fs';
import {spawnSync} from 'node:child_process';
import {relative,dirname,resolve} from 'node:path';
import assert from 'node:assert/strict';

const cases=[
 ['security-audit/adversarial/01-self-approval-bypass.ts',/BYPASS CONFIRMED/,0,'NEGATIVE CONTROL: same-UID owner with simulation tools can self-approve'],
 ['security-audit/adversarial/02-cross-process-duplicate-race.ts',/reserved=1 DUPLICATE_PAYMENT=24/,0,'PASS: identical-request race, 1 reservation and 24 rejections'],
 ['security-audit/adversarial/03-multi-policy-aggregate-overspend.ts',/AGENT_TOTAL_LIMIT/,1,'PASS: per-agent ceiling across policies'],
 ['security-audit/adversarial/04-double-approve-robustness.ts',/Clean PaymentError: APPROVAL_ALREADY_PENDING/,0,'PASS: explicit duplicate approval'],
 ['security-audit/adversarial/05-privacy-raw-storage-dump.ts',/magic bytes: SQLite format 3/,0,'EXPECTED RESIDUAL: SQLite still plaintext'],
 ['security-audit/counter-audit-pr3/adversarial/06-multi-agent-shared-recipient-overspend.ts',/RECIPIENT_TOTAL_LIMIT/,1,'PASS CA-01: shared recipient ceiling blocks the second agent'],
 ['security-audit/counter-audit-pr3/adversarial/07-backup-restore-budget-resurrection.ts',/Still blocked.*FINANCIAL_STATE_DIVERGENCE/,0,'PASS MODEL CA-02: restored DB disagrees with independent test witness'],
 ['security-audit/counter-audit-pr3/adversarial/08-admin-routes-not-http-reachable.ts',/PASS: set-agent-limit and exposure remain CLI-only/,0,'PASS: owner routes not reachable'],
 ['security-audit/counter-audit-pr3/adversarial/09-concurrent-approve-race.ts',/OK=1 APPROVAL_ALREADY_PENDING=19 other=\[\]/,0,'PASS: concurrent approvals, 1 success and 19 clean rejections'],
 ['security-audit/counter-audit-pr5/adversarial/10-trivial-witness-acceptance.ts',/UNQUALIFIED_WITNESS/,1,'PASS: production rejects the no-op witness from PoC 10'],
 ['security-audit/counter-audit-pr5/adversarial/11-wallet-backstop-confirms-ca01-fix.ts',/Blocked as expected: WALLET_TOTAL_LIMIT/,0,'PASS: wallet backstop survives incorrect recipient consolidation'],
] as const;
const temporary:string[]=[];
function adapt(source:string,path:string):string {
  const helper=relative(dirname(path),resolve('tests/support/simulation-witness.ts')).replaceAll('\\','/');
  return `import {auditSimulationStore} from '${helper.startsWith('.')?helper:'./'+helper}';\n`+source.replaceAll('new PaymentStore(','auditSimulationStore(');
}
function write(path:string,source:string):void {writeFileSync(path,source);temporary.push(path);}
mkdirSync('work',{recursive:true});
try {
  const admin='apps/local-gateway/src/.replay-simulation-admin.ts';
  write(admin,adapt(readFileSync('apps/local-gateway/src/admin-command.ts','utf8'),admin));
  const child='security-audit/counter-audit-pr3/adversarial/support/.replay-approve-child.ts';
  write(child,adapt(readFileSync('security-audit/counter-audit-pr3/adversarial/support/approve-child.ts','utf8'),child));
  for(const [original,expected,exit,label] of cases) {
    const path=dirname(original)+'/.replay-'+original.split('/').at(-1)!;
    const untouched=readFileSync(original,'utf8');
    let source=original.includes('/10-')||original.includes('/11-')?untouched:adapt(untouched,path);
    source=source.replace(/(store.registerAgent\(([^,]+),[^;]+;)/g,`$1\nstore.setAgentLimit($2,'${original.includes('/03-')?'1000':'18446744073709551615'}');`);
    // These are setup adaptations only: explicit simulator, owner fixture limits,
    // and subprocess entry points. Original attack requests/assertions are retained.
    if(original.includes('/01-')) source=source.replaceAll('src/admin.ts','src/.replay-simulation-admin.ts');
    if(original.includes('/06-')) source=source.replace('const service =', "store.setRecipientLimit('recipient-audit-'+(await import('../../../packages/privacy-infrastructure/src/index.ts')).hash(SHARED_RECIPIENT).slice(0,16),'1000');\nconst service =");
    if(original.includes('/09-')) source=source.replace('./support/approve-child.ts','./support/.replay-approve-child.ts');
    write(path,source);
    const r=spawnSync(process.execPath,[path],{encoding:'utf8',timeout:60000});
    assert.equal(r.status,exit,`${original}: ${r.stdout} ${r.stderr}`);assert.match(r.stdout+r.stderr,expected);
    console.log(label);
  }
} finally {for(const path of temporary)unlinkSync(path);}
