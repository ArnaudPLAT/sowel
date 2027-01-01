#!/bin/sh
# Installs the recipe in the Sowel of this machine (a Raspberry Pi for instance), then restarts it.
#   sh local/install.sh                          Sowel in Docker, container "sowel"
#   SOWEL_CONTAINER=name sh local/install.sh     another container name
#   SOWEL_DIR=/opt/sowel sh local/install.sh     Sowel without Docker
set -eu
here=$(cd "$(dirname "$0")/.." && pwd)
[ -f "$here/dist/index.js" ] || { echo "dist/index.js absent : lancez d'abord npm ci && npm run build"; exit 1; }

if [ -n "${SOWEL_DIR:-}" ]; then
  cd "$SOWEL_DIR"
  node "$here/local/install.cjs"
  echo "Redémarrez maintenant le service Sowel."
  exit 0
fi

name=${SOWEL_CONTAINER:-sowel}
docker=docker
docker info >/dev/null 2>&1 || docker="sudo docker"
$docker inspect "$name" >/dev/null 2>&1 || {
  echo "Conteneur « $name » introuvable. Conteneurs en marche :"
  $docker ps --format '  {{.Names}} ({{.Image}})' || true
  exit 1
}
$docker exec "$name" rm -rf /tmp/summer-comfort
$docker exec "$name" mkdir -p /tmp/summer-comfort
for item in manifest.json package.json dist local; do
  $docker cp "$here/$item" "$name:/tmp/summer-comfort/$item"
done
$docker exec "$name" node /tmp/summer-comfort/local/install.cjs
$docker restart "$name" >/dev/null
echo "Sowel redémarre. Créez la recette « Volets et Velux » dans la page Recettes."
