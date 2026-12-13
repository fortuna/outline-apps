// Copyright 2026 The Outline Authors
// SPDX-License-Identifier: Apache-2.0

import assert from 'node:assert/strict';
import {once} from 'node:events';
import {createServer} from 'node:http';
import {randomUUID} from 'node:crypto';
import {gunzipSync} from 'node:zlib';

// This synthetic DSN is compiled only into the desktop QA artifacts.
const dsn = 'http://preflight@127.0.0.1:18973/1';

export async function checkFeedback(page) {
  // Use the same packaged environment document the renderer reads on startup.
  const configured = await page.evaluate(
    () =>
      new Promise((resolve, reject) => {
        const request = new XMLHttpRequest();
        request.open('GET', 'environment.json');
        request.responseType = 'json';
        request.onload = () => resolve(request.response?.SENTRY_DSN);
        request.onerror = () =>
          reject(new Error('Cannot read build environment'));
        request.send();
      })
  );
  assert.ok(
    configured === dsn,
    'Feedback test requires a build for the loopback receiver'
  );
  const marker = 'Outline QA ' + randomUUID();
  let received = false;
  const receiver = createServer(async (req, res) => {
    try {
      assert.equal(req.method, 'POST');
      assert.equal(req.url.split('?')[0], '/api/1/envelope/');
      const chunks = [];
      for await (const chunk of req) chunks.push(chunk);
      let content = Buffer.concat(chunks);
      if (req.headers['content-encoding'] === 'gzip')
        content = gunzipSync(content);
      // Envelope headers and items are newline-delimited JSON. Only a feedback
      // event with this run's message counts as delivery.
      for (const line of content.toString('utf8').split('\n').filter(Boolean)) {
        if (JSON.parse(line).contexts?.feedback?.message === marker)
          received = true;
      }
      res.writeHead(200).end('{}');
    } catch {
      res.writeHead(400).end();
    }
  });
  receiver.listen(18973, '127.0.0.1');
  await once(receiver, 'listening');
  try {
    const form = page.locator('contact-view support-form');
    await form.locator('[name=email] input').fill('preflight@example.invalid');
    await form.locator('[name=description] textarea').fill(marker);
    await form.locator('mwc-button[type=submit]').click();
    await page
      .locator('#toast')
      .filter({hasText: /thanks/i})
      .waitFor();
    const deadline = Date.now() + 30000;
    while (!received && Date.now() < deadline)
      await new Promise(resolve => setTimeout(resolve, 200));
    assert.ok(received, 'Feedback envelope did not reach the test receiver');
  } finally {
    receiver.closeAllConnections();
    await new Promise(resolve => receiver.close(resolve));
  }
}
