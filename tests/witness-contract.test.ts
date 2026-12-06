import test from 'node:test';
import assert from 'node:assert/strict';
import { existsSync,rmSync } from 'node:fs';
import { join } from 'node:path';
import { createSimulationSession,resolveWitnessSession } from '../packages/agent-payment-security/src/witness.ts';
import { LedgerEngine } from '../packages/agent-payment-security/src/ledger-engine.ts';
import { PaymentStore } from '../packages/agent-payment-security/src/store.ts';
import { SimulationPaymentStore,TestWitness } from './support/simulation-witness.ts';
import { temp,code } from './support/fixtures.ts';

const noOp={assurance:'simulation-only',enroll(){},verify(){},advance(){},close(){}};
test('PoC 10: production rejects every injected provider before opening state',t=>{
  const dir=temp();t.after(()=>rmSync(dir,{recursive:true,force:true}));
  for(const provider of [noOp,{...noOp,assurance:'hardware'},{...noOp,qualified:true},Object.create(TestWitness.prototype),{},undefined]) {
    const path=join(dir,'never-created');
    assert.throws(()=>new PaymentStore(path,{simulationWitness:provider}),code('UNQUALIFIED_WITNESS'));
    assert.equal(existsSync(path),false);
  }
});
test('production rejects even the concrete test backend and cannot enroll it',t=>{
  const dir=temp();t.after(()=>rmSync(dir,{recursive:true,force:true}));const witness=new TestWitness(join(dir,'test-root/tip.sqlite'));
  try {assert.throws(()=>new PaymentStore(join(dir,'state'),{simulationWitness:witness}),code('UNQUALIFIED_WITNESS'));} finally {witness.close();}
  const production=new PaymentStore(join(dir,'state'));
  try {assert.throws(()=>production.enrollSimulationWitness(),code('ROLLBACK_PROTECTION_UNAVAILABLE'));assert.throws(()=>production.assertPaymentExecution(),code('ROLLBACK_PROTECTION_UNAVAILABLE'));} finally {production.close();}
});
test('test-only constructor rejects a no-op and prototype-forged witness',t=>{
  const dir=temp();t.after(()=>rmSync(dir,{recursive:true,force:true}));
  for(const forged of [noOp,Object.create(TestWitness.prototype)]) assert.throws(()=>new SimulationPaymentStore(join(dir,'state'),forged as TestWitness),code('UNREGISTERED_TEST_WITNESS'));
  assert.equal(existsSync(join(dir,'state')),false);
});

test('raw fake ports cannot bypass the public API through the internal engine',t=>{
  const dir=temp();t.after(()=>rmSync(dir,{recursive:true,force:true}));
  for(const forged of [noOp,{},Object.create(TestWitness.prototype)]) {
    assert.throws(()=>createSimulationSession(forged),code('UNREGISTERED_TEST_WITNESS'));
    assert.throws(()=>resolveWitnessSession(forged),code('UNQUALIFIED_WITNESS'));
    assert.throws(()=>Reflect.construct(LedgerEngine,[join(dir,'state'),forged]),code('UNQUALIFIED_WITNESS'));
  }
});
