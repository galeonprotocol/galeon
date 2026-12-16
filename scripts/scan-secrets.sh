#!/usr/bin/env sh
# Usage: sh scripts/scan-secrets.sh BASE_SHA HEAD_SHA
set -eu

command -v gitleaks >/dev/null 2>&1 || {
  echo 'Install Gitleaks with brew install gitleaks (8.30.1 or newer in v8).' >&2
  exit 1
}
version=$(gitleaks version)
version=${version#v}
if [ "${GITHUB_ACTIONS:-}" = true ] || [ "${CI:-}" = true ]; then
  [ "$version" = 8.30.1 ] || { echo 'CI requires Gitleaks 8.30.1.' >&2; exit 1; }
elif ! printf '%s\n' "$version" | awk -F. '
  /^8[.][0-9]+[.][0-9]+$/ && ($2 > 30 || ($2 == 30 && $3 >= 1)) { ok = 1 }
  END { exit !(NR == 1 && ok) }
'; then
  echo 'Use Gitleaks 8.30.1 or newer in v8.' >&2
  exit 1
fi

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
  echo 'Secret scanning needs a full checkout. Run git fetch --unshallow.' >&2
  exit 1
}
head=$(git rev-parse --verify --end-of-options "$2^{commit}")
zero=0000000000000000000000000000000000000000
if base=$(git rev-parse --quiet --verify --end-of-options "$1^{commit}"); then
  range="$base..$head"
elif ! printf '%s\n' "$1" | grep -Eq '^[[:xdigit:]]{40}$'; then
  echo 'Cannot resolve the scan base.' >&2
  exit 1
elif [ "${GITHUB_EVENT_NAME:-}" = push ]; then
  base=$(git merge-base refs/remotes/origin/main "$head") || {
    echo 'Cannot determine the merge base with origin/main.' >&2
    exit 1
  }
  range="$base..$head"
  if [ "$base" = "$head" ]; then
    # On main, checkout can already point origin/main at the new tip.
    # Scan the event commits directly. Never accept an empty or capped list.
    ids=$(node -e '
      const path = process.env.GITHUB_EVENT_PATH
      if (!path) process.exit(0)
      const { commits = [], size } = JSON.parse(require("node:fs").readFileSync(path))
      const ids = commits.map(c => c.id)
      if (ids.length >= 2048 || (size != null && size !== ids.length)) process.exit(0)
      if (new Set(ids).size !== ids.length || !ids.includes(process.argv[1])) process.exit(0)
      if (!ids.every(id => typeof id === "string" && /^[a-f0-9]{40}$/.test(id))) process.exit(0)
      require("node:child_process").execFileSync("git", ["rev-list", "--no-walk", ...ids], {stdio: "ignore"})
      console.log(ids.join(" "))
    ' "$head") || { echo 'Cannot verify push commits.' >&2; exit 1; }
    if [ -n "$ids" ]; then
      range="--no-walk $ids"
    else
      echo 'Incomplete push metadata. Scanning all reachable commits.' >&2
      range=$head
    fi
  fi
elif [ "${GITHUB_EVENT_NAME:-}" = pull_request ]; then
  echo 'Pull request base unavailable.' >&2
  exit 1
else
  if [ "$1" != "$zero" ]; then
    echo 'Remote base unavailable. Scanning unpublished commits. Run git fetch to refresh refs.' >&2
  fi
  range="$head --not --remotes"
fi

scan git --log-opts="--diff-merges=first-parent --no-ext-diff --no-textconv --ignore-submodules=all $range" .
