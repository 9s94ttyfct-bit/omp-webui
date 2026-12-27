#!/bin/bash
# Run from a trusted main checkout: bash scripts/ci-runner/runner.sh install | enable | uninstall
set -euo pipefail
umask 077
repo=9s94ttyfct-bit/omp-webui
label=omp-webui-linux-arm64
service=dev.omp.webui.ci
domain="gui/$(id -u)"
base="$HOME/Library/Application Support/omp-webui-ci"
plist="$HOME/Library/LaunchAgents/$service.plist"
profile=omp-webui-ci
export DOCKER_CONTEXT="colima-$profile"
# Lima uses its own VM key. It must not wait for a desktop SSH agent at login.
unset SSH_AUTH_SOCK

# Browser jobs need their own memory budget, independent of services in the default Colima VM.
start_vm() {
  DOCKER_CONTEXT=default colima start "$profile" --activate=false --mount none --cpu 4 --memory 10 --disk 40 --runtime docker
  # Lima already syncs with the Mac. A second clock via proxied NTP makes elapsed times jump backwards.
  DOCKER_CONTEXT=default colima ssh --profile "$profile" -- sudo timedatectl set-ntp false
}

build() (
  local source archive sum url
  source=$(cd "$(dirname "$0")" && pwd)
  # Use the version GitHub offers this repository. Never send the checkout to the Docker daemon.
  read -r url sum < <(gh api "repos/$repo/actions/runners/downloads" \
    --jq '.[] | select(.os=="linux" and .architecture=="arm64") | [.download_url,.sha256_checksum] | @tsv')
  [[ "$url" == https://github.com/actions/runner/releases/download/* && "$sum" =~ ^[0-9a-f]{64}$ ]]
  archive=$(mktemp -d)
  trap 'rm -rf "$archive"' EXIT
  cp "$source"/{Dockerfile,guard.sh,start.sh} "$archive/"
  if [[ -n ${RUNNER_ARCHIVE:-} ]]; then
    cp "$RUNNER_ARCHIVE" "$archive/runner.tgz"
  else
    curl -fsSL "$url" -o "$archive/runner.tgz"
  fi
  echo "$sum  $archive/runner.tgz" | shasum -a 256 -c -
  DOCKER_BUILDKIT=0 docker build -t "$label" "$archive"
)

case "${1:-}" in
  install)
    start_vm
    build
    docker network inspect "$label" >/dev/null 2>&1 || docker network create "$label"
    mkdir -p "$base" "$(dirname "$plist")"
    install -m 700 "$0" "$base/runner.sh"
    plutil -create xml1 "$base/job.plist"
    job="$base/job.plist"
    plutil -insert Label -string "$service" "$job"
    plutil -insert ProgramArguments -array "$job"
    plutil -insert ProgramArguments.0 -string /bin/bash "$job"
    plutil -insert ProgramArguments.1 -string "$base/runner.sh" "$job"
    plutil -insert ProgramArguments.2 -string listen "$job"
    plutil -insert EnvironmentVariables -dictionary "$job"
    plutil -insert EnvironmentVariables.PATH -string '/opt/homebrew/bin:/usr/local/bin:/usr/bin:/bin:/usr/sbin:/sbin' "$job"
    plutil -insert KeepAlive -bool YES "$job"
    plutil -insert ThrottleInterval -integer 30 "$job"
    plutil -insert StandardOutPath -string "$base/runner.log" "$job"
    plutil -insert StandardErrorPath -string "$base/runner.log" "$job"
    mv "$job" "$plist"
    launchctl bootstrap "$domain" "$plist"
    echo "Once $base/runner.log says 'Listening for Jobs', run $0 enable."
    ;;
  listen)
    # launchd starts a fresh process after the single-use runner exits. Never pass host credentials or
    # the Docker socket to a job. Check the engine before requesting a new, short-lived registration.
    docker info >/dev/null 2>&1 || start_vm
    docker image inspect "$label" >/dev/null
    # Match hosted Linux's checkout depth: setup-bun restores ~/.bun relative to the workspace.
    gh api --method POST "repos/$repo/actions/runners/generate-jitconfig" \
      -f name="$label-$(uuidgen)" -F runner_group_id=1 -f work_folder=/home/runner/work \
      -f 'labels[]=self-hosted' -f 'labels[]=Linux' -f 'labels[]=ARM64' -f "labels[]=$label" --jq .encoded_jit_config |
      docker run --rm -i --init --name "$label" --network "$label" \
        --cpus=4 --memory=8g --memory-swap=8g --shm-size=1g --pids-limit=4096 \
        --tmpfs /home/runner/test-tmp:rw,exec,nosuid,nodev,mode=1777,size=2g \
        --security-opt=no-new-privileges --cap-drop=ALL --cap-add=SETUID --cap-add=SETGID \
        --cap-add=SETPCAP --cap-add=NET_ADMIN --cap-add=KILL "$label"
    ;;
  enable)
    gh api "repos/$repo/actions/runners" --jq '.runners[] | select(.status=="online") | .labels[].name' | grep -Fx "$label"
    gh variable set OMPW_CI_RUNNER --repo "$repo" --body "$label"
    ;;
  uninstall)
    # Remove routing first so new runs use hosted Linux again. Do this between jobs.
    if gh variable list --repo "$repo" --json name --jq '.[].name' | grep -qx OMPW_CI_RUNNER; then
      gh variable delete OMPW_CI_RUNNER --repo "$repo"
    fi
    launchctl bootout "$domain/$service"
    docker stop "$label" || true
    DOCKER_CONTEXT=default colima stop "$profile"
    rm -f "$plist" "$base/runner.sh"
    ;;
  *) echo "usage: $0 install | enable | uninstall" >&2; exit 2 ;;
esac
