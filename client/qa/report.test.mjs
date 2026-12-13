// Copyright 2026 The Outline Authors
// SPDX-License-Identifier: Apache-2.0

import assert from 'node:assert/strict';
import {execFileSync} from 'node:child_process';
import {mkdtemp, readFile, rm, writeFile} from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import test from 'node:test';
import {fileURLToPath} from 'node:url';
import {cases, idsFor, writeReport} from './report.mjs';

test('each checklist case is referenced by an implementation', async () => {
  const used = new Set();
  for (const file of ['desktop.mjs', 'linux.sh', 'windows.ps1']) {
    const code = await readFile(new URL(file, import.meta.url), 'utf8');
    for (const id of idsFor(code)) used.add(id);
  }
  assert.deepEqual(used, new Set(cases.keys()));
  assert.throws(() => idsFor('Vpn.Unknown'), /Unknown release case/);
});

test('installer failures retain UI evidence and mark the active case failed', async t => {
  const dir = await mkdtemp(path.join(os.tmpdir(), 'qa-report-'));
  t.after(() => rm(dir, {recursive: true, force: true}));
  const script = fileURLToPath(new URL('report.mjs', import.meta.url));
  const run = (...args) =>
    execFileSync(process.execPath, [script, ...args], {
      env: {...process.env, OUTLINE_QA_RESULTS: dir},
    });
  run('start');
  await writeReport(
    dir,
    [{name: 'Ui.About', status: 'passed', ids: ['Ui.About']}],
    'passed',
    [{file: 'about.png', label: 'About'}]
  );
  await writeFile(path.join(dir, 'installer.tsv'), 'running\tApp.Uninstall\n');
  run('finish', '1');
  const data = JSON.parse(await readFile(path.join(dir, 'report.json')));
  assert.equal(data.status, 'failed');
  assert.deepEqual(
    data.checks.map(c => c.status),
    ['failed', 'passed']
  );
  assert.match(
    await readFile(path.join(dir, 'report.html'), 'utf8'),
    /src="about.png"/
  );
});
