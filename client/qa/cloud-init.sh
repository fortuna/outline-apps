#!/bin/bash
# Copyright 2026 The Outline Authors
# SPDX-License-Identifier: Apache-2.0
# NoCloud executes this script once, as root.
set -eu
mkdir -p /mnt/qa /mnt/results
mount -o ro LABEL=cidata /mnt/qa
mount LABEL=QA_RESULT /mnt/results
finish() {
  status=$?
  echo "$status" > /mnt/results/status.txt
  sync
  poweroff
}
trap finish EXIT
exec > /mnt/results/qa.log 2>&1
export DEBIAN_FRONTEND=noninteractive
apt-get -o Acquire::Retries=2 update
apt-get -y --no-install-recommends install nodejs xvfb xauth dbus-x11 curl network-manager libgtk-3-0 libgbm1 libasound2t64 libxss1 libdrm2 libxkbcommon0
args=(/mnt/qa/installer.deb)
if [[ -f /mnt/qa/previous.deb ]]; then args+=(/mnt/qa/previous.deb); fi
if [[ -f /mnt/qa/live.json ]]; then export OUTLINE_QA_LIVE="$(cat /mnt/qa/live.json)"; fi
if [[ -f /mnt/qa/version.txt ]]; then export OUTLINE_QA_VERSION="$(cat /mnt/qa/version.txt)"; fi
cd /mnt/qa
runuser -u ubuntu -- bash ./linux.sh "${args[@]}"
