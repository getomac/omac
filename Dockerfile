ARG NODE_IMAGE=node:24-trixie-slim@sha256:54f84b4cf8432b21aaffd5d3ce8d41e12cea0d10d33c09d2f3c9879d49d6b446
ARG TAILSCALE_IMAGE=tailscale/tailscale:v1.104.2@sha256:b11583ad2e93e4671128538c88cf11f460444a5d7e449311dd1933a400ab849d

FROM ${TAILSCALE_IMAGE} AS tailscale
FROM ${NODE_IMAGE}

ARG S6_OVERLAY_VERSION=3.2.1.0
ARG S6_OVERLAY_SHA256_NOARCH=42e038a9a00fc0fef70bf0bc42f625a9c14f8ecdfe77d4ad93281edf717e10c5
ARG S6_OVERLAY_SHA256_X86_64=8bcbc2cada58426f976b159dcc4e06cbb1454d5f39252b3bb0c778ccf71c9435
ARG S6_OVERLAY_SHA256_AARCH64=c8fd6b1f0380d399422fc986a1e6799f6a287e2cfa24813ad0b6a4fb4fa755cc
ARG CLAUDE_CODE_VERSION=2.1.317
ARG GH_VERSION=2.46.0-3

RUN apt-get update \
 && apt-get install --yes --no-install-recommends \
      "gh=${GH_VERSION}" git tmux jq perl lsof curl sqlite3 ca-certificates procps qrencode openssh-client rsync xz-utils libatomic1 \
 && rm -rf /var/lib/apt/lists/*

RUN arch="$(uname -m)" \
 && case "${arch}" in \
      x86_64) arch_sha256="${S6_OVERLAY_SHA256_X86_64}" ;; \
      aarch64) arch_sha256="${S6_OVERLAY_SHA256_AARCH64}" ;; \
      *) echo "s6-overlay: unsupported architecture ${arch}" >&2; exit 1 ;; \
    esac \
 && base="https://github.com/just-containers/s6-overlay/releases/download/v${S6_OVERLAY_VERSION}" \
 && for part in "noarch:${S6_OVERLAY_SHA256_NOARCH}" "${arch}:${arch_sha256}"; do \
      name="s6-overlay-${part%%:*}.tar.xz" \
      && curl --fail --location --silent --show-error --output "/tmp/${name}" "${base}/${name}" \
      && echo "${part#*:}  /tmp/${name}" | sha256sum --check --strict \
      && tar -C / -Jxpf "/tmp/${name}" \
      && rm "/tmp/${name}"; \
    done

COPY --from=tailscale /usr/local/bin/tailscale /usr/local/bin/tailscaled /usr/local/bin/

COPY docker/terminfo/xterm-ghostty.ti /tmp/xterm-ghostty.ti
RUN tic -x -o /usr/share/terminfo /tmp/xterm-ghostty.ti \
 && rm /tmp/xterm-ghostty.ti \
 && test -e /usr/share/terminfo/x/xterm-ghostty

RUN npm install --global --prefix /usr/local --no-audit --no-fund "@anthropic-ai/claude-code@${CLAUDE_CODE_VERSION}" \
 && test "$(claude --version | awk '{print $1}')" = "${CLAUDE_CODE_VERSION}"

RUN groupadd --gid 10000 omac \
 && useradd --uid 10000 --gid 10000 --home-dir /home/omac --shell /bin/bash omac \
 && install -d -o omac -g omac /home/omac

COPY . /opt/omac
RUN (cd /opt/omac && find . -type f | LC_ALL=C sort | xargs sha256sum | sha256sum | cut -d' ' -f1) > /opt/omac.stamp

COPY --chmod=0755 docker/seed.sh /usr/local/lib/omac-seed.sh
COPY docker/s6 /etc/s6-overlay/s6-rc.d
RUN chmod 0755 /etc/s6-overlay/s6-rc.d/*/run /etc/s6-overlay/s6-rc.d/*/up 2>/dev/null; \
    for service in tailscaled omac-seed omac-watch omac-serve; do \
      touch "/etc/s6-overlay/s6-rc.d/user/contents.d/${service}"; \
    done

ENV LANG=C.UTF-8 \
    LC_ALL=C.UTF-8 \
    HOME=/home/omac \
    OMAC_CONTAINER=1 \
    DISABLE_AUTOUPDATER=1 \
    S6_KEEP_ENV=1 \
    S6_BEHAVIOUR_IF_STAGE2_FAILS=2 \
    PATH=/home/omac/.local/bin:/usr/local/bin:/usr/bin:/bin

WORKDIR /home/omac
ENTRYPOINT ["/init"]
