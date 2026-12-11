#!/usr/bin/env bash
set -euo pipefail

REPO="tianrking/Anima"
INSTALL_DIR="${ANIMA_INSTALL_DIR:-$HOME/.local/bin}"

OS="$(uname -s | tr '[:upper:]' '[:lower:]')"
ARCH="$(uname -m)"

case "${OS}:${ARCH}" in
  darwin:arm64|darwin:aarch64) TARGET="anima-macos-arm64" ;;
  darwin:x86_64)               TARGET="anima-macos-x64" ;;
  linux:x86_64)                TARGET="anima-linux-x64" ;;
  *)
    echo "Prebuilt binary not available for ${OS}/${ARCH}."
    echo "Building from source with cargo..."
    cargo install --git "https://github.com/${REPO}.git" anima
    exit 0
    ;;
esac

mkdir -p "${INSTALL_DIR}"
TAG="$(curl -fsSL "https://api.github.com/repos/${REPO}/releases/latest" | grep -oE '"tag_name":\s*"[^"]+"' | head -n1 | cut -d'"' -f4 || true)"

if [ -n "${TAG}" ]; then
  URL="https://github.com/${REPO}/releases/download/${TAG}/${TARGET}.tar.gz"
  echo "Downloading ${URL}..."
  TMP_DIR="$(mktemp -d)"
  trap 'rm -rf "${TMP_DIR}"' EXIT
  curl -fsSL "${URL}" -o "${TMP_DIR}/anima.tar.gz"
  tar -xzf "${TMP_DIR}/anima.tar.gz" -C "${TMP_DIR}"
  install -m 755 "${TMP_DIR}/anima" "${INSTALL_DIR}/anima"
else
  echo "No published GitHub release found yet; building from source..."
  cargo install --git "https://github.com/${REPO}.git" anima
  exit 0
fi

echo "Installed Anima to ${INSTALL_DIR}/anima"
"${INSTALL_DIR}/anima" --version
echo "Ensure ${INSTALL_DIR} is in your PATH, then run:"
echo "  anima init --root /path/to/your/workspace && anima start"
