// Copyright 2026 The Outline Authors
// SPDX-License-Identifier: Apache-2.0

import assert from 'node:assert/strict';
import {spawn, execFileSync} from 'node:child_process';
import {randomBytes} from 'node:crypto';
import {existsSync} from 'node:fs';
import {mkdir, mkdtemp, readFile, rm} from 'node:fs/promises';
import {isIP, isIPv4} from 'node:net';
import {checkFeedback} from './feedback.mjs';
import {cases, idsFor, writeReport} from './report.mjs';
import {probeEcho, guestLink} from './network.mjs';
import os from 'node:os';
import path from 'node:path';
import {setTimeout as delay} from 'node:timers/promises';
import {chromium} from 'playwright-core';

const executable = process.argv[2];
const live = process.env.OUTLINE_QA_LIVE;
const caseNames = ['ip', 'hostname', 'prefix', 'online', 'json', 'websocket'];
const profile = await mkdtemp(path.join(os.tmpdir(), 'outline-preflight-'));
const cards = 'server-hero-card, server-row-card';
let child, page;
const results =
  process.env.OUTLINE_QA_RESULTS ||
  (await mkdtemp(path.join(os.tmpdir(), 'outline-qa-results-')));
const screenshots = [];
async function screenshot(file, label) {
  await page.screenshot({path: path.join(results, file)});
  screenshots.push({file, label});
}
const checks = [];
let step = 'configuration';

function skipped(name, reason) {
  checks.push({name, ids: idsFor(name), status: 'skipped', reason});
  console.log('SKIP ' + name + ' (' + reason + ')');
}

function finish(status) {
  const active = checks.findLast(check => check.status === 'running');
  if (active) active.status = status;
}
const timeScale = process.env.OUTLINE_QA_SLOW === '1' ? 6 : 1;

function checking(name) {
  finish('passed');
  step = name;
  checks.push({name, ids: idsFor(name), status: 'running'});
  console.log('Checking ' + name);
}

async function until(check, timeout = 20000) {
  const deadline = Date.now() + timeout * timeScale;
  do {
    if (await check()) return;
    await delay(150);
  } while (Date.now() < deadline);
  throw new Error('Condition timed out');
}

async function start() {
  const endpoint = path.join(profile, 'DevToolsActivePort');
  await rm(endpoint, {force: true});
  const env = {...process.env};
  delete env.OUTLINE_QA_LIVE;
  child = spawn(
    executable,
    [
      '--remote-debugging-address=127.0.0.1',
      '--remote-debugging-port=0',
      '--lang=en-US',
      '--user-data-dir=' + profile,
    ],
    {stdio: 'ignore', env}
  );
  let launchError;
  child.once('error', err => {
    launchError = err;
  });
  let port;
  await until(async () => {
    if (launchError) throw launchError;
    if (child.exitCode !== null || child.signalCode)
      throw new Error('Client exited at startup');
    try {
      port = (await readFile(endpoint, 'utf8')).split(/\r?\n/)[0];
      return /^\d+$/.test(port);
    } catch (err) {
      if (err.code !== 'ENOENT') throw err;
    }
  }, 60000);
  const browser = await chromium.connectOverCDP('http://127.0.0.1:' + port);
  await until(() => {
    page = browser
      .contexts()[0]
      ?.pages()
      .find(p => p.url().includes('index_electron.html'));
    return Boolean(page);
  });
  page.setDefaultTimeout(15000 * timeScale);
}

async function menu(icon) {
  await page
    .locator('root-header md-icon-button')
    .filter({hasText: 'menu'})
    .click();
  await page
    .locator('root-navigation md-list-item')
    .filter({
      has: page.locator('md-icon', {hasText: new RegExp('^' + icon + '$')}),
    })
    .click();
}

async function quit() {
  await menu('exit_to_app');
  await until(() => child.exitCode !== null || child.signalCode !== null);
  assert.equal(child.exitCode, 0);
}

