#!/bin/sh
# Bring this Farmhand up to date in one go: the newest code from GitHub, then every part of it (database, server,
# web page, camera relay) started together, so a part added later is never left out. The server and the web page are
# the images published on GitHub for exactly this commit (.github/workflows/images.yml), downloaded rather than built
# here; one not published yet (just merged, still being built) or not reachable is built here from this folder, as
# before. Your data is kept in the Docker volumes. Safe to run again. Run it from anywhere:  sudo sh update.sh
set -e
cd "$(dirname "$0")"
git pull

# The tag the images of this commit are published under (sha-<first 7 characters>). With changes of your own in
# backend/ or frontend/, no published image has them, so both are built here and tagged `local`.
if [ -n "$(git status --porcelain -- backend frontend)" ]; then
  tag=local
else
  tag="sha-$(git rev-parse HEAD | cut -c1-7)"
fi

# Kept in .env (git-ignored), which docker compose reads by itself, so a later `docker compose up -d`, `ps` or `logs`
# uses the same images. Any other lines in .env are left as they are.
touch .env
grep -v '^FARMHAND_TAG=' .env > .env.new || true
echo "FARMHAND_TAG=$tag" >> .env.new
mv .env.new .env

for service in api web; do
  image="ghcr.io/the-original-reth/farmhand-$service:$tag"
  if [ "$tag" = local ]; then
    docker compose build "$service"
  else
    # A missing image is only a warning here, so look for it afterwards rather than trust the answer
    docker compose pull "$service" || true
    if ! docker image inspect "$image" > /dev/null 2>&1; then
      echo "No published $image yet: building it here instead (takes a few minutes)."
      docker compose build "$service"
    fi
  fi
done

docker compose up -d --remove-orphans

# Older Farmhand images (earlier versions, and the ones built here before images were published) are no longer used.
# One a container still runs is refused and left alone.
docker image ls --format '{{.Repository}}:{{.Tag}}' \
  | grep -E '^ghcr\.io/the-original-reth/farmhand-(api|web):' \
  | grep -v ":$tag\$" \
  | xargs -r docker image rm > /dev/null 2>&1 || true
docker image rm "$(basename "$PWD")-api" "$(basename "$PWD")-web" > /dev/null 2>&1 || true

docker compose ps
