#!/usr/bin/env bash
# Checks the engine pins in engines/versions.env (ADR 004). The engines are pinned by commit SHA:
# upstream tags can move (calculadora-rtc-regime-regular re-pointed 1.7.2 on 2026-11-25), so CI
# builds the pinned SHA and the tag is only the label recorded with it.
#
# - Fails if a pinned SHA is not a full commit SHA or cannot be fetched from the upstream repository.
# - Warns (does not fail) if the tag no longer points to the pinned SHA. With --strict it fails
#   instead; the upstream watcher uses that right after resolving a new tag.
#
# Usage: check-pins.sh [--strict] [versions.env]
set -euo pipefail

strict=false
if [[ ${1:-} == --strict ]]; then
  strict=true
  shift
fi

# shellcheck source=/dev/null
source "${1:-engines/versions.env}"

status=0

check() {
  local repo=$1 tag=$2 sha=$3 actual tmp
  if [[ ! $sha =~ ^[0-9a-f]{40}$ ]]; then
    echo "::error::$repo: pinned SHA '$sha' is not a full commit SHA"
    status=1
    return
  fi
  # The pinned commit must exist upstream, whatever the tag says.
  tmp=$(mktemp -d)
  git -C "$tmp" init --quiet
  if ! git -C "$tmp" fetch --quiet --depth 1 --filter=blob:none "https://github.com/$repo.git" "$sha"; then
    echo "::error::$repo: pinned commit $sha cannot be fetched upstream"
    status=1
    rm -rf "$tmp"
    return
  fi
  rm -rf "$tmp"
  # For an annotated tag the peeled line (^{}) holds the commit; it is listed last.
  actual=$(git ls-remote --tags "https://github.com/$repo.git" "refs/tags/$tag" "refs/tags/$tag^{}" | tail -n 1 | cut -f 1)
  if [[ $actual == "$sha" ]]; then
    echo "ok   $repo $tag = $sha"
  elif [[ $strict == true ]]; then
    echo "::error::$repo tag $tag points to ${actual:-nothing}, expected $sha"
    status=1
  else
    echo "::warning::$repo tag $tag moved upstream: it now points to ${actual:-nothing}; building the pinned commit $sha"
    if [[ -n ${GITHUB_STEP_SUMMARY:-} ]]; then
      echo "- :warning: \`$repo\` tag \`$tag\` now points to \`${actual:-nothing}\`; the build uses the pinned commit \`$sha\`." >> "$GITHUB_STEP_SUMMARY"
    fi
  fi
}

check "$REGIME_REGULAR_REPO" "$REGIME_REGULAR_TAG" "$REGIME_REGULAR_SHA"
check "$SIMPLES_NACIONAL_REPO" "$SIMPLES_NACIONAL_TAG" "$SIMPLES_NACIONAL_SHA"
exit "$status"