async function openAdd() {
  await page
    .locator('root-header md-icon-button')
    .filter({has: page.getByText('add', {exact: true})})
    .click();
}

function card(name) {
  return page.locator(cards).filter({has: page.getByText(name, {exact: true})});
}

async function add(key, name) {
  const url = new URL(key);
  url.hash = name;
  await openAdd();
  const dialog = page.locator('add-access-key-dialog');
  await dialog.locator('textarea').fill(url.href);
  await dialog.locator('md-filled-button:not([disabled])').click();
  await card(name).locator('#server-name').waitFor();
}

async function language(id) {
  await menu('language');
  await page.locator('language-view [data-value="' + id + '"]').click();
}

async function verifyRoute(probe, expected) {
  // curl runs outside Electron, bypasses proxy environment variables and opens
  // a fresh IPv4 socket on each invocation. The endpoint returns the peer IP.
  const observed = execFileSync(
    process.platform === 'win32' ? 'curl.exe' : 'curl',
    ['-4fsS', '--noproxy', '*', '--max-time', '15', probe],
    {encoding: 'utf8', stdio: ['ignore', 'pipe', 'ignore']}
  ).trim();
  assert.ok(isIPv4(observed), 'Expected a plain IPv4 probe response');
  if (expected) assert.equal(observed, expected, 'Unexpected network egress');
  return observed;
}

async function connections(config, fixtures) {
  const baseline = await verifyRoute(config.probe);
  const setLink = guestLink();
  for (const {kind, name, egress} of fixtures) {
    const dynamic = ['online', 'json', 'websocket'].includes(kind);
    const id = dynamic
      ? 'Vpn.OnlineConfig.Connect'
      : kind === 'prefix'
        ? 'Vpn.Connect.WithPrefix'
        : 'Vpn.Connect';
    checking(id + ' / Net.Web (' + kind + ')');
    assert.ok(
      isIPv4(egress) && baseline !== egress,
      'VPN and direct egress must differ'
    );
    const target = card(name);
    const address = target.locator('.card-metadata-server-address');
    if (dynamic) assert.equal((await address.textContent()).trim(), '');
    await target.locator('.card-footer-button').click();
    await target
      .locator('[connection-state="connected"]')
      .waitFor({timeout: 60000});
    const tip = page.locator('auto-connect-dialog md-text-button');
    if (await tip.isVisible()) await tip.click();
    await verifyRoute(config.probe, egress);
    if (kind === 'ip') {
      if (setLink) {
        checking('Vpn.AutoReconnect');
        try {
          setLink(false);
          await target
            .locator('[connection-state="reconnecting"]')
            .waitFor({timeout: 45000});
        } finally {
          setLink(true);
        }
        await target
          .locator('[connection-state="connected"]')
          .waitFor({timeout: 90000});
        await verifyRoute(config.probe, egress);
      }
      if (!setLink) skipped('Vpn.AutoReconnect', 'local VM required');
      if (config.echo) {
        checking('Net.Raw.Tcp / Net.Raw.Udp');
        await probeEcho('tcp', config.echo);
        await probeEcho('udp', config.echo);
      } else skipped('Net.Raw.Tcp / Net.Raw.Udp', 'no echo endpoint');
      if (config.web) await browserChecks(config, egress);
      else
        skipped('Net.Web browser and DNS checks', 'no browser probe fixture');
    }
    if (dynamic) assert.match((await address.textContent()).trim(), /\S+:\d+/);
    checking(
      (dynamic ? 'Vpn.OnlineConfig.Disconnect' : 'Vpn.Disconnect') +
        ' (' +
        kind +
        ')'
    );
    await target.locator('.card-footer-button').click();
    await target.locator('[connection-state="disconnected"]').waitFor();
    await verifyRoute(config.probe, baseline);
    if (dynamic) assert.equal((await address.textContent()).trim(), '');
  }
}

