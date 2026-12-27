#!/bin/bash
set -euo pipefail

# Only this container's network namespace. Localhost (including Docker's DNS stub) must work for browser tests.
iptables -A OUTPUT -o lo -j ACCEPT
for net in 10.0.0.0/8 100.64.0.0/10 169.254.0.0/16 172.16.0.0/12 192.168.0.0/16; do
  iptables -A OUTPUT -d "$net" -j REJECT
done
ip6tables -A OUTPUT ! -o lo -j REJECT

# The host supplies a one-job registration on stdin, never a GitHub token or a mount. Drop every capability
# including NET_ADMIN before starting the listener, and keep its shell's HOME separate from the host's.
exec setpriv --reuid=runner --regid=runner --init-groups --bounding-set=-all --no-new-privs \
  /bin/bash -ec 'IFS= read -r jit; test -n "$jit"; exec ./run.sh --jitconfig "$jit"'
