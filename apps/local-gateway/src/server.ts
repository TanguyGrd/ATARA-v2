import { createServer } from 'node:http';
import type { IncomingMessage, Server } from 'node:http';
import { chmodSync, existsSync } from 'node:fs';
import { join } from 'node:path';
import { PaymentError, fail } from '../../../packages/protocol/src/index.ts';
import { privateDirectory } from '../../../packages/privacy-infrastructure/src/index.ts';
import type { PaymentService } from '../../../packages/agent-payment-security/src/service.ts';

const BODY_LIMIT = 8192;
async function body(req: IncomingMessage): Promise<unknown> {
  let size = 0;
  const chunks: Buffer[] = [];
  for await (const chunk of req) {
    size += chunk.length;
    if (size > BODY_LIMIT) fail('BODY_TOO_LARGE', 413);
    chunks.push(Buffer.from(chunk));
  }
  try { return JSON.parse(Buffer.concat(chunks).toString('utf8')); }
  catch { fail('INVALID_JSON', 400); }
}

export async function startGateway(service: PaymentService, socketDirectory: string, socketGroup?: number): Promise<{ server: Server; socketPath: string }> {
  const dir = privateDirectory(socketDirectory, socketGroup);
  const socketPath = join(dir,'gateway.sock');
  // Never unlink an existing/live socket automatically.
  if (existsSync(socketPath)) fail('SOCKET_ALREADY_EXISTS', 503);
  const server = createServer({ maxHeaderSize: 4096, requestTimeout: 5000, headersTimeout: 5000 }, async (req,res) => {
    res.setHeader('Content-Type','application/json');
    res.setHeader('Cache-Control','no-store');
    res.setHeader('X-Content-Type-Options','nosniff');
    try {
      if (req.headers.origin !== undefined || req.headers['sec-fetch-site'] !== undefined) fail('BROWSER_REQUEST_DENIED');
      const header = req.headers.authorization;
      const authHeaders = req.rawHeaders.filter((_, i) => i % 2 === 0 && req.rawHeaders[i]?.toLowerCase() === 'authorization').length;
      if (authHeaders !== 1 || !header || !/^Bearer [A-Za-z0-9_-]{43}$/.test(header)) fail('UNAUTHENTICATED', 401);
      const token = header.slice(7);
      service.authenticate(token);
      if (req.method === 'POST' && req.url === '/v1/payments') {
        if (req.headers['content-type'] !== 'application/json' || req.headers['content-encoding']) fail('UNSUPPORTED_CONTENT_TYPE', 415);
        if (Number(req.headers['content-length'] ?? 0) > BODY_LIMIT) fail('BODY_TOO_LARGE', 413);
        const result = await service.pay(token,await body(req));
        res.writeHead(201).end(JSON.stringify(result));
      } else if (req.method === 'GET' && /^\/v1\/payments\/[A-Za-z0-9_-]{8,80}$/.test(req.url ?? '')) {
        res.writeHead(200).end(JSON.stringify(service.status(token,req.url!.slice('/v1/payments/'.length))));
      } else { fail('ROUTE_NOT_FOUND', 404); }
    } catch (error) {
      const known = error instanceof PaymentError;
      res.writeHead(known ? error.status : 503).end(JSON.stringify({ error: known ? error.code : 'SERVICE_UNAVAILABLE', mode: 'simulation' }));
    }
  });
  server.maxConnections = 32;
  server.maxRequestsPerSocket = 16;
  server.setTimeout(5000, socket => socket.destroy());
  await new Promise<void>((resolve,reject) => {
    server.once('error',reject);
    server.listen(socketPath,() => {
      try { chmodSync(socketPath,socketGroup === undefined ? 0o600 : 0o660); resolve(); }
      catch (error) { server.close(); reject(error); }
    });
  });
  return { server, socketPath };
}