async function browserChecks(config, expected) {
  checking('Net.Web (browser / DNS)');
  const browser = await chromium.launch({
    channel: process.platform === 'win32' ? 'msedge' : undefined,
    executablePath:
      process.platform === 'linux'
        ? process.env.OUTLINE_QA_BROWSER ||
          [
            '/usr/bin/google-chrome',
            '/usr/bin/chromium-browser',
            '/usr/bin/chromium',
          ].find(existsSync)
        : undefined,
  });
  try {
    const tab = await browser.newPage();
    const visit = async url => {
      const response = await tab.goto(url, {
        waitUntil: 'domcontentloaded',
        timeout: 30000,
      });
      assert.ok(response?.ok(), 'Web page failed to load');
    };
    await visit(config.web.url || 'https://www.google.com/');
    await visit(config.probe);
    assert.equal((await tab.locator('body').innerText()).trim(), expected);
    // The authoritative DNS / web fixture correlates a fresh hostname with
    // its resolver and returns the provider identifier as plain text.
    assert.ok(
      config.web.dnsProbe.includes('{nonce}'),
      'Expected a unique DNS probe host'
    );
    await visit(
      config.web.dnsProbe.replace('{nonce}', randomBytes(12).toString('hex'))
    );
    assert.equal(
      (await tab.locator('body').innerText()).trim(),
      config.web.resolver
    );
  } finally {
    await browser.close();
  }
}

