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
install dust
install eza
install fd
install firefox
install fish
install fzf
install ghostty
install jq
install just
install lefthook
install lf
install mold
install neovim nvim
install scc
install scrcpy
install stow
install zed zeditor

# install rustup
