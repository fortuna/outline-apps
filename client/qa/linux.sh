#!/usr/bin/env bash
# Copyright 2026 The Outline Authors
# SPDX-License-Identifier: Apache-2.0
set -euo pipefail

# Invoked as a normal desktop user on a disposable guest with passwordless sudo.
qa=$(cd "$(dirname "$0")" && pwd)
installer=$(realpath "$1")
OUTLINE_QA_INSTALLER_SHA256=$(sha256sum < "$installer" | cut -d ' ' -f 1)
export OUTLINE_QA_INSTALLER_SHA256
echo "Installer SHA-256 $OUTLINE_QA_INSTALLER_SHA256"
export OUTLINE_QA_RESULTS="${OUTLINE_QA_RESULTS:-$(mktemp -d)}"
mkdir -p "$OUTLINE_QA_RESULTS"
node "$qa/report.mjs" start
finish() {
  local code=$?
  node "$qa/report.mjs" finish "$code" || exit 1
}
trap finish EXIT
record() { printf '%s\t%s\t%s\n' "$1" "$2" "${3:-}" >> "$OUTLINE_QA_RESULTS/installer.tsv"; }
record running 'Linux package installation'
pkg=$(dpkg-deb -f "$installer" Package)
[[ "$pkg" == outline-client ]]
[[ "$(dpkg-deb -f "$installer" Architecture)" == "$(dpkg --print-architecture)" ]]
if [[ "$(dpkg-query -W -f='${Status}' "$pkg" 2>/dev/null || true)" == 'install ok installed' ]]; then
  echo 'Expected a clean Ubuntu guest' >&2
  exit 1
fi
if [[ -n "${2:-}" ]]; then
  record running App.Install.Upgrade
  previous=$(realpath "$2")
  [[ "$(dpkg-deb -f "$previous" Package)" == "$pkg" ]]
  dpkg --compare-versions "$(dpkg-deb -f "$previous" Version)" lt "$(dpkg-deb -f "$installer" Version)"
  sudo -n apt-get -y install "$previous"
  echo 'Checking App.Install.Upgrade'
else
  record skipped App.Install.Upgrade 'No previous package'
fi
sudo -n apt-get -y install "$installer"
[[ "$(dpkg-query -W -f='${Version}' "$pkg")" == "$(dpkg-deb -f "$installer" Version)" ]]
getcap /opt/Outline/Outline | grep -q cap_net_admin
record passed 'Linux package installation'
if [[ -n "${2:-}" ]]; then record passed App.Install.Upgrade; fi
dbus-run-session -- xvfb-run -a node "$qa/desktop.mjs" /opt/Outline/Outline
