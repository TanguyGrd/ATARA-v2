/**
 * ATARA Lab — example of an EXTERNAL agent calling the REST API.
 * Pure Node.js 22+, no AI model and no blockchain payments.
 *
 * In local PowerShell:
 *   $env:ATARA_AGENT_TOKEN="paste-token-privately"
 *   node examples/agent-client.mjs
 *   Remove-Item Env:ATARA_AGENT_TOKEN
 *
 * Never put an agent token in source code, GitHub, or chat.
 */
import { randomUUID } from "node:crypto";

const url = process.env.ATARA_API_URL ?? "http://127.0.0.1:4173";
const agentToken = process.env.ATARA_AGENT_TOKEN;
if (!agentToken || !/^[a-f0-9]{64}$/.test(agentToken)) {
  throw new Error("Set ATARA_AGENT_TOKEN in your local environment; do not commit secrets");
}
if (!new URL(url).hostname.match(/^(127\.0\.0\.1|localhost)$/)) {
  throw new Error("Example client is local-only to avoid exposing a token to an untrusted server");
}
async function call(path, method, body) {
  const response = await fetch(url + path, {
    method,
    headers: {
      Authorization: "Bearer " + agentToken,
      ...(body ? { "Content-Type": "application/json" } : {}),
    },
    body: body ? JSON.stringify(body) : undefined,
  });
  const result = await response.json();
  if (response.status === 401) throw new Error("Invalid or revoked agent token");
  return { status: response.status, result };
}
const permissions = await call("/v1/permissions", "GET");
if (permissions.status !== 200 || permissions.result.status !== "active") {
  throw new Error("Agent is not authorized or authorization has expired");
}
console.log("Budget fictif restant:", permissions.result.available);
console.log("Destinataire autorisé:", permissions.result.recipient);
const payment = await call("/v1/payments", "POST", {
  amount: "1",
  recipient: permissions.result.recipient,
  idempotencyKey: "example-" + randomUUID(),
});
console.log("Réponse:", payment.status, payment.result.request?.status ?? payment.result.error);
console.log("Simulation uniquement : aucun paiement USDC ou transaction blockchain.");
