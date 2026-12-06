import { createRequire } from 'node:module';
import { fail } from '../../protocol/src/index.ts';
export type Checkpoint = { walletId: string; sequence: string; digest: string };
export interface WitnessPort {
  enroll(initial: Checkpoint): void;
  verify(current: Checkpoint): void;
  advance(previous: Checkpoint, next: Checkpoint): void;
  close(): void;
}
export interface SimulationWitness extends WitnessPort { readonly assurance: 'simulation-only'; }
// Software session identity ONLY, never hardware attestation or production qualification.
const sessions = new WeakMap<object,WitnessPort>();
const require = createRequire(import.meta.url);
export function createSimulationSession(witness: unknown): object {
  // The concrete backend and binding checks live exclusively in test tooling,
  // absent from gateway/agent images. No arbitrary interface implementation is registered.
  let bind: (value: unknown)=>WitnessPort;
  try { bind = require('../../../tests/support/simulation-witness.ts').bindKnownTestWitness; }
  catch { fail('SIMULATION_TOOLING_UNAVAILABLE',503); }
  const port=bind(witness);const session=Object.freeze({});sessions.set(session,port);return session;
}
export function resolveWitnessSession(session: unknown): WitnessPort {
  if(!session || typeof session!=='object') fail('UNQUALIFIED_WITNESS',503);
  const port=sessions.get(session);if(!port)fail('UNQUALIFIED_WITNESS',503);return port;
}