async function run() {
  assert.ok(executable, 'Supply the installed Outline executable');
  const config = live ? JSON.parse(live) : undefined;
  if (live) {
    assert.ok(
      config && typeof config === 'object',
      'Expected live fixture object'
    );
    assert.equal(new URL(config.probe).protocol, 'https:');
  }
  const fixtures = (config ? caseNames : caseNames.slice(0, 4)).map(
    (kind, i) => {
      const auth = Buffer.from(
        'chacha20-ietf-poly1305:' + randomBytes(16).toString('hex')
      ).toString('base64url');
      const host = kind === 'hostname' ? 'example.invalid' : '192.0.2.1';
      const suffix = kind === 'prefix' ? '?prefix=HTTP%2F1.1' : '';
      const key = config
        ? config[kind].key
        : kind === 'online'
          ? 'ssconf://example.invalid/qa'
          : 'ss://' + auth + '@' + host + ':' + (9001 + i) + '/' + suffix;
      assert.ok(key.startsWith(i < 3 ? 'ss://' : 'ssconf://'));
      const url = new URL(key);
      if (kind === 'ip') assert.ok(isIP(url.hostname.replace(/^\[|\]$/g, '')));
      if (kind === 'hostname') assert.ok(url.hostname && !isIP(url.hostname));
      if (kind === 'prefix') assert.ok(url.searchParams.get('prefix'));
      return {kind, name: 'QA ' + kind, key, egress: config?.[kind].egress};
    }
  );

  checking('App.Start / Vpn.Default.Clean');
  await start();
  await page.locator('privacy-acknowledgement-dialog md-filled-button').click();
  const dialog = page.locator('add-access-key-dialog');
  await dialog.locator('md-text-button').click();
  await page.locator('servers-view header button').waitFor();
  assert.equal(await page.locator(cards).count(), 0);

  checking('Ui.I18n / Ui.I18n.FarsiAlt');
  const wiki = page.locator('servers-view footer a[href*="reddit"]');
  assert.equal(await wiki.count(), 0);
  await language('fa');
  await page.locator('html[dir=rtl]').waitFor({state: 'attached'});
  await wiki.waitFor();
  await screenshot('farsi-home.png', 'Farsi empty server list');
  await openAdd();
  await dialog.locator('textarea').waitFor();
  await screenshot('farsi-add.png', 'Farsi add-key dialog');
  checking('Vpn.AddKey.InvalidKey');
  await dialog.locator('textarea').fill('test://invalid-key');
  await dialog.locator('md-filled-text-field[error]').waitFor();
  assert.equal(
    await dialog.locator('md-filled-button').evaluate(el => el.disabled),
    true
  );
  await dialog.locator('md-text-button').click();
  checking('Vpn.AddKey (ip, Farsi)');
  await add(fixtures[0].key, fixtures[0].name);
  await language('en');
  await page.locator('html[dir=ltr]').waitFor({state: 'attached'});
  await wiki.waitFor({state: 'detached'});

  for (const {name, key, kind} of fixtures.slice(1)) {
    const id =
      kind === 'prefix'
        ? 'Vpn.AddKey.WithPrefix'
        : ['online', 'json', 'websocket'].includes(kind)
          ? 'Vpn.OnlineConfig.AddKey'
          : 'Vpn.AddKey';
    checking(id + ' (' + kind + ')');
    await add(key, name);
  }

  checking('Ui.ServerRename');
  const first = card(fixtures[0].name);
  await first.locator('.card-menu-button').click();
  await first
    .locator('md-menu-item')
    .filter({hasText: /rename/i})
    .click();
  await first.locator('server-rename-dialog input').fill('QA renamed');
  await first.locator('server-rename-dialog md-filled-button').click();
  fixtures[0].name = 'QA renamed';
  await card('QA renamed').locator('#server-name').waitFor();
  await page
    .locator('#toast')
    .filter({hasText: /renamed/i})
    .waitFor();

  checking('App.Terminate / restart and verify persisted keys and name');
  await quit();
  await start();
  for (const {name} of fixtures)
    await card(name).locator('#server-name').waitFor();
  assert.equal(await page.locator(cards).count(), fixtures.length);

  if (config) await connections(config, fixtures);
  else {
    const liveIds = [...cases.keys()].filter(id =>
      /^(?:Net\.|Vpn\.(?:AutoReconnect|(?:OnlineConfig\.)?(?:Connect|Disconnect)))/.test(
        id
      )
    );
    for (const id of liveIds) skipped(id, 'no OUTLINE_QA_LIVE fixture');
  }
  if (process.env.OUTLINE_QA_FEEDBACK === '1') {
    checking('Report.UserFeedback');
    await menu('feedback');
    await checkFeedback(page);
  } else skipped('Report.UserFeedback', 'requires QA receiver build');
  if (process.env.OUTLINE_QA_VERSION) {
    checking('Ui.About');
    await menu('info');
    const version = await page.locator('about-view header h2').innerText();
    assert.equal(
      /^Version\s+(\S+)/.exec(version.trim())?.[1],
      process.env.OUTLINE_QA_VERSION
    );
    assert.ok(!version.includes('-dev'));
    await screenshot('about.png', 'About and release version');
    await page
      .locator('root-header md-icon-button')
      .filter({hasText: 'arrow_back'})
      .click();
  } else skipped('Ui.About release version', 'no expected release version');
  checking('App.Terminate');
  await quit();
}

try {
  // The Windows VM writes directly to the mounted result drive. Node rejects
  // mkdir on a Windows drive root even when recursive is set.
  if (results && !existsSync(results)) await mkdir(results, {recursive: true});
  checking('configuration');
  await run();
  finish('passed');
  console.log('PASS desktop preflight');
} catch (err) {
  // Automation diagnostics may include access key input. Only log case IDs
  // when real endpoints are in use.
  finish('failed');
  console.error('FAIL ' + step, live ? '' : err.message);
  process.exitCode = 1;
} finally {
  if (child && child.exitCode === null && !child.signalCode) {
    child.kill('SIGKILL');
    await until(
      () => child.exitCode !== null || child.signalCode !== null,
      5000
    ).catch(() => {});
  }
  await writeReport(
    results,
    checks,
    process.exitCode ? 'failed' : 'passed',
    screenshots
  );
  await rm(profile, {recursive: true, force: true, maxRetries: 5});
}
