FROM node:24.22.1-bookworm-slim@sha256:be8204d4bd327363357f532187b752ff62759c31bedf98e9e18fc08c9cbd605c AS gateway
RUN groupadd -g 10003 atara-transport && useradd -u 10001 -g 10003 -M -d /nonexistent atara-owner \
    && install -d -m 0700 -o 10001 -g 10003 /opt/atara /var/lib/atara \
    && install -d -m 0750 -o 10001 -g 10003 /run/atara
WORKDIR /opt/atara
COPY --chown=10001:10003 package.json ./
COPY --chown=10001:10003 apps ./apps
COPY --chown=10001:10003 packages ./packages
COPY --chown=10001:10003 scripts/runtime-guard.mjs ./scripts/runtime-guard.mjs
USER 10001:10003
ENV ATARA_STATE_DIR=/var/lib/atara ATARA_SOCKET_DIR=/run/atara ATARA_SOCKET_GID=10003
CMD ["node", "apps/local-gateway/src/main.ts"]

# The untrusted agent image contains neither the owner CLI nor payment code.
FROM node:24.22.1-bookworm-slim@sha256:be8204d4bd327363357f532187b752ff62759c31bedf98e9e18fc08c9cbd605c AS agent
RUN groupadd -g 10003 atara-transport && useradd -u 10002 -g 10003 -M -d /nonexistent atara-agent \
    && install -d -m 0750 -o 10001 -g 10003 /run/atara
USER 10002:10003
ENV ATARA_AGENT_SANDBOX=1
CMD ["node", "-e", "setInterval(()=>{},3600000)"]

# Disposable Linux verification image. It contains dev tools, never used as gateway.
FROM node:24.22.1-bookworm-slim@sha256:be8204d4bd327363357f532187b752ff62759c31bedf98e9e18fc08c9cbd605c AS tests
WORKDIR /test
COPY . .
RUN npm ci --ignore-scripts
CMD ["sh", "-c", "npm run check && npm run demo && npm run test:adversarial"]
