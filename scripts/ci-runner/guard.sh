#!/bin/bash
set -eu

# Also enforce the routing rule outside the checkout, before the first workflow step can run.
case "${GITHUB_EVENT_NAME:-}" in
  push|schedule|workflow_dispatch) ;;
  *) echo 'Only main CI may run here.' >&2; exit 1 ;;
esac
[[ ${GITHUB_REPOSITORY:-} == 9s94ttyfct-bit/omp-webui && ${GITHUB_REF:-} == refs/heads/main &&
   ${GITHUB_WORKFLOW_REF:-} == 9s94ttyfct-bit/omp-webui/.github/workflows/ci.yml@refs/heads/main ]]
