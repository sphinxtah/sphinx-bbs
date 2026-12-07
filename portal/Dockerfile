# syntax=docker/dockerfile:1
#  The Sphinx BBS — web portal + gated WebSocket gateway

FROM node:22-bookworm-slim AS deps
WORKDIR /app
COPY package.json package-lock.json ./
RUN npm ci --omit=dev --no-audit --no-fund

#  enig-term, the in-browser terminal (BSD-2-Clause), pinned by SHA-256
FROM alpine:3.22 AS enigterm
ARG ENIG_TERM_VERSION=0.3.1
ARG ENIG_TERM_SHA256=0abf590093b74c585662118def82709bcb5c8a3bb13fcf91c2fd83b6e6b6ebb5
RUN set -e \
    && cd /tmp \
    && wget -q -O enig-term.tar.gz "https://github.com/NuSkooler/enig-term/releases/download/v${ENIG_TERM_VERSION}/enig-term-${ENIG_TERM_VERSION}.tar.gz" \
    && echo "${ENIG_TERM_SHA256}  enig-term.tar.gz" | sha256sum -c - \
    && tar -xzf enig-term.tar.gz \
    && rm -f "enig-term-${ENIG_TERM_VERSION}/config.json" \
    && mv "enig-term-${ENIG_TERM_VERSION}" /opt/enig-term

FROM node:22-bookworm-slim
ENV NODE_ENV=production \
    ENIG_TERM_DIR=/opt/enig-term \
    PORTAL_PORT=8080
WORKDIR /app
COPY --from=deps /app/node_modules ./node_modules
COPY --from=enigterm /opt/enig-term /opt/enig-term
COPY package.json ./
COPY src ./src
COPY public ./public
#  The portal runs as "node", so everything it serves must be readable by
#  others whatever the checkout's own modes are (a group-only checkout once
#  turned every CSS/JS/image request into a 500).
RUN chmod -R a+rX /app/package.json /app/src /app/public /opt/enig-term
USER node
EXPOSE 8080
HEALTHCHECK --interval=30s --timeout=5s CMD ["node", "-e", "fetch('http://127.0.0.1:8080/healthz').then(r=>process.exit(r.ok?0:1)).catch(()=>process.exit(1))"]
CMD ["node", "src/server.js"]
