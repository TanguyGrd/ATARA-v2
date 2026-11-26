/**
 * ATARA Lab — interactive LOCAL sandbox for human → agent authorization.
 *
 * IMPORTANT: transactions here are SIMULATED and NOT submitted to any
 * blockchain. Policies are SERVER-ENFORCED only. It is NOT an audited wallet,
 * a production financial service, or a substitute for MetaMask contract caveats.
 *
 * The real contract test remains isolated in ../phase0-base-sepolia.
 */
import { createServer } from "node:http";
import { randomBytes, createHash, timingSafeEqual } from "node:crypto";
import { readFile, writeFile, rename, mkdir } from "node:fs/promises";
import { dirname, resolve, join } from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";
import { createWalletChallenges } from "./wallet-auth.mjs";

const ROOT = dirname(fileURLToPath(import.meta.url));
const STATIC = join(ROOT, "public");
const MAX_BODY = 32_768;
const TOKEN_TTL_MS = 8 * 60 * 60 * 1000;
const MAX_USDC = 10_000_000_000n; // 10,000 test units with six decimals
const DEMO_RECIPIENT = "0x1111111111111111111111111111111111111111";
const ADDRESS = /^0x[a-fA-F0-9]{40}$/;
const uuid = () => randomBytes(16).toString("hex");
const secret = () => randomBytes(32).toString("hex");
const hash = value => createHash("sha256").update(value).digest("hex");
const iso = () => new Date().toISOString();

function problem(status, error, message) {
  const err = new Error(message);
  err.status = status;
  err.code = error;
  return err;
}
function units(input, label = "montant") {
  const value = String(input ?? "");
  if (!/^(?:0|[1-9]\d{0,4})(?:\.\d{1,6})?$/.test(value)) {
    throw problem(400, "invalid_amount", label + " : nombre décimal positif, maximum 6 décimales et 10 000.");
  }
  const parts = value.split(".");
  const amount = BigInt(parts[0]) * 1_000_000n + BigInt((parts[1] ?? "").padEnd(6, "0"));
  if (amount < 1n || amount > MAX_USDC) throw problem(400, "invalid_amount", label + " hors limites.");
  return Number(amount);
}
function format(amountUnits) {
  const u = BigInt(amountUnits ?? 0);
  const whole = u / 1_000_000n;
  const fraction = (u % 1_000_000n).toString().padStart(6, "0").replace(/0+$/, "");
  return whole.toString() + (fraction ? "." + fraction : "");
}
function authToken(req) {
  const header = req.headers.authorization ?? "";
  const match = /^Bearer ([a-f0-9]{64})$/.exec(header);
  return match?.[1] ?? null;
}
async function jsonBody(req) {
  if (!(req.headers["content-type"] ?? "").toLowerCase().startsWith("application/json")) {
    throw problem(415, "content_type", "Content-Type application/json requis.");
  }
  let content = "";
  for await (const chunk of req) {
    content += chunk.toString();
    if (Buffer.byteLength(content) > MAX_BODY) throw problem(413, "too_large", "Requête trop volumineuse.");
  }
  try {
    const parsed = JSON.parse(content);
    if (!parsed || Array.isArray(parsed) || typeof parsed !== "object") throw new Error("object required");
    return parsed;
  } catch {
    throw problem(400, "invalid_json", "JSON incorrect.");
  }
}
function send(res, status, obj) {
  res.writeHead(status, {
    "Content-Type": "application/json; charset=utf-8",
    "Cache-Control": "no-store",
    "X-Content-Type-Options": "nosniff",
    "Referrer-Policy": "no-referrer",
    "X-Frame-Options": "DENY",
  });
  res.end(JSON.stringify(obj));
}
function compactAgent(agent, requests) {
  const spent = requests.filter(r => r.agentId === agent.id && r.status === "accepted")
    .reduce((sum, r) => sum + r.amountUnits, 0);
  const reserved = requests.filter(r => r.agentId === agent.id && r.status === "pending")
    .reduce((sum, r) => sum + r.amountUnits, 0);
  return {
    id: agent.id,
    name: agent.name,
    recipient: agent.recipient,
    budget: format(agent.budgetUnits),
    spent: format(spent),
    pending: format(reserved),
    available: format(agent.budgetUnits - spent - reserved),
    perPayment: format(agent.perPaymentUnits),
    approvalAbove: agent.approvalAboveUnits === null ? null : format(agent.approvalAboveUnits),
    expiresAt: agent.expiresAt,
    createdAt: agent.createdAt,
    revokedAt: agent.revokedAt,
    status: agent.revokedAt ? "revoked" : new Date(agent.expiresAt).getTime() <= Date.now() ? "expired" : "active",
    enforcement: "server_only_demo",
  };
}
function compactRequest(r) {
  return {
    id: r.id, agentId: r.agentId, amount: format(r.amountUnits),
    recipient: r.recipient, status: r.status, reason: r.reason ?? null,
    createdAt: r.createdAt, decidedAt: r.decidedAt ?? null,
    idempotencyKey: r.idempotencyKey,
    simulated: true, transactionHash: null, enforcedBy: "ATARA_DEMO_SERVER",
  };
}
const emptyState = () => ({ version: 1, agents: [], requests: [] });

