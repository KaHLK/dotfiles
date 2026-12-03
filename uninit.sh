#!/usr/bin/env bash
set -e

CONFIG_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)/config"

echo "Unstowing dotfiles from $CONFIG_DIR..."
# Each directory in config/ is a stow package
cd "$CONFIG_DIR"
PACKAGES=(*/)
stow --dotfiles -t "$HOME" -D "${PACKAGES[@]%/}"

echo "Done."
