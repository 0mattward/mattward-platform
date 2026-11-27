#!/usr/bin/env bash
# Cuts an @mattward/auth release tag whose root is the package itself, with the
# compiled dist/ committed, so apps can install it as a git dependency:
#   "@mattward/auth": "github:0mattward/mattward-platform#auth-v<ver>"
#
# Usage: scripts/release-auth.sh <version>
# Creates the local tag auth-v<version> only. It does NOT push.
set -euo pipefail

VER="${1:-}"
if [[ -z "$VER" ]]; then
  echo "usage: scripts/release-auth.sh <version>" >&2
  exit 1
fi

ROOT="$(cd "$(dirname "$0")/.." && pwd)"
cd "$ROOT"

if [[ -n "$(git status --porcelain)" ]]; then
  echo "error: working tree is not clean; commit or stash first" >&2
  exit 1
fi

PKG_VER="$(node -p "require('./packages/auth/package.json').version")"
if [[ "$PKG_VER" != "$VER" ]]; then
  echo "error: packages/auth/package.json is $PKG_VER, expected $VER" >&2
  exit 1
fi

TAG="auth-v$VER"
BRANCH="auth-release-$VER"
if git rev-parse -q --verify "refs/tags/$TAG" >/dev/null; then
  echo "error: tag $TAG already exists" >&2
  exit 1
fi
if git rev-parse -q --verify "refs/heads/$BRANCH" >/dev/null; then
  echo "error: branch $BRANCH already exists; delete it first" >&2
  exit 1
fi

echo "==> building @mattward/auth $VER"
npm run build -w packages/auth

echo "==> splitting packages/auth into $BRANCH"
git subtree split --prefix packages/auth -b "$BRANCH" >/dev/null

WORKTREE="$(mktemp -d)/auth-release"
cleanup() {
  git worktree remove --force "$WORKTREE" 2>/dev/null || true
  git branch -D "$BRANCH" >/dev/null 2>&1 || true
}
trap cleanup EXIT

echo "==> adding dist/ to the split commit"
git worktree add --quiet "$WORKTREE" "$BRANCH"
cp -r packages/auth/dist "$WORKTREE/dist"
git -C "$WORKTREE" add -f dist
git -C "$WORKTREE" commit --quiet -m "Release @mattward/auth v$VER"
git -C "$WORKTREE" tag -a "$TAG" -m "@mattward/auth v$VER"

echo "==> created tag $TAG at $(git rev-parse --short "$TAG")"
trap - EXIT
cleanup
echo
echo "Tag created locally. To publish, review first, then run:"
echo "  git push origin $TAG"
