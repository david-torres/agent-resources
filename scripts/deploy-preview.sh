#!/usr/bin/env bash
# Deploy this working tree to its Kubernetes preview on the k3s node.
#
#   scripts/deploy-preview.sh <preview> [--smoke PATH]... [--no-smoke]
#
#   scripts/deploy-preview.sh draft-packs --smoke '/characters/draft?mode=aspiring&seed=42'
#
# What it does, end to end:
#   1. Builds localhost/agent-resources:<preview>-<YYYYMMDD>[b,c,...] from the
#      working tree (uncommitted changes included) with podman.
#   2. Smoke tests it locally in mock mode (MOCK_DATA=1): `/` plus every
#      --smoke path must answer 200.
#   3. Imports it into the node's containerd. Previews use
#      imagePullPolicy: Never, so the tag must exist there first
#      (my-gitops node-config/README.md, "Locally built images").
#   4. Sets the tag in preview/helmrelease.yaml on the my-gitops branch
#      preview/<preview>, commits and pushes (from a throwaway worktree, so
#      the my-gitops checkout is never touched).
#   5. Asks Flux to reconcile, waits for the rollout and checks the public
#      hostname answers 200 (home network only).
#
# Environment overrides: GITOPS_DIR (~/repos/my-gitops), KUBECONFIG
# (~/.kube/agamemnon.kubeconfig), NODE_SSH (agamemnon).
set -euo pipefail

die() { echo "deploy-preview: $*" >&2; exit 1; }
step() { printf '\n==> %s\n' "$*"; }

PREVIEW=""
SMOKE_PATHS=("/")
SMOKE=1
while [ $# -gt 0 ]; do
  case "$1" in
    --smoke) [ $# -ge 2 ] || die "--smoke needs a path"; SMOKE_PATHS+=("$2"); shift 2 ;;
    --no-smoke) SMOKE=0; shift ;;
    -h|--help) sed -n '2,25p' "$0"; exit 0 ;;
    -*) die "unknown option $1" ;;
    *) [ -z "$PREVIEW" ] || die "one preview at a time"; PREVIEW="$1"; shift ;;
  esac
done
[ -n "$PREVIEW" ] || die "usage: $0 <preview> [--smoke PATH]... [--no-smoke]"
[[ "$PREVIEW" =~ ^[a-z0-9-]+$ ]] || die "preview name must be lowercase letters, digits and dashes"

REPO_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)"
GITOPS_DIR="${GITOPS_DIR:-$HOME/repos/my-gitops}"
export KUBECONFIG="${KUBECONFIG:-$HOME/.kube/agamemnon.kubeconfig}"
NODE_SSH="${NODE_SSH:-agamemnon}"
IMAGE_REPO="localhost/agent-resources"
BRANCH="preview/$PREVIEW"
WORK="$(mktemp -d "${TMPDIR:-/tmp}/deploy-preview.XXXXXX")"
CONTAINER="deploy-preview-smoke-$$"
cleanup() {
  podman rm -f "$CONTAINER" >/dev/null 2>&1 || true
  if [ -d "$WORK/gitops" ]; then git -C "$GITOPS_DIR" worktree remove --force "$WORK/gitops" >/dev/null 2>&1 || true; fi
  git -C "$GITOPS_DIR" branch -D "deploy-preview-$$" >/dev/null 2>&1 || true
  rm -rf "$WORK"
}
trap cleanup EXIT

step "Preflight"
for cmd in podman git kubectl ssh scp curl; do command -v "$cmd" >/dev/null || die "$cmd not found"; done
[ -f "$REPO_DIR/Dockerfile" ] || die "no Dockerfile in $REPO_DIR"
[ -d "$GITOPS_DIR/.git" ] || [ -f "$GITOPS_DIR/.git" ] || die "my-gitops not found at $GITOPS_DIR"
[ -f "$KUBECONFIG" ] || die "kubeconfig not found at $KUBECONFIG"
ssh -o BatchMode=yes -o ConnectTimeout=5 "$NODE_SSH" 'sudo -n k3s ctr version >/dev/null' \
  || die "cannot reach the node as $NODE_SSH with passwordless sudo"
git -C "$GITOPS_DIR" fetch -q origin "$BRANCH" || die "my-gitops has no branch $BRANCH (see clusters/k3s/previews/README.md to add a preview)"
DEPLOY="$PREVIEW-agent-resources"
kubectl -n previews get deploy "$DEPLOY" >/dev/null || die "no deployment previews/$DEPLOY"

# The next free tag for today: <preview>-<date>, then b, c, ... Looked up both
# locally and on the node, so a tag is never reused for different bytes.
DATE="$(date +%Y%m%d)"
EXISTING="$( { podman images --format '{{.Tag}}' "$IMAGE_REPO" 2>/dev/null; \
  ssh "$NODE_SSH" "sudo k3s ctr images ls -q | sed -n 's|^$IMAGE_REPO:||p'"; } | sort -u)"
