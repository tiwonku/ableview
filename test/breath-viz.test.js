import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { test } from 'node:test';
import assert from 'node:assert/strict';
import {
  breathVizPath,
  parseBreathVizQuery,
} from '../public/shared/breath-viz-query.js';
import { createBus } from '../src/core/bus.js';
import { createLogger } from '../src/core/logger.js';
import { DEFAULTS } from '../src/config/index.js';
import { createViewServer } from '../src/server/index.js';
import WebSocket from 'ws';

const silentLog = createLogger();
silentLog.level = 'silent';

function testConfig(overrides = {}) {
  return {
    ...DEFAULTS,
    server: { httpPort: 0, wsHeartbeatSeconds: 30, ...overrides.server },
    views: {
      band: { title: 'Band', fields: [{ column: 'Key' }] },
      breath: { title: 'Breath', system: true },
      'breath-viz': { title: 'Breath viz', system: true, nav: false },
      admin: { title: 'Admin', system: true },
      ...overrides.views,
    },
    ...overrides,
  };
}

function openSocket(url) {
  const ws = new WebSocket(url);
  const messages = [];
  ws.on('message', (data) => messages.push(JSON.parse(data.toString())));
  return new Promise((resolve, reject) => {
    ws.once('open', () => resolve({ ws, messages }));
    ws.once('error', reject);
  });
}

function waitForTypedMessage(messages, ws, type, timeoutMs = 3000) {
  const existing = messages.findIndex((msg) => msg.type === type);
  if (existing >= 0) return Promise.resolve(messages.splice(existing, 1)[0]);
  return new Promise((resolve, reject) => {
    const timer = setTimeout(() => reject(new Error(`timed out waiting for ${type}`)), timeoutMs);
    const onMessage = () => {
      const index = messages.findIndex((msg) => msg.type === type);
      if (index < 0) return;
      clearTimeout(timer);
      ws.off('message', onMessage);
      resolve(messages.splice(index, 1)[0]);
    };
    ws.on('message', onMessage);
  });
}

test('parseBreathVizQuery defaults to full orb and reads overlay preview flags', () => {
  assert.deepEqual(parseBreathVizQuery(''), {
    look: 'orb',
    shader: 0,
    mode: 'full',
    overlay: false,
    preview: false,
  });
  assert.equal(parseBreathVizQuery('look=wash').mode, 'overlay');
  assert.equal(parseBreathVizQuery('look=rings&mode=overlay&preview=1').overlay, true);
  assert.equal(parseBreathVizQuery('look=rings&mode=overlay&preview=1').preview, true);
  assert.equal(parseBreathVizQuery('look=nope').look, 'orb');
  assert.equal(breathVizPath({ look: 'wash', preview: true }), '/views/breath-viz?look=wash&mode=overlay&preview=1');
});

test('breath viz page is a chrome-free shader client', () => {
  const html = readFileSync(fileURLToPath(new URL('../public/views/breath-viz.html', import.meta.url)), 'utf8');
  const src = readFileSync(fileURLToPath(new URL('../public/shared/breath-viz.js', import.meta.url)), 'utf8');
  assert.match(html, /breath-viz-canvas/);
  assert.doesNotMatch(html, /status-bar/);
  assert.doesNotMatch(html, /connectView/);
  assert.match(src, /view=breath-viz/);
  assert.match(src, /getContext\('webgl'/);
  assert.match(src, /u_value/);
  assert.match(src, /resolveBreathBeat/);
  assert.match(src, /White mask looks/);
  assert.match(src, /vec4\(vec3\(1\.0\), mask\)/);
  assert.doesNotMatch(src, /sim tempo fallback/);
  assert.doesNotMatch(src, /u_time/);
  assert.doesNotMatch(src, /inhaleCol/);
  assert.doesNotMatch(src, /#5b8def/);
});

test('serves breath viz HTML and keeps it off the nav payload', async () => {
  const bus = createBus();
  const server = await createViewServer({ config: testConfig(), bus, log: silentLog });

  const res = await fetch(`http://127.0.0.1:${server.port}/views/breath-viz`);
  assert.equal(res.status, 200);
  const html = await res.text();
  assert.match(html, /AbleView — Breath viz/);

  const viz = await openSocket(`ws://127.0.0.1:${server.port}/ws?view=breath-viz`);
  const init = await waitForTypedMessage(viz.messages, viz.ws, 'init');
  assert.equal(init.viewId, 'breath-viz');
  assert.equal(init.system, true);
  assert.deepEqual(init.views.map((v) => v.id), ['band', 'breath', 'admin']);

  viz.ws.close();
  await server.stop();
});

test('breath viz sockets do not count as operator views', async () => {
  const bus = createBus();
  const server = await createViewServer({ config: testConfig(), bus, log: silentLog });

  const admin = await openSocket(`ws://127.0.0.1:${server.port}/ws?view=admin`);
  await waitForTypedMessage(admin.messages, admin.ws, 'init');

  const viz = await openSocket(`ws://127.0.0.1:${server.port}/ws?view=breath-viz`);
  await waitForTypedMessage(viz.messages, viz.ws, 'init');
  const afterViz = await waitForTypedMessage(admin.messages, admin.ws, 'status');
  assert.equal(afterViz.status.connectedViews, 0);

  const band = await openSocket(`ws://127.0.0.1:${server.port}/ws?view=band`);
  await waitForTypedMessage(band.messages, band.ws, 'init');

  const status = await waitForTypedMessage(admin.messages, admin.ws, 'status');
  assert.equal(status.status.connectedViews, 1);

  band.ws.close();
  viz.ws.close();
  admin.ws.close();
  await server.stop();
});
