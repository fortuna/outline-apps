// Copyright 2026 The Outline Authors
// SPDX-License-Identifier: Apache-2.0

import assert from 'node:assert/strict';
import {execFileSync} from 'node:child_process';
import {randomBytes} from 'node:crypto';
import dgram from 'node:dgram';
import net from 'node:net';

// Fresh sockets exercise the guest's current routes. The remote echo service
// must return exactly the bytes sent; TCP responses may span several reads.
export async function probeEcho(protocol, {host, port}) {
  const payload = randomBytes(32);
  const udp = protocol === 'udp';
  const socket = udp ? dgram.createSocket('udp4') : new net.Socket();
  try {
    await new Promise((resolve, reject) => {
      const timer = setTimeout(
        () => finish(new Error(protocol + ' echo timed out')),
        10000
      );
      function finish(err) {
        clearTimeout(timer);
        if (err) reject(err);
        else resolve();
      }
      socket.once('error', finish);
      if (udp) {
        socket.once('message', data =>
          finish(data.equals(payload) ? null : new Error('Wrong UDP echo'))
        );
        socket.connect(port, host, () => socket.send(payload));
      } else {
        let received = Buffer.alloc(0);
        socket.on('data', chunk => {
          received = Buffer.concat([received, chunk]);
          if (received.length >= payload.length) {
            finish(
              received.equals(payload) ? null : new Error('Wrong TCP echo')
            );
          }
        });
        socket.once('end', () => finish(new Error('Incomplete TCP echo')));
        socket.connect(port, host, () => socket.write(payload));
      }
    });
  } finally {
    if (udp) socket.close();
    else socket.destroy();
  }
}

// Only the VM boot scripts enable this check. Discover the physical uplink
// before Outline installs any routes, and restore it even if the UI times out.
export function guestLink() {
  if (process.env.OUTLINE_QA_VM !== '1') return;
  if (process.platform === 'linux') {
    const routes = JSON.parse(
      execFileSync('ip', ['-j', '-4', 'route', 'show', 'default'])
    );
    assert.equal(routes.length, 1, 'Expected one default guest uplink');
    return up =>
      execFileSync('sudo', [
        '-n',
        'ip',
        'link',
        'set',
        'dev',
        routes[0].dev,
        up ? 'up' : 'down',
      ]);
  }
  const powershell = command =>
    execFileSync(
      'powershell.exe',
      [
        '-NoProfile',
        '-NonInteractive',
        '-Command',
        "$ErrorActionPreference='Stop'; " + command,
      ],
      {encoding: 'utf8'}
    );
  const id = Number(
    powershell(
      '(Get-NetIPConfiguration | Where-Object IPv4DefaultGateway).InterfaceIndex'
    )
  );
  assert.ok(
    Number.isSafeInteger(id) && id > 0,
    'Expected one Windows guest uplink'
  );
  return up =>
    powershell(
      'Get-NetAdapter -InterfaceIndex ' +
        id +
        ' | ' +
        (up ? 'Enable-NetAdapter' : 'Disable-NetAdapter') +
        ' -Confirm:$false'
    );
}
