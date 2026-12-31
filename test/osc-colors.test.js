import { test } from 'node:test';
import assert from 'node:assert/strict';
import dgram from 'node:dgram';
import osc from 'osc';
import { createBus, EVENTS } from '../src/core/bus.js';
import { createLogger } from '../src/core/logger.js';
import { makeLiveColorsStatus } from '../src/core/live-colors.js';
import { DEFAULTS, validateConfig } from '../src/config/index.js';
import { pickEditableSettings, serializeFileConfig } from '../src/config/runtime.js';
import { createOscOutput } from '../src/outputs/osc.js';
import { colorPacketDiff, createColorRuntime } from '../src/outputs/colors.js';

const silentLog = createLogger();
silentLog.level = 'silent';

const rgb = (r, g, b) => ({ r, g, b });

function status(main, { live = true, look = rgb(0, 0, 255) } = {}) {
  return makeLiveColorsStatus({
    enabled: true,
    live,
    colors: { main },
    staticColors: { main: look },
  });
}

function configWith(oscOut) {
  return {
    ingest: { abletonHost: '10.0.0.5', oscSendPort: 11000 },
    oscOut: {
      enabled: true,
      destinations: [{ host: '127.0.0.1', port: 11010 }],
      colors: { enabled: true, rateHz: 30 },
      ...oscOut,
    },
  };
}

function setup(oscOut) {
  const config = configWith(oscOut);
  const bus = createBus();
  const sent = [];
  const out = createOscOutput({
    getConfig: () => config, bus, log: silentLog, sendPacket: (p) => sent.push(p), now: () => 0,
  });
  return { config, bus, sent, out };
}

function fakeClock() {
  let t = 0;
  let pending = null;
  return {
    now: () => t,
    setTimeoutFn: (fn, ms) => { pending = { fn, at: t + ms }; return 1; },
    clearTimeoutFn: () => { pending = null; },
    advance(ms) {
      t += ms;
      if (pending && t >= pending.at) {
        const { fn } = pending;
        pending = null;
        fn();
      }
    },
  };
}

test('colorPacketDiff sends live flag and 0–1 floats, then changed slots only', () => {
  const first = colorPacketDiff(status(rgb(255, 0, 51)));
  assert.deepEqual(first.packets, [
    { address: '/ableview/color/live', args: [{ type: 'i', value: 1 }] },
    { address: '/ableview/color/look/main', args: [0, 0, 1].map((value) => ({ type: 'f', value })) },
    { address: '/ableview/color/fx/main', args: [1, 0, 0.2].map((value) => ({ type: 'f', value })) },
  ]);
  assert.deepEqual(colorPacketDiff(status(rgb(255, 0, 51)), first.sent).packets, []);
  const next = colorPacketDiff(status(rgb(0, 0, 0)), first.sent);
  assert.deepEqual(next.packets.map((p) => p.address), ['/ableview/color/fx/main']);
});

test('going stale sends live 0 and leaves the colors alone', () => {
  const first = colorPacketDiff(status(rgb(1, 2, 3)));
  const stale = colorPacketDiff(status(rgb(1, 2, 3), { live: false }), first.sent);
  assert.deepEqual(stale.packets, [{ address: '/ableview/color/live', args: [{ type: 'i', value: 0 }] }]);
});

test('fast changes are capped and the final color always goes out', () => {
  const clock = fakeClock();
  const batches = [];
  const runtime = createColorRuntime({
    getSettings: () => ({ enabled: true, rateHz: 20 }),
    dispatch: (packets) => batches.push(packets),
    ...clock,
  });
  runtime.sync(true);
  for (let i = 0; i <= 100; i++) {
    runtime.onLiveColors(status(rgb(i, 0, 0)));
    clock.advance(5);
  }
  clock.advance(50);
  assert.ok(batches.length >= 10 && batches.length <= 12, `sent ${batches.length} batches in 555 ms`);
  assert.equal(batches.at(-1).at(-1).args[0].value, 100 / 255);
});

