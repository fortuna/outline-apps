#!/usr/bin/env bash
# Copyright 2026 The Outline Authors
# SPDX-License-Identifier: Apache-2.0
set -euo pipefail

# Invoked as a normal desktop user on a disposable guest with passwordless sudo.
qa=$(cd "$(dirname "$0")" && pwd)
installer=$(realpath "$1")
pkg=$(dpkg-deb -f "$installer" Package)
[[ "$pkg" == outline-client ]]
[[ "$(dpkg-deb -f "$installer" Architecture)" == "$(dpkg --print-architecture)" ]]
if [[ "$(dpkg-query -W -f='${Status}' "$pkg" 2>/dev/null || true)" == 'install ok installed' ]]; then
  echo 'Expected a clean Ubuntu guest' >&2
  exit 1
fi
if [[ -n "${2:-}" ]]; then
  previous=$(realpath "$2")
  [[ "$(dpkg-deb -f "$previous" Package)" == "$pkg" ]]
  dpkg --compare-versions "$(dpkg-deb -f "$previous" Version)" lt "$(dpkg-deb -f "$installer" Version)"
  sudo -n apt-get -y install "$previous"
  echo 'Checking App.Install.Upgrade'
fi
sudo -n apt-get -y install "$installer"
[[ "$(dpkg-query -W -f='${Version}' "$pkg")" == "$(dpkg-deb -f "$installer" Version)" ]]
getcap /opt/Outline/Outline | grep -q cap_net_admin
dbus-run-session -- xvfb-run -a node "$qa/desktop.mjs" /opt/Outline/Outline
