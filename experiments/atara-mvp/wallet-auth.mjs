/**
 * Wallet-agnostic EVM owner sign-in for the ATARA local DEMO.
 *
 * EIP-1193 is a wallet-provider interface. EIP-4361 (SIWE) is authentication:
 * the signature grants NO wallet transfers, approvals or delegate permissions.
 *
 * This prototype verifies EOA signatures only. Smart-contract wallets (EIP-1271)
 * need an RPC-backed verification implementation before they can log in.
 */
import { randomBytes } from "node:crypto";
import { createSiweMessage } from "viem/siwe";
import { getAddress, verifyMessage } from "viem";

const CHALLENGE_LIFETIME_MS = 5 * 60 * 1000;
const CHALLENGE_LIMIT = 1000;
const ADDRESS = /^0x[a-fA-F0-9]{40}$/;
const HEX_SIGNATURE = /^0x(?:[a-fA-F0-9]{128}|[a-fA-F0-9]{130})$/;

function issueError(status, code, message) {
  const error = new Error(message);
  error.status = status;
  error.code = code;
  return error;
}

export function createWalletChallenges() {
  const challenges = new Map();

  function prune() {
    for (const [nonce, value] of challenges) {
      if (value.expiresAt <= Date.now()) challenges.delete(nonce);
    }
  }

  function prepare({ address, chainId, host }) {
    prune();
    if (challenges.size >= CHALLENGE_LIMIT) {
      throw issueError(429, "challenge_limit", "Trop de signatures en attente.");
    }
    if (!ADDRESS.test(String(address ?? ""))) {
      throw issueError(400, "wallet_address", "Adresse de wallet EVM invalide.");
    }
    if (!Number.isSafeInteger(chainId) || chainId < 1 || chainId > 4_294_967_295) {
      throw issueError(400, "wallet_chain", "Identifiant de réseau EVM invalide.");
    }
    // This prototype runs on loopback by default, no proxy support.
    if (typeof host !== "string" || !/^(?:localhost|127\.0\.0\.1|\[::1\]):\d{1,5}$/.test(host)) {
      throw issueError(400, "wallet_host", "L'authentification wallet est limitée au serveur local.");
    }
    const checksumAddress = getAddress(address);
    const issuedAt = new Date();
    const expirationTime = new Date(Date.now() + CHALLENGE_LIFETIME_MS);
    const nonce = randomBytes(16).toString("hex");
    const message = createSiweMessage({
      domain: host,
      address: checksumAddress,
      statement: "Connexion a ATARA Lab. Cette signature ne permet aucun paiement ni aucune delegation.",
      uri: "http://" + host,
      version: "1",
      chainId,
      nonce,
      issuedAt,
      expirationTime,
    });
    challenges.set(nonce, {
      address: checksumAddress,
      chainId,
      message,
      expiresAt: expirationTime.getTime(),
    });
    return { nonce, message, expiresAt: expirationTime.toISOString(), address: checksumAddress };
  }

  async function verify({ nonce, signature }) {
    const challenge = challenges.get(String(nonce ?? ""));
    // One-time challenge even on invalid signature, to prevent retries/replay.
    challenges.delete(String(nonce ?? ""));
    if (!challenge || challenge.expiresAt <= Date.now()) {
      throw issueError(401, "wallet_challenge", "Défi expiré ou déjà utilisé.");
    }
    if (!HEX_SIGNATURE.test(String(signature ?? ""))) {
      throw issueError(401, "wallet_signature", "Signature incorrecte.");
    }
    let valid = false;
    try {
      valid = await verifyMessage({
        address: challenge.address,
        message: challenge.message,
        signature,
      });
    } catch {
      valid = false;
    }
    if (!valid) throw issueError(401, "wallet_signature", "La signature ne correspond pas au wallet demandé.");
    return { address: challenge.address, chainId: challenge.chainId, method: "wallet_eoa" };
  }

  return { prepare, verify };
}
