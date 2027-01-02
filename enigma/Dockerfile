# syntax=docker/dockerfile:1
#
#  The Sphinx BBS — ENiGMA½ + dosemu2
#
#  The official enigmabbs/enigma-bbs image is Debian bookworm; dosemu2 is
#  published for Ubuntu (ppa:dosemu2/ppa), so this image builds ENiGMA½ from
#  its tagged source on Ubuntu 24.04 and adds dosemu2 for multi-node DOS doors.
#  The layout matches the official image (/enigma-bbs, same volumes, same
#  entrypoint), so ENiGMA½'s Docker docs still apply.
#

ARG ENIGMA_REF=v0.7.0
ARG NODE_IMAGE=node:22-bookworm-slim

FROM ${NODE_IMAGE} AS node

#  ------------------------------------------------------------------ build
FROM ubuntu:24.04 AS build
ARG ENIGMA_REF
ENV DEBIAN_FRONTEND=noninteractive
RUN apt-get update \
    && apt-get install -y --no-install-recommends ca-certificates git build-essential python3 libssl-dev \
    && rm -rf /var/lib/apt/lists/*
COPY --from=node /usr/local/ /usr/local/
RUN git clone --depth 1 --branch "${ENIGMA_REF}" https://github.com/NuSkooler/enigma-bbs.git /enigma-bbs \
    && cd /enigma-bbs \
    && npm set progress=false \
    && npm ci \
    && rm -rf .git
#  The board's users.badUserNames replaces ENiGMA's default list instead of
#  being merged into it, as ENiGMA already does for trustedProxies. Merged,
#  the default "sysop" could never be freed for the SysOp's own handle (a
#  reserved name cannot even log in).
RUN sed -i "s#^            'trustedProxies',\$#            'trustedProxies',\n            //  The Sphinx BBS: the board's reserved-name list replaces the default\n            'users.badUserNames',#" /enigma-bbs/core/config.js \
    && grep -q "'users.badUserNames'," /enigma-bbs/core/config.js

#  ---------------------------------------------------------------- runtime
FROM ubuntu:24.04
ARG ENIGMA_REF
ENV DEBIAN_FRONTEND=noninteractive \
    ENIGMA_UNARC_ARCHIVERS= \
    SPHINX_DOS_ROOT=/var/lib/sphinx-dos \
    SPHINX_DOOR_USER=doors

RUN apt-get update \
    && apt-get install -y --no-install-recommends ca-certificates gpg gpg-agent software-properties-common \
    && add-apt-repository -y ppa:dosemu2/ppa \
    && apt-get install -y --no-install-recommends \
        dosemu2 comcom32 comcom64 \
        socat util-linux libstdc++6 \
        lrzsz arj lhasa p7zip-full zip unzip libimage-exiftool-perl poppler-utils \
    && apt-get purge -y software-properties-common \
    && apt-get autoremove -y \
    && rm -rf /var/lib/apt/lists/* \
    && useradd --system --uid 1500 --user-group --home-dir /var/lib/sphinx-dos --no-create-home --shell /usr/sbin/nologin doors

COPY --from=node /usr/local/ /usr/local/
COPY --from=build /enigma-bbs /enigma-bbs

RUN npm install -g pm2 && npm cache clean --force \
    && cp -f /enigma-bbs/docker/bin/sexyz-amd64 /usr/local/bin/sexyz && chmod +x /usr/local/bin/sexyz \
    && sed -i 's/\r$//' /enigma-bbs/docker/bin/docker-entrypoint.sh \
    && chmod +x /enigma-bbs/docker/bin/docker-entrypoint.sh \
    && mkdir -p /enigma-bbs-pre/art /enigma-bbs-pre/mods /enigma-bbs-pre/config /enigma-bbs-pre/www \
    && cd /enigma-bbs \
    && cp -rp art/* /enigma-bbs-pre/art/ \
    && cp -rp mods/* /enigma-bbs-pre/mods/ \
    && cp -rp config/* /enigma-bbs-pre/config/ \
    && cp -rp www/* /enigma-bbs-pre/www/ \
    && dosemu --version | head -1

COPY sphinx-entrypoint.sh /usr/local/bin/sphinx-entrypoint.sh
RUN chmod +x /usr/local/bin/sphinx-entrypoint.sh

#  Zone files for TZ (docker-compose.yml). Without them libc ignores TZ and
#  runs on UTC, so the doors' daily reset came at 5 pm Phoenix time. Keep this
#  after the autoremove above, which is what used to remove the package.
RUN apt-get update \
    && apt-get install -y --no-install-recommends tzdata \
    && rm -rf /var/lib/apt/lists/*

#  Keep the WebSocket transport replaceable and share ENiGMA's OTP checks
#  with reconnects. Fail the build if the pinned engine's hooks change.
RUN --mount=type=bind,source=patch-session.cjs,target=/tmp/patch-session.cjs \
    node /tmp/patch-session.cjs /enigma-bbs/core

ENV ENIGMA_VERSION_STRING=${ENIGMA_REF}

VOLUME /enigma-bbs/art
VOLUME /enigma-bbs/config
VOLUME /enigma-bbs/db
VOLUME /enigma-bbs/filebase
VOLUME /enigma-bbs/logs
VOLUME /enigma-bbs/mods
VOLUME /enigma-bbs/userdata
VOLUME /mail
VOLUME /var/lib/sphinx-dos

EXPOSE 8888 8810 8080
WORKDIR /enigma-bbs
ENTRYPOINT ["/usr/local/bin/sphinx-entrypoint.sh"]
