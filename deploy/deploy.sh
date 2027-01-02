#!/usr/bin/env bash
# Build locally, ship to the server, restart, migrate, smoke-test.
# Usage: deploy/deploy.sh            (from the repo root)
#        SKIP_CHECKS=1 deploy/deploy.sh
set -euo pipefail

SERVER="${SERVER:-ubuntu@79.76.50.187}"
SSH_KEY="${SSH_KEY:-$HOME/.ssh/id_ed25519}"
REMOTE_DIR=/opt/libify
TAG="$(git rev-parse --short HEAD)"
ssh_() { ssh -i "$SSH_KEY" -o BatchMode=yes "$SERVER" "$@"; }
# The public host name is set on the server (SITE_HOST in .env), libify.store by default.
SITE_HOST="$(ssh_ "sed -n 's/^SITE_HOST=//p' $REMOTE_DIR/.env 2>/dev/null" || true)"
SITE="https://${SITE_HOST:-libify.store}"

cd "$(git rev-parse --show-toplevel)"

if [[ -z "${SKIP_CHECKS:-}" ]]; then
  echo "==> checks"
  npm run typecheck
  npm run lint
  npm test
fi

echo "==> build web"
npm run build -w @libify/web

echo "==> build api image libify-api:$TAG (linux/amd64)"
docker buildx build --platform linux/amd64 -f apps/api/Dockerfile -t "libify-api:$TAG" --load .

echo "==> upload image"
docker save "libify-api:$TAG" | gzip | ssh_ "gunzip | sudo docker load"

echo "==> upload web + config"
ssh_ "sudo mkdir -p $REMOTE_DIR/web $REMOTE_DIR/backups && sudo chown -R \$USER: $REMOTE_DIR"
# Old hashed files stay for a month: an app opened before the deploy may still ask for them.
rsync -az --delete --exclude=/assets -e "ssh -i $SSH_KEY" apps/web/dist/ "$SERVER:$REMOTE_DIR/web/"
rsync -az -e "ssh -i $SSH_KEY" apps/web/dist/assets/ "$SERVER:$REMOTE_DIR/web/assets/"
ssh_ "find $REMOTE_DIR/web/assets -type f -mtime +30 -delete"
rsync -az -e "ssh -i $SSH_KEY" deploy/docker-compose.yml deploy/Caddyfile deploy/backup.sh deploy/import-catalog.sh "$SERVER:$REMOTE_DIR/"

echo "==> migrate + restart"
PREVIOUS_TAG="$(ssh_ "sed -n 's/^API_TAG=//p' $REMOTE_DIR/.env")"
ssh_ "set -euo pipefail; cd $REMOTE_DIR && test -f .env || { echo 'missing $REMOTE_DIR/.env'; exit 1; }
  sed -i '/^API_TAG=/d' .env && echo API_TAG=$TAG >> .env
  sudo docker compose up -d --wait db
  sudo docker compose run --rm --no-deps api node dist/migrate.js
  sudo docker compose up -d
  sudo docker compose exec -T caddy caddy reload --config /etc/caddy/Caddyfile >/dev/null 2>&1 || true
  sudo docker image prune -f >/dev/null"

echo "==> smoke test"
healthy() {
  for _ in $(seq 1 30); do
    if curl -fsS "$SITE/api/health" 2>/dev/null; then echo; return 0; fi
    sleep 2
  done
  return 1
}
if ! healthy; then
  echo "==> libify-api:$TAG does not answer, its log:"
  ssh_ "sudo docker logs --tail 20 libify-api-1" || true
  if [[ -n "$PREVIOUS_TAG" && "$PREVIOUS_TAG" != "$TAG" ]]; then
    echo "==> rolling back to $PREVIOUS_TAG"
    ssh_ "cd $REMOTE_DIR && sed -i 's/^API_TAG=.*/API_TAG=$PREVIOUS_TAG/' .env && sudo docker compose up -d api"
    healthy || echo "==> still down after the rollback"
  fi
  exit 1
fi
curl -fsS -o /dev/null -w "web: %{http_code}\n" "$SITE/"
ssh_ "sudo docker stats --no-stream --format 'table {{.Name}}\t{{.MemUsage}}'"
echo "==> deployed $TAG"
