#!/usr/bin/env bash
set -e

if ! [ -x "$(command -v stow)" ]; then
    echo "stow is not installed. Please install it and re-run."
    exit 1
fi

CONFIG_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)/config"

echo "Stowing dotfiles from $CONFIG_DIR..."
# Each directory in config/ is a stow package
cd "$CONFIG_DIR"
PACKAGES=(*/)
stow --dotfiles -t "$HOME" "${PACKAGES[@]%/}"

echo "Done."
