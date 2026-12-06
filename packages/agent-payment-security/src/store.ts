import '../../../scripts/runtime-guard.mjs';
import { LedgerEngine } from './ledger-engine.ts';
import { fail } from '../../protocol/src/index.ts';
export type { PaymentState, Receipt } from './ledger-engine.ts';

// Production API: no injectable witness or test-mode option. A real root must
// pass a separate, audited qualification/enrollment process; none is qualified.
export class PaymentStore extends LedgerEngine {
  constructor(directory: string, ...unsupported: unknown[]) {
    // Reject before opening or migrating any state, including genuine test objects.
    if (unsupported.length !== 0) fail('UNQUALIFIED_WITNESS',503);
    super(directory);
  }
  override enrollSimulationWitness(): void { fail('ROLLBACK_PROTECTION_UNAVAILABLE',503); }
}