export async function createMvpApp({
  dataFile = join(ROOT, ".data", "state.json"),
  adminCode = process.env.ATARA_ADMIN_CODE ?? secret(),
} = {}) {
  if (!adminCode || String(adminCode).length < 16) {
    throw new Error("ATARA_ADMIN_CODE must contain at least 16 characters");
  }
  dataFile = resolve(dataFile);
  let state = emptyState();
  try {
    state = JSON.parse(await readFile(dataFile, "utf8"));
    if (state.version !== 1 || !Array.isArray(state.agents) || !Array.isArray(state.requests)) {
      throw new Error("Incompatible or corrupted persistence format");
    }
  } catch (err) {
    if (err.code !== "ENOENT") throw err;
  }
  const sessions = new Map();
  const walletChallenges = createWalletChallenges();
  const loginAttempts = new Map();
  let queue = Promise.resolve();

  async function save() {
    await mkdir(dirname(dataFile), { recursive: true });
    const temporary = dataFile + "." + uuid() + ".tmp";
    await writeFile(temporary, JSON.stringify(state), { mode: 0o600 });
    await rename(temporary, dataFile);
  }
  async function writeTransaction(fn) {
    const previous = queue;
    let unlock;
    queue = new Promise(resolve => { unlock = resolve; });
    await previous;
    try {
      const result = fn(state);
      await save();
      return result;
    } finally {
      unlock();
    }
  }
  function requireOwner(req) {
    const token = authToken(req);
    if (!token) throw problem(401, "owner_auth", "Session propriétaire requise.");
    const session = sessions.get(hash(token));
    if (!session || session.expiresAt < Date.now()) throw problem(401, "owner_auth", "Session expirée.");
    return session;
  }
  // Legacy local demo agents (created before wallet login) are never made visible
  // to arbitrary newly connected wallets.
  function agentOwner(agent) { return agent.ownerId ?? "local:demo"; }
  function requireAgent(req) {
    const token = authToken(req);
    if (!token) throw problem(401, "agent_auth", "Jeton d'agent requis.");
    const tokenHash = hash(token);
    const agent = state.agents.find(a => a.tokenHash === tokenHash);
    if (!agent) throw problem(401, "agent_auth", "Jeton d'agent invalide.");
    if (agent.revokedAt || Date.parse(agent.expiresAt) <= Date.now()) {
      throw problem(401, "agent_revoked_or_expired", "Jeton d'agent révoqué ou expiré.");
    }
    return agent;
  }
  function statusFor(request) {
    return request.status === "pending" ? 202 : request.status === "rejected" ? 403 : 200;
  }
  function sameOrigin(req) {
    const origin = req.headers.origin;
    if (!origin) return true; // API agents and curl have no browser Origin.
    try {
      const a = new URL(origin);
      return a.host === req.headers.host && (a.protocol === "http:" || a.protocol === "https:");
    } catch { return false; }
  }
  const server = createServer(async (req, res) => {
    try {
      const url = new URL(req.url ?? "/", "http://localhost");
      const path = url.pathname;
      const method = req.method ?? "GET";
      if (!sameOrigin(req)) throw problem(403, "origin", "Origine non autorisée.");
      if (path === "/healthz" && method === "GET") return send(res, 200, { status: "ok", mode: "simulated", blockchain: false });
      if (path === "/api/auth/info" && method === "GET") return send(res, 200, {
        app: "ATARA Lab", requiresCode: false, loginMethods: ["wallet_signature_eoa", "local_demo_code"], mode: "simulation_only",
        network: "offline", protection: "server_only", realFunds: false,
      });
      if (path === "/api/auth/wallet/challenge" && method === "POST") {
        const body = await jsonBody(req);
        const challenge = walletChallenges.prepare({
          address: body.address,
          chainId: body.chainId,
          host: req.headers.host,
        });
        return send(res, 200, challenge);
      }
      if (path === "/api/auth/wallet/verify" && method === "POST") {
        const body = await jsonBody(req);
        const identity = await walletChallenges.verify({
          nonce: body.nonce, signature: body.signature,
        });
        const token = secret();
        sessions.set(hash(token), {
          expiresAt: Date.now() + TOKEN_TTL_MS,
          ownerId: "wallet:" + identity.address.toLowerCase(),
          address: identity.address,
          method: identity.method,
          chainId: identity.chainId,
        });
        return send(res, 200, {
          token, expiresInSeconds: TOKEN_TTL_MS / 1000,
          wallet: identity.address,
          authMethod: identity.method,
          onChainPermissionGranted: false,
        });
      }
      if (path === "/api/auth/login" && method === "POST") {
        const ip = req.socket.remoteAddress ?? "local";
        const attempt = loginAttempts.get(ip) ?? { count: 0, until: 0 };
        if (attempt.until > Date.now()) throw problem(429, "rate_limited", "Trop de tentatives. Réessaie plus tard.");
        const body = await jsonBody(req);
        const input = Buffer.from(String(body.code ?? ""));
        const expected = Buffer.from(String(adminCode));
        if (input.length !== expected.length || !timingSafeEqual(input, expected)) {
          attempt.count += 1;
          if (attempt.count >= 6) { attempt.until = Date.now() + 10 * 60 * 1000; attempt.count = 0; }
          loginAttempts.set(ip, attempt);
          throw problem(401, "invalid_code", "Code propriétaire incorrect.");
        }
        loginAttempts.delete(ip);
        const token = secret();
        sessions.set(hash(token), { expiresAt: Date.now() + TOKEN_TTL_MS, ownerId: "local:demo", method: "local_demo_code" });
        return send(res, 200, { token, expiresInSeconds: TOKEN_TTL_MS / 1000 });
      }
      if (path === "/api/auth/logout" && method === "POST") {
        sessions.delete(hash(authToken(req) ?? ""));
        return send(res, 200, { ok: true });
      }
      if (path === "/api/dashboard" && method === "GET") {
        const owner = requireOwner(req);
        const visibleAgents = state.agents.filter(a => agentOwner(a) === owner.ownerId);
        const agentIds = new Set(visibleAgents.map(a => a.id));
        const visibleRequests = state.requests.filter(r => agentIds.has(r.agentId));
        const agents = visibleAgents.map(a => compactAgent(a, visibleRequests));
        return send(res, 200, {
          mode: "simulated", enforcement: "SERVER_ONLY", blockchain: false,
          identity: { method: owner.method, wallet: owner.address ?? null },
          agents, requests: visibleRequests.map(compactRequest).reverse().slice(0, 100),
          summary: {
            totalAgents: agents.length,
            activeAgents: agents.filter(a => a.status === "active").length,
            pending: visibleRequests.filter(r => r.status === "pending").length,
            spent: format(visibleRequests.filter(r => r.status === "accepted")
              .reduce((sum, r) => sum + r.amountUnits, 0)),
          },
        });
      }
      if (path === "/api/agents" && method === "POST") {
        const owner = requireOwner(req);
        const body = await jsonBody(req);
        const name = String(body.name ?? "").trim();
        if (name.length < 2 || name.length > 50) throw problem(400, "name", "Nom entre 2 et 50 caractères.");
        const recipient = String(body.recipient ?? "").trim();
        if (!ADDRESS.test(recipient)) throw problem(400, "recipient", "Adresse EVM de destinataire invalide.");
        const budgetUnits = units(body.budget, "budget");
        const perPaymentUnits = units(body.perPayment, "plafond par paiement");
        if (perPaymentUnits > budgetUnits) throw problem(400, "per_payment", "Plafond supérieur au budget.");
        const approvalAboveUnits = body.approvalAbove === null || body.approvalAbove === ""
          || body.approvalAbove === undefined ? null : units(body.approvalAbove, "seuil d'approbation");
        if (approvalAboveUnits !== null && approvalAboveUnits > perPaymentUnits) {
          throw problem(400, "approval", "Seuil supérieur au plafond par paiement.");
        }
        const end = new Date(String(body.expiresAt ?? ""));
        if (!Number.isFinite(end.getTime()) || end.getTime() <= Date.now()
          || end.getTime() > Date.now() + 31 * 24 * 3600 * 1000) {
          throw problem(400, "expiry", "Expiration future, dans les 31 jours maximum.");
        }
        const agentToken = secret();
        const agent = {
          id: uuid(), name, recipient: recipient.toLowerCase(), budgetUnits, perPaymentUnits,
          approvalAboveUnits, expiresAt: end.toISOString(), createdAt: iso(),
          revokedAt: null, tokenHash: hash(agentToken), ownerId: owner.ownerId,
        };
        await writeTransaction(db => { db.agents.push(agent); });
        return send(res, 201, {
          agent: compactAgent(agent, state.requests),
          agentToken,
          notice: "Secret affiché une fois. Seul un agent ayant ce jeton peut demander des paiements simulés.",
        });
      }
      const revoke = /^\/api\/agents\/([a-f0-9]{32})\/revoke$/.exec(path);
      if (revoke && method === "POST") {
        const owner = requireOwner(req);
        const result = await writeTransaction(db => {
          const agent = db.agents.find(a => a.id === revoke[1] && agentOwner(a) === owner.ownerId);
          if (!agent) throw problem(404, "not_found", "Agent introuvable.");
          if (!agent.revokedAt) agent.revokedAt = iso();
          for (const request of db.requests) {
            if (request.agentId === agent.id && request.status === "pending") {
              request.status = "rejected";
              request.reason = "agent_revoked";
              request.decidedAt = iso();
            }
          }
          return compactAgent(agent, db.requests);
        });
        return send(res, 200, { agent: result, simulated: true, onChainRevocation: false });
      }
      const decision = /^\/api\/requests\/([a-f0-9]{32})\/(approve|reject)$/.exec(path);
      if (decision && method === "POST") {
        const owner = requireOwner(req);
        const result = await writeTransaction(db => {
          const request = db.requests.find(r => r.id === decision[1] && db.agents.some(a => a.id === r.agentId && agentOwner(a) === owner.ownerId));
          if (!request) throw problem(404, "not_found", "Demande introuvable.");
          if (request.status !== "pending") throw problem(409, "already_decided", "Demande déjà décidée.");
          const agent = db.agents.find(a => a.id === request.agentId);
          const expired = agent.revokedAt || Date.parse(agent.expiresAt) <= Date.now();
          request.decidedAt = iso();
          if (decision[2] === "reject" || expired) {
            request.status = "rejected";
            request.reason = expired ? "revoked_or_expired" : "human_rejected";
          } else {
            const committed = db.requests.filter(r => r.agentId === agent.id && r.status === "accepted")
              .reduce((sum, r) => sum + r.amountUnits, 0);
            if (committed + request.amountUnits > agent.budgetUnits) {
              request.status = "rejected"; request.reason = "budget_exceeded";
            } else {
              request.status = "accepted"; request.reason = "human_approved";
            }
          }
          return compactRequest(request);
        });
        return send(res, 200, { request: result });
      }
      if (path === "/v1/permissions" && method === "GET") {
        const agent = requireAgent(req);
        const compact = compactAgent(agent, state.requests);
        return send(res, 200, {
          agentId: agent.id, budget: compact.budget, available: compact.available,
          recipient: compact.recipient, perPayment: compact.perPayment, expiresAt: compact.expiresAt,
          status: compact.status, enforcedBy: "ATARA_DEMO_SERVER", onChain: false,
        });
      }
      if (path === "/v1/payments" && method === "POST") {
        const agent = requireAgent(req);
        const body = await jsonBody(req);
        const idempotencyKey = String(body.idempotencyKey ?? "").trim();
        if (!/^[A-Za-z0-9_-]{8,80}$/.test(idempotencyKey)) {
          throw problem(400, "idempotency", "idempotencyKey obligatoire, 8-80 caractères [A-Za-z0-9_-].");
        }
        const recipient = String(body.recipient ?? "").trim().toLowerCase();
        if (!ADDRESS.test(recipient)) throw problem(400, "recipient", "Adresse EVM invalide.");
        const amountUnits = units(body.amount);
        const fingerprint = hash(recipient + ":" + amountUnits);
        const result = await writeTransaction(db => {
          const previous = db.requests.find(r => r.agentId === agent.id && r.idempotencyKey === idempotencyKey);
          if (previous) {
            if (previous.fingerprint !== fingerprint) throw problem(409, "idempotency_conflict", "Clé réutilisée avec des paramètres différents.");
            return compactRequest(previous);
          }
          const date = iso();
          const r = { id: uuid(), agentId: agent.id, recipient, amountUnits,
            fingerprint, idempotencyKey, createdAt: date, decidedAt: null,
            status: "accepted", reason: null };
          const committed = db.requests.filter(x => x.agentId === agent.id && x.status === "accepted")
            .reduce((sum, x) => sum + x.amountUnits, 0);
          const pending = db.requests.filter(x => x.agentId === agent.id && x.status === "pending")
            .reduce((sum, x) => sum + x.amountUnits, 0);
          if (agent.revokedAt) { r.status = "rejected"; r.reason = "agent_revoked"; }
          else if (Date.parse(agent.expiresAt) <= Date.now()) { r.status = "rejected"; r.reason = "expired"; }
          else if (recipient !== agent.recipient) { r.status = "rejected"; r.reason = "recipient_not_allowed"; }
          else if (amountUnits > agent.perPaymentUnits) { r.status = "rejected"; r.reason = "per_payment_exceeded"; }
          else if (committed + pending + amountUnits > agent.budgetUnits) { r.status = "rejected"; r.reason = "budget_exceeded"; }
          else if (agent.approvalAboveUnits !== null && amountUnits > agent.approvalAboveUnits) {
            r.status = "pending"; r.reason = "human_approval_required";
          }
          if (r.status !== "pending") r.decidedAt = date;
          db.requests.push(r);
          return compactRequest(r);
        });
        return send(res, statusFor(result), { request: result, simulated: true, fundsTransferred: false });
      }
      if (path === "/" || path === "/index.html" || path === "/app.js" || path === "/styles.css") {
        if (method !== "GET") throw problem(405, "method", "Méthode interdite.");
        const filename = path === "/" ? "index.html" : path.slice(1);
        const mime = filename.endsWith(".js") ? "text/javascript" : filename.endsWith(".css")
          ? "text/css" : "text/html";
        const file = await readFile(join(STATIC, filename));
        res.writeHead(200, {
          "Content-Type": mime + "; charset=utf-8",
          "Content-Security-Policy": "default-src 'none'; script-src 'self'; style-src 'self'; connect-src 'self'; img-src 'self' data:; base-uri 'none'; form-action 'self'; frame-ancestors 'none'",
          "X-Content-Type-Options": "nosniff",
          "Referrer-Policy": "no-referrer",
          "X-Frame-Options": "DENY",
          "Cache-Control": "no-store",
        });
        return res.end(file);
      }
      throw problem(404, "not_found", "Route introuvable.");
    } catch (error) {
      if (error.code === "ENOENT") return send(res, 404, { error: "not_found" });
      if (!error.status) console.error("[ATARA Lab] Internal error:", error);
      return send(res, error.status ?? 500, {
        error: error.code ?? "server_error",
        message: error.status ? error.message : "Erreur interne.",
      });
    }
  });
  return { server, adminCode, dataFile };
}

if (process.argv[1] && pathToFileURL(resolve(process.argv[1])).href === import.meta.url) {
  const host = process.env.ATARA_HOST ?? "127.0.0.1";
  if (host !== "127.0.0.1" && host !== "::1" && process.env.ATARA_ALLOW_NONLOCAL !== "true") {
    throw new Error("Refusing public bind without ATARA_ALLOW_NONLOCAL=true. This app is a DEMO, not production.");
  }
  const port = Number(process.env.PORT ?? 4173);
  const app = await createMvpApp();
  app.server.listen(port, host, () => {
    console.log("ATARA Lab — SIMULATION ONLY — http://" + host + ":" + port);
    if (!process.env.ATARA_ADMIN_CODE) {
      console.log("Code propriétaire local (NE PAS PARTAGER): " + app.adminCode);
    } else {
      console.log("Code propriétaire: utilise ATARA_ADMIN_CODE configuré localement.");
    }
    console.log("Aucun paiement blockchain. Aucun actif réel. Un seul utilisateur.");
  });
}