test('turning off cancels a pending send', () => {
  const clock = fakeClock();
  const batches = [];
  const runtime = createColorRuntime({
    getSettings: () => ({ enabled: true, rateHz: 20 }), dispatch: (p) => batches.push(p), ...clock,
  });
  runtime.sync(true);
  runtime.onLiveColors(status(rgb(1, 0, 0)));
  runtime.onLiveColors(status(rgb(2, 0, 0)));
  runtime.sync(false);
  clock.advance(100);
  assert.equal(batches.length, 1);
});

test('colors are off by default and need oscOut itself enabled', async () => {
  for (const oscOut of [{ colors: undefined }, { enabled: false }]) {
    const { bus, sent, out } = setup(oscOut);
    await out.start();
    bus.emit(EVENTS.LIVE_COLORS, status(rgb(255, 0, 0)));
    assert.deepEqual(sent, []);
    out.stop();
  }
  assert.equal(DEFAULTS.oscOut.colors.enabled, false);
});

test('enabling colors or changing destinations sends the full current state', async () => {
  const { config, bus, sent, out } = setup({ colors: { enabled: false } });
  await out.start();
  bus.emit(EVENTS.LIVE_COLORS, status(rgb(255, 0, 0)));
  assert.equal(sent.length, 0);

  config.oscOut.colors = { enabled: true };
  await out.start();
  assert.equal(sent.length, 3);

  await out.start();
  assert.equal(sent.length, 3, 'an unrelated settings save does not resend');

  config.oscOut.destinations = [{ host: '127.0.0.1', port: 11011 }];
  await out.start();
  assert.deepEqual(sent.slice(3).map((p) => p.port), [11011, 11011, 11011]);
  out.stop();
});

test('colors never go to the Ableton ingest port (NFR-1)', async () => {
  const { bus, sent, out } = setup({
    destinations: [{ host: '10.0.0.5', port: 11000 }, { host: '127.0.0.1', port: 11010 }],
  });
  await out.start();
  bus.emit(EVENTS.LIVE_COLORS, status(rgb(255, 0, 0)));
  assert.equal(sent.length, 3);
  assert.ok(sent.every((p) => p.port === 11010 && p.address.startsWith('/ableview/color/')));
  out.stop();
});

test('colors arrive as decodable OSC over real UDP', async () => {
  const rx = dgram.createSocket('udp4');
  await new Promise((resolve) => { rx.bind(0, '127.0.0.1', resolve); });
  const got = new Promise((resolve) => {
    const messages = [];
    rx.on('message', (buf) => {
      messages.push(osc.readPacket(buf, { metadata: true }));
      if (messages.length === 3) resolve(messages);
    });
  });
  const config = configWith({ destinations: [{ host: '127.0.0.1', port: rx.address().port }] });
  const bus = createBus();
  const out = createOscOutput({ getConfig: () => config, bus, log: silentLog, lockPath: null });
  try {
    await out.start();
    bus.emit(EVENTS.LIVE_COLORS, status(rgb(255, 0, 0)));
    const fx = (await got).find((m) => m.address === '/ableview/color/fx/main');
    assert.deepEqual(fx.args.map((a) => [a.type, a.value]), [['f', 1], ['f', 0], ['f', 0]]);
  } finally {
    out.stop();
    rx.close();
  }
});

test('oscOut.colors is validated and survives a settings save', () => {
  const config = structuredClone(DEFAULTS);
  config.oscOut.colors = { enabled: true, rateHz: 15 };
  validateConfig(config);
  assert.deepEqual(serializeFileConfig(config).oscOut.colors, { enabled: true, rateHz: 15 });
  assert.deepEqual(pickEditableSettings(config).oscOut.colors, { enabled: true, rateHz: 15 });
  config.oscOut.colors.rateHz = 500;
  assert.throws(() => validateConfig(config), /oscOut\.colors\.rateHz/);
});
