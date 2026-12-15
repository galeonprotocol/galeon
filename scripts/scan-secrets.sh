#!/usr/bin/env sh
# Usage: sh scripts/scan-secrets.sh BASE_SHA HEAD_SHA [origin]
set -eu

case "$(gitleaks version)" in
  8.30.1|v8.30.1) ;;
  *) echo 'Install Gitleaks 8.30.1 to scan commits.' >&2; exit 1 ;;
esac

scan() {
  gitleaks "$@" --no-banner --redact=100 --ignore-gitleaks-allow --exit-code 17
}

if [ "${1:-}" = --self-test ]; then
  # Distinguish an expected finding from a failed or missing scanner.
  status=0
  node -e "console.log('ghp_' + require('node:crypto').randomBytes(18).toString('hex'))" |
    scan stdin --log-level error || status=$?
  [ "$status" -eq 17 ] || { echo 'Gitleaks failed the synthetic check.' >&2; exit 1; }
  exit 0
fi

[ "$(git rev-parse --is-shallow-repository)" = false ] || {
  echo 'Secret scanning needs a full checkout.' >&2
  exit 1
}
head=$(git rev-parse --verify --end-of-options "$2^{commit}")
if [ "$1" = 0000000000000000000000000000000000000000 ]; then
  # New branch. Exclude only commits already known to the destination.
  range=$head
  if [ "${3:-}" = origin ]; then range="$head --not --remotes=origin"; fi
else
  base=$(git rev-parse --verify --end-of-options "$1^{commit}")
  range="$base..$head"
fi

scan git --log-opts="--diff-merges=first-parent --no-ext-diff --no-textconv --ignore-submodules=all $range" .
