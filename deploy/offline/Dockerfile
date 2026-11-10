FROM node:24.22.1-bookworm-slim@sha256:be8204d4bd327363357f532187b752ff62759c31bedf98e9e18fc08c9cbd605c AS lab
RUN groupadd -g 10003 public-ipc && groupadd -g 10006 signer-ipc && groupadd -g 10007 freshness-ipc \
    && useradd -u 10001 -g 10003 -M gateway && useradd -u 10004 -g 10006 -M signer && useradd -u 10005 -g 10007 -M freshness
WORKDIR /opt/atara
COPY package.json ./
COPY packages ./packages
COPY experiments ./experiments
COPY tests/support/simulation-witness.ts ./tests/support/simulation-witness.ts
COPY scripts/runtime-guard.mjs ./scripts/runtime-guard.mjs
# Init/owner tools exist only in this explicitly experimental image. The
# production gateway image still contains no experiment or test backend.
CMD ["node", "experiments/offline-monero/cli.ts", "gateway", "/lab"]
