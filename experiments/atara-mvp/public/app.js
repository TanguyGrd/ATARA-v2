"use strict";
// ATARA Lab: local interactive dashboard. All USDC amounts are simulated.
const $ = selector => document.querySelector(selector);
const $$ = selector => [...document.querySelectorAll(selector)];
const state = { token: sessionStorage.getItem("atara_owner_session"), data: null, secret: null, walletProvider: null, walletAddress: null };
const labels = {
  accepted: "Autorisé (simulé)", rejected: "Refusé", pending: "Validation requise",
  active: "Actif", expired: "Expiré", revoked: "Révoqué",
};
const reasons = {
  agent_revoked: "Agent révoqué", expired: "Autorisation expirée",
  recipient_not_allowed: "Destinataire interdit", per_payment_exceeded: "Montant par opération dépassé",
  budget_exceeded: "Budget cumulé dépassé", human_approval_required: "Approbation humaine",
  human_approved: "Approuvé par l'humain", human_rejected: "Refus humain",
  revoked_or_expired: "Agent révoqué ou expiré",
};
const demoRecipient = "0x1111111111111111111111111111111111111111";
function make(tag, className, text) {
  const element = document.createElement(tag);
  if (className) element.className = className;
  if (text !== undefined) element.textContent = String(text);
  return element;
}
function append(parent, ...children) { parent.append(...children); return parent; }
function shortAddress(value) { return value ? value.slice(0, 7) + "…" + value.slice(-5) : "—"; }
function stamp(date) { return date ? new Date(date).toLocaleString("fr-FR", { dateStyle: "short", timeStyle: "short" }) : "—"; }
function toast(message, error = false) {
  const box = $("#notice");
  box.textContent = message;
  box.classList.remove("hidden");
  box.style.borderColor = error ? "#9b5166" : "#43666d";
  clearTimeout(toast.timer);
  toast.timer = setTimeout(() => box.classList.add("hidden"), 6500);
}
async function api(path, { method = "GET", body = null, owner = true, agentToken = null } = {}) {
  const headers = {};
  if (body !== null) headers["Content-Type"] = "application/json";
  const token = agentToken ?? (owner ? state.token : null);
  if (token) headers.Authorization = "Bearer " + token;
  const response = await fetch(path, {
    method, headers, body: body === null ? undefined : JSON.stringify(body),
    credentials: "same-origin", cache: "no-store",
  });
  let result;
  try { result = await response.json(); } catch { throw new Error("Réponse serveur invalide."); }
  if (!response.ok && !result.request) {
    if (response.status === 401 && owner && path !== "/api/auth/login") {
      sessionStorage.removeItem("atara_owner_session"); state.token = null;
      $("#shell").classList.add("hidden"); $("#login").classList.remove("hidden");
    }
    throw new Error(result.message ?? result.error ?? "Erreur réseau");
  }
  return { ok: response.ok, status: response.status, ...result };
}
async function loadDashboard() {
  if (!state.token) return;
  try {
    const result = await api("/api/dashboard");
    state.data = result;
    render(result);
  } catch (error) { toast(error.message, true); }
}
function section(view) {
  $$(".view").forEach(element => element.classList.toggle("hidden", element.id !== "view-" + view));
  $$(".nav-item").forEach(element => element.classList.toggle("active", element.dataset.view === view));
  const crumbs = { overview: "Vue globale", agents: "Mes agents", activity: "Activité", developer: "Développeurs" };
  $("#breadcrumb-title").textContent = crumbs[view] ?? "Vue globale";
  window.scrollTo(0, 0);
}
function agentName(id) {
  return state.data?.agents.find(agent => agent.id === id)?.name ?? "Agent";
}
function renderAgent(agent) {
  const card = make("article", "agent-card");
  const title = make("div", "agent-top");
  const avatar = make("div", "agent-avatar", "⬡");
  const titleWrap = make("div");
  append(titleWrap, make("div", "agent-name", agent.name), make("div", "agent-status " + (agent.status !== "active" ? agent.status : ""), labels[agent.status]));
  append(title, avatar, titleWrap);
  const budget = make("div", "agent-cash");
  append(budget, make("strong", "", agent.spent + " USDC*"), make("small", "", "/ " + agent.budget + " autorisés"));
  const bar = make("div", "progress");
  const fill = make("div");
  const ratio = Number(agent.budget) > 0 ? 100 * Number(agent.spent) / Number(agent.budget) : 0;
  fill.style.width = Math.max(0, Math.min(100, ratio)) + "%";
  bar.append(fill);
  const meta = make("div", "agent-meta");
  append(meta, make("span", "", "Disponible : " + agent.available), make("span", "", "Expire : " + stamp(agent.expiresAt)));
  const foot = make("div", "agent-foot");
  const revoke = make("button", "revoker", agent.status === "revoked" ? "Déjà révoqué" : "Révoquer");
  revoke.disabled = agent.status !== "active";
  revoke.addEventListener("click", async () => {
    if (!confirm("Révoquer définitivement le jeton de " + agent.name + " ? Les paiements simulés en attente seront refusés.")) return;
    revoke.disabled = true;
    try {
      await api("/api/agents/" + agent.id + "/revoke", { method: "POST" });
      toast("Agent révoqué côté serveur. Aucune transaction blockchain n'a été émise.");
      await loadDashboard();
    } catch (error) { toast(error.message, true); revoke.disabled = false; }
  });
  append(foot, make("span", "", "Destinataire " + shortAddress(agent.recipient)), revoke);
  append(card, title, budget, append(bar, fill), meta, foot);
  return card;
}
function renderAgents(container, agents) {
  container.replaceChildren();
  if (!agents.length) {
    const empty = make("div", "empty");
    append(empty, make("strong", "", "Aucun agent pour l'instant"),
      make("p", "", "Créez votre premier agent pour définir un budget, des limites et un destinataire."));
    container.append(empty);
    return;
  }
  agents.forEach(agent => container.append(renderAgent(agent)));
}
function statusChip(status) {
  return make("span", "status-chip " + status, labels[status] ?? status);
}
function renderTable(body, requests, extended) {
  body.replaceChildren();
  if (!requests.length) {
    const row = make("tr"), cell = make("td", "table-empty", "Aucune opération pour le moment.");
    cell.colSpan = extended ? 6 : 4;
    body.append(append(row, cell));
    return;
  }
  requests.forEach(request => {
    const row = make("tr");
    append(row, make("td", "", agentName(request.agentId)));
    if (extended) append(row, make("td", "", shortAddress(request.recipient)));
    append(row, make("td", "", request.amount + " USDC*"),
      append(make("td"), statusChip(request.status)));
    if (extended) {
      const action = make("td");
      if (request.status === "pending") {
        const buttons = make("div", "table-actions");
        for (const [decision, label, klass] of [["approve", "Accepter", ""], ["reject", "Refuser", "deny"]]) {
          const button = make("button", "tiny-btn " + klass, label);
          button.addEventListener("click", async () => {
            button.disabled = true;
            try {
              await api("/api/requests/" + request.id + "/" + decision, { method: "POST" });
              toast(decision === "approve" ? "Paiement fictif autorisé." : "Demande refusée.");
              await loadDashboard();
            } catch (error) { toast(error.message, true); button.disabled = false; }
          });
          buttons.append(button);
        }
        action.append(buttons);
      } else {
        action.textContent = request.reason ? reasons[request.reason] ?? request.reason : "—";
      }
      row.append(action);
    }
    row.append(make("td", "", stamp(request.createdAt)));
    body.append(row);
  });
}
function render(data) {
  state.walletAddress = data.identity?.wallet ?? null;
  $("#connected-wallet").textContent = data.identity?.wallet
    ? shortAddress(data.identity.wallet)
    : "Espace démo local";
  $("#stat-active").textContent = data.summary.activeAgents;
  $("#stat-spent").textContent = data.summary.spent;
  $("#stat-pending").textContent = data.summary.pending;
  renderAgents($("#overview-agents"), data.agents.slice(0, 3));
  renderAgents($("#all-agents"), data.agents);
  renderTable($("#overview-activity"), data.requests.slice(0, 6), false);
  renderTable($("#activity-full"), data.requests, true);
}
function showModal(id, show) {
  $(id).classList.toggle("hidden", !show);
  if (show && id === "#create-modal") {
    const expiration = new Date(Date.now() + 3 * 24 * 3600 * 1000);
    const local = new Date(expiration.getTime() - expiration.getTimezoneOffset() * 60000);
    $("#expires").value = local.toISOString().slice(0, 16);
  }
}
function hexUtf8(message) {
  return "0x" + Array.from(new TextEncoder().encode(message),
    byte => byte.toString(16).padStart(2, "0")).join("");
}
async function walletSignIn() {
  const button = $("#wallet-login");
  const error = $("#wallet-login-error");
  error.textContent = "";
  button.disabled = true;
  try {
    const provider = window.ethereum;
    if (!provider?.request) {
      throw new Error("Aucun wallet EVM détecté. Ouvrez ATARA dans un navigateur avec MetaMask ou Rabby.");
    }
    const addresses = await provider.request({ method: "eth_requestAccounts" });
    if (!Array.isArray(addresses) || typeof addresses[0] !== "string") {
      throw new Error("Le wallet n'a fourni aucune adresse.");
    }
    const address = addresses[0];
    const chainIdHex = await provider.request({ method: "eth_chainId" });
    const chainId = Number.parseInt(chainIdHex, 16);
    if (!Number.isSafeInteger(chainId) || chainId < 1) {
      throw new Error("Réseau EVM invalide.");
    }
    // The server issues the exact EIP-4361 message. We don't invent or alter it.
    const challenge = await api("/api/auth/wallet/challenge", {
      method: "POST", owner: false, body: { address, chainId },
    });
    // A personal_sign signature proves control of the wallet. No tx is sent.
    const signature = await provider.request({
      method: "personal_sign", params: [hexUtf8(challenge.message), address],
    });
    const verified = await api("/api/auth/wallet/verify", {
      method: "POST", owner: false,
      body: { nonce: challenge.nonce, signature },
    });
    state.token = verified.token;
    state.walletProvider = provider;
    state.walletAddress = verified.wallet;
    sessionStorage.setItem("atara_owner_session", verified.token);
    $("#login").classList.add("hidden");
    $("#shell").classList.remove("hidden");
    section("overview");
    await loadDashboard();
    if (!provider.__ataraListenersAdded && typeof provider.on === "function") {
      provider.__ataraListenersAdded = true;
      // Changing addresses or chain invalidates the current browser session.
      // The server keeps its 8-hour session only until logout or expiration.
      const disconnectIfWallet = () => {
        if (state.walletAddress) {
          void logoutSession();
          toast("Wallet modifié : reconnecte-toi pour confirmer ton identité.");
        }
      };
      provider.on("accountsChanged", disconnectIfWallet);
      provider.on("chainChanged", disconnectIfWallet);
    }
  } catch (err) {
    error.textContent = err?.message ?? "La connexion wallet a échoué.";
  } finally {
    button.disabled = false;
  }
}
async function logoutSession() {
  try { if (state.token) await api("/api/auth/logout", { method: "POST" }); } catch {}
  state.token = null; state.data = null; state.walletAddress = null;
  sessionStorage.removeItem("atara_owner_session");
  $("#shell").classList.add("hidden");
  $("#login").classList.remove("hidden");
}
$("#wallet-login").addEventListener("click", walletSignIn);
$("#login-form").addEventListener("submit", async event => {
  event.preventDefault();
  $("#login-error").textContent = "";
  try {
    const result = await api("/api/auth/login", {
      owner: false, method: "POST", body: { code: $("#owner-code").value },
    });
    state.token = result.token;
    sessionStorage.setItem("atara_owner_session", result.token);
    $("#owner-code").value = "";
    $("#login").classList.add("hidden"); $("#shell").classList.remove("hidden");
    section("overview");
    await loadDashboard();
  } catch (error) { $("#login-error").textContent = error.message; }
});
$("#logout").addEventListener("click", logoutSession);
document.addEventListener("click", event => {
  const button = event.target.closest("[data-view],[data-action]");
  if (!button) return;
  if (button.dataset.view) section(button.dataset.view);
  if (button.dataset.action === "open-create") showModal("#create-modal", true);
  if (button.dataset.action === "close-modal") showModal("#create-modal", false);
  if (button.dataset.action === "close-secret") {
    state.secret = null;
    $("#agent-secret").textContent = "";
    showModal("#secret-modal", false);
  }
});
$("#create-form").addEventListener("submit", async event => {
  event.preventDefault();
  const form = event.currentTarget;
  const elements = form.elements;
  const button = form.querySelector('button[type="submit"]');
  button.disabled = true;
  try {
    const body = {
      name: elements.namedItem("name").value.trim(),
      budget: elements.namedItem("budget").value.trim().replace(",", "."),
      perPayment: elements.namedItem("perPayment").value.trim().replace(",", "."),
      approvalAbove: elements.namedItem("approvalAbove").value.trim().replace(",", "."),
      recipient: elements.namedItem("recipient").value.trim(),
      expiresAt: new Date(elements.namedItem("expiresAt").value).toISOString(),
    };
    const result = await api("/api/agents", { method: "POST", body });
    state.secret = result.agentToken;
    $("#agent-secret").textContent = result.agentToken;
    $("#payment-token").value = result.agentToken;
    $("#payment-recipient").value = result.agent.recipient;
    showModal("#create-modal", false);
    showModal("#secret-modal", true);
    form.reset();
    await loadDashboard();
  } catch (error) { toast(error.message, true); }
  finally { button.disabled = false; }
});
$("#copy-token").addEventListener("click", async () => {
  if (!state.secret) return;
  try { await navigator.clipboard.writeText(state.secret); toast("Jeton copié. Ne le partage pas publiquement."); }
  catch { toast("Copie le jeton manuellement.", true); }
});
$("#payment-form").addEventListener("submit", async event => {
  event.preventDefault();
  const button = event.currentTarget.querySelector('button[type="submit"]');
  button.disabled = true;
  $("#payment-result").classList.add("hidden");
  try {
    const result = await api("/v1/payments", {
      owner: false, method: "POST", agentToken: $("#payment-token").value.trim(),
      body: {
        recipient: $("#payment-recipient").value.trim(),
        amount: $("#payment-amount").value.trim().replace(",", "."),
        idempotencyKey: $("#payment-idempotency").value.trim(),
      },
    });
    const details = {
      status: result.request.status, reason: reasons[result.request.reason] ?? result.request.reason,
      amount: result.request.amount, recipient: result.request.recipient,
      paidOnChain: false, fundsTransferred: false, transactionHash: null,
      id: result.request.id,
    };
    $("#payment-result").textContent = JSON.stringify(details, null, 2);
    $("#payment-result").classList.remove("hidden");
    $("#payment-idempotency").value = crypto.randomUUID().replace(/-/g, "");
    await loadDashboard();
    if (result.status === 403) toast("Opération refusée : " + details.reason, true);
    else if (result.status === 202) toast("Demande transmise pour approbation humaine.");
    else toast("Opération fictive autorisée. Aucun fonds transféré.");
  } catch (error) { toast(error.message, true); }
  finally { button.disabled = false; }
});
$("#refresh").addEventListener("click", loadDashboard);
$("#payment-idempotency").value = crypto.randomUUID().replace(/-/g, "");
if (state.token) {
  $("#login").classList.add("hidden"); $("#shell").classList.remove("hidden");
  loadDashboard();
} else {
  $("#login").classList.remove("hidden"); $("#shell").classList.add("hidden");
}
