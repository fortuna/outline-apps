// Copyright 2026 The Outline Authors
// SPDX-License-Identifier: Apache-2.0

import assert from 'node:assert/strict';
import {readFile, writeFile} from 'node:fs/promises';
import path from 'node:path';
import {pathToFileURL} from 'node:url';

const spec = await readFile(new URL('./CHECKLIST.md', import.meta.url), 'utf8');
export const cases = new Map();
for (const row of spec.split('\n')) {
  const fields = row.split('|').map(s => s.trim());
  const id = /^`([\w.]+)`$/.exec(fields[1])?.[1];
  if (!id) continue;
  assert.ok(!cases.has(id), 'Duplicate checklist ID ' + id);
  cases.set(id, {
    priority: fields[2],
    criterion: fields[3],
    evidence: fields[4],
  });
}
assert.ok(cases.size, 'Expected release cases in CHECKLIST.md');

export function idsFor(name) {
  const ids =
    name.match(/\b(?:App|Vpn|Net|Ui|Report)(?:\.[A-Za-z0-9]+)+/g) || [];
  for (const id of ids) assert.ok(cases.has(id), 'Unknown release case ' + id);
  return ids;
}

function esc(value) {
  return String(value).replace(
    /[&<>"']/g,
    c =>
      ({
        '&': '&amp;',
        '<': '&lt;',
        '>': '&gt;',
        '"': '&quot;',
        "'": '&#39;',
      })[c]
  );
}

export async function writeReport(dir, checks, status, screenshots = []) {
  if (status === 'passed' && checks.some(c => c.status === 'skipped'))
    status = 'passed with skips';
  const data = {
    status,
    platform: process.platform,
    architecture: process.arch,
    installerSha256: process.env.OUTLINE_QA_INSTALLER_SHA256,
    expectedVersion: process.env.OUTLINE_QA_VERSION,
    checks,
    screenshots,
  };
  await writeFile(path.join(dir, 'report.json'), JSON.stringify(data, null, 2));
  const rows = checks
    .map(c => {
      const ids = c.ids ?? idsFor(c.name);
      const expectation = ids
        .map(id => {
          const item = cases.get(id);
          return esc(
            item.priority +
              ' · ' +
              item.criterion.replaceAll('**', '').replaceAll('`', '')
          );
        })
        .join('<br>');
      return `<tr><td><b class="${esc(c.status)}">${esc(c.status)}</b></td><td>${esc(c.name)}</td><td>${expectation}${c.reason ? '<p>' + esc(c.reason) + '</p>' : ''}</td></tr>`;
    })
    .join('\n');
  const images = screenshots
    .map(
      ({file, label}) =>
        `<figure><a href="${esc(file)}"><img width="320" src="${esc(file)}" alt="${esc(label)}"></a><figcaption>${esc(label)}</figcaption></figure>`
    )
    .join('\n');
  await writeFile(
    path.join(dir, 'report.html'),
    `<!doctype html><html lang="en"><meta charset="utf-8"><meta name="viewport" content="width=device-width"><title>Outline QA report</title>
<style>body{font:16px/1.45 system-ui;margin:2rem auto;padding:0 1rem;max-width:70rem;color:#17252a}table{border-collapse:collapse;width:100%}th,td{text-align:left;vertical-align:top;padding:.55rem;border-bottom:1px solid #ccd5d8}th{background:#eff4f4}code{overflow-wrap:anywhere}figure{display:inline-block;margin:1rem .5rem}img{max-width:100%;height:auto;border:1px solid #ccd5d8}.passed{color:#145d41}.failed,.gap{color:#972e22}.skipped{color:#674d08}</style>
<h1>Outline QA · ${esc(status)}</h1><p><strong>${esc(data.platform)} / ${esc(data.architecture)}</strong>${data.expectedVersion ? ' · Expected version ' + esc(data.expectedVersion) : ''}</p>
${data.installerSha256 ? '<p>Installer SHA-256 <code>' + esc(data.installerSha256) + '</code></p>' : ''}
<h2>Run results</h2><p>Automated observations for this run. Use the release checklist for visual review, production feedback and remaining platform sign-off.</p>
<table><thead><tr><th>Result</th><th>Check</th><th>Acceptance criteria / notes</th></tr></thead><tbody>${rows}</tbody></table>
${images ? '<h2>Screenshots</h2>' + images : ''}</html>`
  );
  console.log('QA report: ' + path.resolve(dir, 'report.html'));
}

// The native installer scripts append tab-separated observations. Start with an
// empty report so a failed installation cannot inherit a previous UI result.
if (
  process.argv[1] &&
  import.meta.url === pathToFileURL(process.argv[1]).href
) {
  const [mode, outcome] = process.argv.slice(2);
  const dir = process.env.OUTLINE_QA_RESULTS;
  const journal = path.join(dir, 'installer.tsv');
  if (mode === 'start') {
    await writeFile(journal, '');
    await writeReport(dir, [], 'running');
  } else {
    assert.equal(mode, 'finish');
    const ui = JSON.parse(
      await readFile(path.join(dir, 'report.json'), 'utf8')
    );
    const events = (await readFile(journal, 'utf8'))
      .trim()
      .split(/\r?\n/)
      .filter(Boolean);
    const install = new Map();
    for (const event of events) {
      const [status, name, reason] = event.split('\t');
      install.set(name, {status, name, ids: idsFor(name), reason});
    }
    const checks = [...install.values(), ...ui.checks];
    for (const check of checks)
      if (check.status === 'running') check.status = 'failed';
    const status =
      outcome !== '0' || checks.some(c => c.status === 'failed')
        ? 'failed'
        : checks.some(c => c.status === 'gap')
          ? 'completed with gaps'
          : 'passed';
    await writeReport(dir, checks, status, ui.screenshots);
  }
}
