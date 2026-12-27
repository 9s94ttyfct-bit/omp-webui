# Browser binaries and their system libraries, matched to bun.lock. No repository or host files in the image.
FROM mcr.microsoft.com/playwright:v1.64.1-noble@sha256:f609973e8fd93f38a5ddfd706a65805294247dae8d81b2541c0afe2787746197
RUN sed -i 's|http://azure.ports.ubuntu.com|https://ports.ubuntu.com|g; s/^Components:.*/Components: main/' /etc/apt/sources.list.d/ubuntu.sources \
    && apt-get update -o Acquire::Languages=none -o APT::Update::Error-Mode=any \
    && DEBIAN_FRONTEND=noninteractive apt-get install -y --no-upgrade --no-install-recommends \
    ca-certificates curl git iptables jq libicu74 lsof procps python3 unzip util-linux xz-utils zip zstd \
    && rm -rf /var/lib/apt/lists/* \
    && useradd --create-home --shell /bin/bash runner
# Keep omp and its native libraries in the immutable image, not a writable cache shared by jobs.
COPY omp-version /opt/ci/omp-version
# Keep /usr/bin a clean system PATH for tests that exercise a machine without omp.
RUN npm install -g --prefix /opt/ci --ignore-scripts --no-fund --no-audit --cache /tmp/omp-npm \
    "@oh-my-pi/pi-coding-agent@$(cat /opt/ci/omp-version)" && rm -rf /tmp/omp-npm
ENV PATH="/opt/ci/bin:${PATH}"
WORKDIR /home/runner/actions-runner
ADD --chown=runner:runner runner.tgz ./
COPY start.sh guard.sh /opt/ci/
RUN chown runner:runner . && chmod 755 /opt/ci/*.sh && chmod 1777 /ms-playwright
# setpriv changes the uid but does not create a login environment. Bun otherwise reports the user as "unknown".
ENV ACTIONS_RUNNER_HOOK_JOB_STARTED=/opt/ci/guard.sh HOME=/home/runner USER=runner LOGNAME=runner SHELL=/bin/bash
ENTRYPOINT ["/opt/ci/start.sh"]
