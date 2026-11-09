// Reference protocol only: no qualified non-rollbackable provider is shipped.
// The only implementation in this repository lives under tests/support and
// explicitly models an independent authority for disposable simulations.
export type Checkpoint = { walletId: string; sequence: string; digest: string };
export interface SimulationWitness {
  readonly assurance: 'simulation-only';
  enroll(initial: Checkpoint): void;
  verify(current: Checkpoint): void;
  advance(previous: Checkpoint, next: Checkpoint): void;
  close(): void;
}
