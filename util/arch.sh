#!/usr/bin/env bash

set -e

if ! [ -x "$(command -v yay)" ]; then
    sudo pacman -S --needed git base-devel
    git clone https://aur.archlinux.org/yay.git /tmp/yay
    cd /tmp/yay
    makepkg -si --noconfirm
    cd -
    rm -rf /tmp/yay
fi

SCRIPT_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
INSTALL_CMD="yay -S --noconfirm"
source "$SCRIPT_DIR/lib.sh"

yay

install bat
install binocle
install btop
install dust
install eza
install fd
install ffmpeg
install firefox
install fish
install fzf
install ghostty
install github-cli gh
install hexyl
install hunspell
install hyperfine
install jq
install just
install lefthook
install lf
install mold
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
install zed zeditor
install zoxide

# install rustup
