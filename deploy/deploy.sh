#!/usr/bin/env bash
# Deploy one commit of the console on the production server. Installed as /opt/tebesir/deploy.sh and run by
# .github/workflows/deploy.yml through a forced-command SSH key:
#
#   command="/opt/tebesir/deploy.sh",restrict ssh-ed25519 AAAA… github-deploy
#
# The commit sha comes from $SSH_ORIGINAL_COMMAND (or $1 when run by hand). Steps: pull the images built by CI,
# back up the database, swap in that commit's compose.yaml, `up -d` (migrate runs first), wait for web, gateway
# and mobile-api to report healthy. On failure the previous images and compose.yaml come back; the database is
# left as migrated (the backup is printed for a manual restore).
#
# Registry access: CI sends its short-lived GITHUB_TOKEN on stdin; it is used through a throwaway docker
# config and never stored on the server. Run by hand without stdin, the server's own docker login applies.
set -euo pipefail

DIR=/opt/tebesir
PROJECT=tebesir
REPO=ghcr.io/isrky/smartboard-fleet-management
BACKUPS="$DIR/backups"
KEEP_BACKUPS=10
HEALTH_TIMEOUT=120

SHA="${1:-${SSH_ORIGINAL_COMMAND:-}}"
if [[ ! "$SHA" =~ ^[0-9a-f]{40}$ ]]; then
	echo "usage: deploy.sh <40-character commit sha>" >&2
	exit 2
fi

if [[ ! -t 0 ]] && IFS= read -r token && [[ -n "$token" ]]; then
	DOCKER_CONFIG="$(mktemp -d)"
	export DOCKER_CONFIG
	trap 'rm -rf "$DOCKER_CONFIG"' EXIT
	docker login ghcr.io -u x-access-token --password-stdin <<<"$token" >/dev/null
	unset token
fi

cd "$DIR"
exec 9>"$DIR/.deploy.lock"
flock -w 600 9 || { echo "another deploy is still running" >&2; exit 1; }
exec > >(tee -a "$DIR/deploy.log") 2>&1
log() { printf '[%s] %s\n' "$(date -u +%FT%TZ)" "$*"; }

PREV="$(cat REVISION 2>/dev/null || true)"
if [[ "$PREV" == "$SHA" ]]; then
	log "$SHA is already deployed"
	exit 0
fi
log "deploying $SHA (previous: ${PREV:-none})"

compose() {
	TEBESIR_TAG="$1" docker compose -p "$PROJECT" -f "$2" --profile full --profile tunnel --profile mobile "${@:3}"
}

# long-running services, as compose service:image name; each must come up healthy on the new image
SERVICES=(web:web gateway:gateway mobile-api:mobile)

healthy() {
	local entry svc id status
	for entry in "${SERVICES[@]}"; do
		svc="${entry%%:*}"
		id="$(compose "$SHA" compose.yaml ps -q "$svc")"
		[[ -n "$id" ]] || return 1
		status="$(docker inspect -f '{{.State.Health.Status}}' "$id" 2>/dev/null || true)"
		[[ "$status" == healthy ]] || return 1
		# a container from before this deploy may still be healthy; it has to run the new image
		[[ "$(docker inspect -f '{{.Config.Image}}' "$id")" == "$REPO/${entry#*:}:$SHA" ]] || return 1
	done
}

# 1. this commit's compose.yaml and deploy.sh ship inside the tools image
docker pull -q "$REPO/tools:$SHA" >/dev/null
docker run --rm --entrypoint cat "$REPO/tools:$SHA" /app/compose.yaml > compose.yaml.next
docker run --rm --entrypoint cat "$REPO/tools:$SHA" /app/deploy/deploy.sh > deploy.sh.next
compose "$SHA" compose.yaml.next pull -q migrate web gateway mobile-api

# 2. database backup before the migrations run
mkdir -p "$BACKUPS"
backup="$BACKUPS/$(date -u +%Y%m%dT%H%M%SZ)-${PREV:0:7}.dump"
# shellcheck disable=SC2016 # expanded inside the db container
compose "$SHA" compose.yaml exec -T db sh -c 'pg_dump -Fc -U "$POSTGRES_USER" "$POSTGRES_DB"' > "$backup.part"
mv "$backup.part" "$backup"
log "backup: $backup ($(du -h "$backup" | cut -f1))"
# shellcheck disable=SC2012 # names are our own timestamps
ls -1t "$BACKUPS"/*.dump | tail -n +$((KEEP_BACKUPS + 1)) | xargs -r rm --

# 3. roll out
[[ -f compose.yaml ]] && cp compose.yaml compose.yaml.prev
mv compose.yaml.next compose.yaml
ok=1
compose "$SHA" compose.yaml up -d --remove-orphans || ok=0
if ((ok)); then
	ok=0
	for ((i = 0; i < HEALTH_TIMEOUT; i += 5)); do
		if healthy; then ok=1; break; fi
		sleep 5
	done
fi

if ((ok)); then
	echo "$SHA" > REVISION
	install -m 755 deploy.sh.next deploy.sh && rm -f deploy.sh.next
	# keep the images of this and the previous release for rollback
	docker images --format '{{.Repository}}:{{.Tag}}' | grep "^$REPO/" \
		| grep -v -e ":$SHA\$" ${PREV:+-e ":$PREV\$"} | xargs -r docker rmi >/dev/null 2>&1 || true
	log "deployed $SHA"
	exit 0
fi

# 4. rollback (images and compose.yaml only; the schema stays migrated)
log "DEPLOY FAILED for $SHA"
compose "$SHA" compose.yaml logs --tail 40 migrate web gateway mobile-api || true
rm -f deploy.sh.next
if [[ -n "$PREV" ]] && docker image inspect "$REPO/web:$PREV" "$REPO/gateway:$PREV" >/dev/null 2>&1; then
	[[ -f compose.yaml.prev ]] && mv compose.yaml.prev compose.yaml
	rollback=(web gateway)
	if docker image inspect "$REPO/mobile:$PREV" >/dev/null 2>&1; then
		rollback+=(mobile-api)
	else
		# releases before the mobile image existed didn't run it
		compose "$PREV" compose.yaml rm -sf mobile-api || true
	fi
	compose "$PREV" compose.yaml up -d --no-deps "${rollback[@]}"
	log "rolled back to $PREV; database backup from before the migration: $backup"
else
	log "no images for the previous release ${PREV:-none}, nothing to roll back to; backup: $backup"
fi
exit 1
