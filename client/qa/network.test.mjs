// Copyright 2026 The Outline Authors
// SPDX-License-Identifier: Apache-2.0

import assert from 'node:assert/strict';
import dgram from 'node:dgram';
import net from 'node:net';
import {once} from 'node:events';
import test from 'node:test';
import {probeEcho} from './network.mjs';

test('TCP checks the complete response across multiple reads', async t => {
  const server = net.createServer(socket =>
    socket.once('data', chunk => {
      socket.write(chunk.subarray(0, 3));
      setImmediate(() => socket.end(chunk.subarray(3)));
    })
  );
  server.listen(0, '127.0.0.1');
  await once(server, 'listening');
  t.after(() => server.close());
  await probeEcho('tcp', {host: '127.0.0.1', port: server.address().port});
});

test('UDP requires the payload to make a round trip', async t => {
  const server = dgram.createSocket('udp4');
  server.bind(0, '127.0.0.1');
  await once(server, 'listening');
  t.after(() => server.close());
  const endpoint = {host: '127.0.0.1', port: server.address().port};
  server.once('message', (data, peer) =>
    server.send(data, peer.port, peer.address)
  );
  await probeEcho('udp', endpoint);
  server.once('message', (_, peer) =>
    server.send('wrong', peer.port, peer.address)
  );
  await assert.rejects(probeEcho('udp', endpoint), /Wrong UDP echo/);
});
