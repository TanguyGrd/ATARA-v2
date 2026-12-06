import { createHash, timingSafeEqual } from 'node:crypto';
import { closeSync, constants, fstatSync, lstatSync, mkdirSync, openSync } from 'node:fs';
import { resolve, dirname } from 'node:path';
import { fail } from '../../protocol/src/index.ts';
import type { PaymentRequest } from '../../protocol/src/index.ts';

export function hash(value: string): string { return createHash('sha256').update(value).digest('hex'); }
export function tokenHash(token: string): string {
  if (!/^[A-Za-z0-9_-]{43}$/.test(token)) fail('UNAUTHENTICATED', 401);
  return hash(token);
}
export function equalHash(a: string, b: string): boolean {
  return /^[a-f0-9]{64}$/.test(a) && /^[a-f0-9]{64}$/.test(b) && timingSafeEqual(Buffer.from(a, 'hex'), Buffer.from(b, 'hex'));
}
// Fixed field order and domain separator; SHA-256 is a standard hash, not a
// signature. Approval authenticity comes from the separate OS owner boundary.
export function paymentDigest(p: PaymentRequest): string {
  return hash(JSON.stringify(['atara-payment-v1',p.version,p.requestId,p.paymentId,p.policyId,p.agentId,p.nonce,p.network,p.asset,p.recipient,p.amountAtomic,p.maxFeeAtomic,p.createdAt,p.expiresAt]));
}
export function privateDirectory(path: string, socketGroup?: number): string {
  const dir = resolve(path);
  mkdirSync(dir, { mode: socketGroup === undefined ? 0o700 : 0o750, recursive: true });
  const stat = lstatSync(dir);
  if (socketGroup !== undefined && (!Number.isSafeInteger(socketGroup) || socketGroup < 0 || socketGroup !== process.getgid?.() || stat.gid !== socketGroup)) fail('UNSAFE_SOCKET_GROUP', 503);
  const allowedMode = socketGroup === undefined ? 0o700 : 0o750;
  if (!stat.isDirectory() || stat.isSymbolicLink() || (stat.mode & 0o777) !== allowedMode || stat.uid !== process.getuid?.()) fail('UNSAFE_STATE_DIRECTORY', 503);
  // Reject symlink ancestors as well. Trusted owner must control the parent.
  let parent = dirname(dir);
  while (parent !== dirname(parent)) {
    if (lstatSync(parent).isSymbolicLink()) fail('UNSAFE_STATE_DIRECTORY', 503);
    parent = dirname(parent);
  }
  return dir;
}
export function privateFile(path: string): void {
  const fd = openSync(path, constants.O_CREAT | constants.O_RDWR | constants.O_NOFOLLOW, 0o600);
  try {
    const stat = fstatSync(fd);
    if (!stat.isFile() || stat.nlink !== 1 || (stat.mode & 0o077) !== 0 || stat.uid !== process.getuid?.()) fail('UNSAFE_STATE_FILE', 503);
  } finally { closeSync(fd); }
}

// No arbitrary free text, request values or identifiers can enter this event.
export function operationalEvent(event: 'gateway_started' | 'gateway_started_blocked' | 'gateway_stopped'): string {
  return JSON.stringify({ event, mode: 'simulation' });
}
