import { join, dirname } from 'node:path';
import { PaymentStore } from '../../packages/agent-payment-security/src/store.ts';
import type { PaymentRequest } from '../../packages/protocol/src/index.ts';
import { TestWitness, SimulationPaymentStore } from './simulation-witness.ts';
process.once('message',(m:{state:string;token:string;payment:PaymentRequest;now:number})=>{
  const witness=new TestWitness(join(dirname(m.state),'independent-test-witness/tip.sqlite'));
  witness.afterAdvance=()=>process.exit(0);
  const store=new SimulationPaymentStore(m.state,witness);
  store.reserve(m.token,m.payment,m.now);process.exit(2);
});
