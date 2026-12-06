// Preserve Claude's original evidence verbatim. Replay with only the new
// explicit per-agent limit setup injected into temporary sibling scripts.
import {readFileSync,writeFileSync,unlinkSync,mkdirSync} from 'node:fs';
import {spawnSync} from 'node:child_process';
import assert from 'node:assert/strict';
const cases=[
 ['01-self-approval-bypass.ts',/BYPASS CONFIRMED/,0,'NEGATIVE CONTROL: unsafe same-UID deployment remains exploitable; see container isolation test'],
 ['02-cross-process-duplicate-race.ts',/reserved=1 DUPLICATE_PAYMENT=24/,0,'PASS: one reservation across 25 identical concurrent requests'],
 ['03-multi-policy-aggregate-overspend.ts',/AGENT_TOTAL_LIMIT/,1,'PASS: second policy cannot exceed the global agent ceiling'],
 ['04-double-approve-robustness.ts',/Clean PaymentError: APPROVAL_ALREADY_PENDING/,0,'PASS: explicit duplicate-approval error'],
 ['05-privacy-raw-storage-dump.ts',/magic bytes: SQLite format 3/,0,'EXPECTED RESIDUAL: SQLite remains plaintext pending encryption implementation'],
] as const;
mkdirSync('work',{recursive:true});
for(const [name,expected,exit,label] of cases) {
 const path=`security-audit/adversarial/.replay-${name}`;
 let source=readFileSync(`security-audit/adversarial/${name}`,'utf8');
 source=source.replace(/(store.registerAgent\(([^,]+),[^;]+;)/g,`$1\nstore.setAgentLimit($2,'${name.startsWith('03')?'1000':'18446744073709551615'}');`);
 writeFileSync(path,source);
 try {
  const r=spawnSync(process.execPath,[path],{encoding:'utf8',timeout:45000});
  assert.equal(r.status,exit,`${name}: ${r.stdout} ${r.stderr}`);assert.match(r.stdout+r.stderr,expected);
  console.log(label);
 } finally {unlinkSync(path);}
}
