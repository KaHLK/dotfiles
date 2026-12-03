#!/usr/bin/env bash

set -e

xcode-select --install 2>/dev/null || true

# MacPorts must be installed manually from https://www.macports.org/install.php
if ! [ -x "$(command -v port)" ]; then
    echo "MacPorts is not installed. Download and install it from https://www.macports.org/install.php"
    exit 1
fi

SCRIPT_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
INSTALL_CMD="sudo port install"
source "$SCRIPT_DIR/lib.sh"

sudo port selfupdate
sudo port upgrade outdated

if ! [ -x "$(command -v ghostty)" ]; then
    echo ""
    echo "Ghostty must be installed manually: https://ghostty.org/download"
fi

if ! [ -d "/Applications/Firefox.app" ]; then
    echo ""
    echo "Firefox must be installed manually: https://www.mozilla.org/firefox/new/"
fi

install bat
install binocle
install btop
install colima
install coreutils-uutils
install dust
install eza
install fd
install ffmpeg
install fish
install flock
install fzf
install gh
install git
install hexyl
install hunspell
install hyperfine
install jq
install just
install lefthook
install lf
install neovim nvim
install ouch
install pastel
install ripgrep rg
install scc
install scrcpy
install shellcheck
install starship
install stow
install tmux
install zoxide
