#!/bin/bash
# Copyright 2026 The Outline Authors
# SPDX-License-Identifier: Apache-2.0
# NoCloud executes this script once, as root.
set -eu
mkdir -p /mnt/qa /mnt/results
mount -o ro LABEL=cidata /mnt/qa
mount -o "uid=$(id -u ubuntu),gid=$(id -g ubuntu)" LABEL=QA_RESULT /mnt/results
finish() {
  status=$?
  echo "$status" > /mnt/results/status.txt
  sync
  poweroff
}
trap finish EXIT
exec > /mnt/results/qa.log 2>&1
export DEBIAN_FRONTEND=noninteractive OUTLINE_QA_VM=1 OUTLINE_QA_RESULTS=/mnt/results
# Use HTTPS for the Ubuntu cloud image's archive indexes and packages.
sed -i -E 's@http://((archive|security|ports)\.ubuntu\.com)/@https://\1/@g' /etc/apt/sources.list.d/ubuntu.sources
apt-get -o Acquire::Retries=2 update
apt-get -y --no-install-recommends install nodejs xvfb xauth dbus-x11 curl network-manager libgtk-3-0 libgbm1 libasound2t64 libxss1 libdrm2 libxkbcommon0
args=(/mnt/qa/installer.deb)
if [[ -f /mnt/qa/previous.deb ]]; then args+=(/mnt/qa/previous.deb); fi
if [[ -f /mnt/qa/live.json ]]; then export OUTLINE_QA_LIVE="$(cat /mnt/qa/live.json)"; fi
if [[ -f /mnt/qa/version.txt ]]; then export OUTLINE_QA_VERSION="$(cat /mnt/qa/version.txt)"; fi
[[ ! -f /mnt/qa/slow ]] || export OUTLINE_QA_SLOW=1
if [[ -f /mnt/qa/live.json ]] && node -e 'process.exit(JSON.parse(process.env.OUTLINE_QA_LIVE).web ? 0 : 1)'; then
  apt-get -y install chromium-browser
fi
[[ ! -f /mnt/qa/feedback ]] || export OUTLINE_QA_FEEDBACK=1
cd /mnt/qa
runuser -u ubuntu -- bash ./linux.sh "${args[@]}"
