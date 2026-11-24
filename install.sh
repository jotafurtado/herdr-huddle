#!/bin/sh
# Install the huddle mod and the herdr-huddle CLI.
# Follow RECIPE.md for optional changes to AGENTS.md and agent configuration.
# Author: Jota Furtado. MIT license.
set -eu
here="$(cd "$(dirname "$0")" && pwd)"
app_home="${HERDR_APP_HOME:-$HOME/.config/herdr-app}"
bin_dir="${BIN_DIR:-$HOME/.local/bin}"

command -v bun >/dev/null 2>&1 || { echo "Bun is required. Install it from https://bun.sh." >&2; exit 1; }
command -v herdr-app >/dev/null 2>&1 || { echo "herdr-app was not found on PATH." >&2; exit 1; }

mkdir -p "$app_home/mods" "$bin_dir"
target="$app_home/mods/huddle"
if [ -e "$target" ] && [ ! -L "$target" ]; then
  echo "$target already exists and is not a symlink. Remove or rename it first." >&2
  exit 1
fi
ln -sfn "$here/mods/huddle" "$target"
ln -sfn "$here/cli/bin/herdr-huddle" "$bin_dir/herdr-huddle"

herdr-app check "$target"
"$bin_dir/herdr-huddle" version >/dev/null
echo "Installed the mod at $target and the CLI at $bin_dir/herdr-huddle."
case ":$PATH:" in *":$bin_dir:"*) ;; *) echo "Warning: $bin_dir is not on PATH." ;; esac