TAG="$PREVIEW-$DATE"
if grep -qx "$TAG" <<<"$EXISTING"; then
  for s in b c d e f g h i j k l m n o p q r s t u v w x y z; do
    grep -qx "$TAG$s" <<<"$EXISTING" || { TAG="$TAG$s"; break; }
  done
  grep -qx "$TAG" <<<"$EXISTING" && die "ran out of tag suffixes for $DATE"
fi
IMAGE="$IMAGE_REPO:$TAG"
SRC_BRANCH="$(git -C "$REPO_DIR" branch --show-current)"
SRC_SHA="$(git -C "$REPO_DIR" rev-parse --short HEAD)"
DIRTY=""; [ -n "$(git -C "$REPO_DIR" status --porcelain)" ] && DIRTY="+uncommitted"
echo "preview  $PREVIEW  (previews/$DEPLOY)"
echo "image    $IMAGE"
echo "source   $SRC_BRANCH@$SRC_SHA$DIRTY"

step "Build"
# docker format keeps the Dockerfile's HEALTHCHECK (OCI drops it).
podman build -q --format docker -t "$IMAGE" "$REPO_DIR" >/dev/null

if [ "$SMOKE" = 1 ]; then
  step "Smoke test (mock mode)"
  PORT=$(( 39000 + RANDOM % 1000 ))
  podman run -d --name "$CONTAINER" -e MOCK_DATA=1 -p "127.0.0.1:$PORT:3000" "$IMAGE" >/dev/null
  for _ in $(seq 1 30); do curl -sf -o /dev/null "http://127.0.0.1:$PORT/" && break; sleep 1; done
  for path in "${SMOKE_PATHS[@]}"; do
    code="$(curl -s -o /dev/null -w '%{http_code}' "http://127.0.0.1:$PORT$path")"
    echo "  $code  $path"
    [ "$code" = 200 ] || { podman logs "$CONTAINER" 2>&1 | tail -20; die "smoke test failed: $path answered $code"; }
  done
  podman rm -f "$CONTAINER" >/dev/null 2>&1 || true
fi

step "Import on the node"
podman save -q --format docker-archive -o "$WORK/image.tar" "$IMAGE"
scp -q "$WORK/image.tar" "$NODE_SSH:/tmp/agent-resources-$TAG.tar"
ssh "$NODE_SSH" "sudo k3s ctr images import /tmp/agent-resources-$TAG.tar >/dev/null; rc=\$?; rm -f /tmp/agent-resources-$TAG.tar; exit \$rc"
ssh "$NODE_SSH" "sudo k3s ctr images ls -q | grep -qx '$IMAGE'" || die "image not found on the node after import"

step "Point $BRANCH at $TAG"
git -C "$GITOPS_DIR" worktree add -q -b "deploy-preview-$$" "$WORK/gitops" "origin/$BRANCH"
HR="$WORK/gitops/preview/helmrelease.yaml"
[ "$(grep -cE '^[[:space:]]+tag:' "$HR")" = 1 ] || die "expected exactly one image tag line in preview/helmrelease.yaml"
sed -i -E "s|^([[:space:]]+tag:[[:space:]]*).*|\1$TAG|" "$HR"
git -C "$WORK/gitops" commit -q -am "preview($PREVIEW): deploy $TAG

Built from agent-resources $SRC_BRANCH@$SRC_SHA$DIRTY by scripts/deploy-preview.sh."
git -C "$WORK/gitops" push -q origin "HEAD:$BRANCH"
echo "pushed $(git -C "$WORK/gitops" rev-parse --short HEAD) to $BRANCH"

step "Roll out"
NOW="$(date -u +%Y-%m-%dT%H:%M:%SZ)"
kubectl -n flux-system annotate gitrepository "preview-$PREVIEW" "reconcile.fluxcd.io/requestedAt=$NOW" --overwrite >/dev/null
deadline=$(( $(date +%s) + 240 ))
until [ "$(kubectl -n previews get deploy "$DEPLOY" -o jsonpath='{.spec.template.spec.containers[0].image}')" = "$IMAGE" ]; do
  [ "$(date +%s)" -lt "$deadline" ] || die "Flux did not apply $TAG within 4 minutes: kubectl -n previews get kustomization,helmrelease"
  kubectl -n previews annotate kustomization "preview-$PREVIEW" "reconcile.fluxcd.io/requestedAt=$NOW" --overwrite >/dev/null 2>&1 || true
  kubectl -n previews annotate helmrelease "$PREVIEW" "reconcile.fluxcd.io/requestedAt=$NOW" --overwrite >/dev/null 2>&1 || true
  sleep 5
done
kubectl -n previews rollout status "deploy/$DEPLOY" --timeout=180s

HOST="$(kubectl -n previews get helmrelease "$PREVIEW" -o jsonpath='{.spec.values.httpRoute.hostnames[0]}' 2>/dev/null || true)"
if [ -n "$HOST" ]; then
  code="$(curl -s -o /dev/null -w '%{http_code}' --max-time 15 "https://$HOST/" || true)"
  echo "https://$HOST/ answered $code"
  [ "$code" = 200 ] || echo "deploy-preview: warning: public URL did not answer 200 (it only serves the home network)" >&2
fi
echo
echo "Deployed $IMAGE to previews/$DEPLOY."
