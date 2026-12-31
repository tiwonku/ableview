import osc from 'osc';
import { EVENTS } from '../core/bus.js';
import { liveTransportClock } from '../core/clock.js';
import { createBreathRuntime } from './breath.js';
import { createColorRuntime } from './colors.js';
import {
  DEFAULT_OSC_OUT_LOCK,
  acquireOscOutLock,
  readOscOutLock,
  releaseOscOutLock,
} from './osc-lock.js';

export const OSC_OUT_RECLAIM_MS = 2000;

// Clock rebroadcast (spec §11 tap point). A separate UDP port from Ableton
// ingest — never send /live/** and never target ingest.abletonHost:oscSendPort.

export const OSC_OUT_ADDRESSES = Object.freeze({
  TEMPO: '/ableview/clock/tempo',
  BEAT: '/ableview/clock/beat',
  BAR: '/ableview/clock/bar',
  BEAT_PULSE: '/ableview/clock/beat_pulse',
  BAR_PULSE: '/ableview/clock/bar_pulse',
  IS_PLAYING: '/ableview/clock/is_playing',
  SIGNATURE: '/ableview/clock/signature',
});

export const OSC_OUT_PULSE_RESET_MS = 30;

export function toOscBundle(packets) {
  return {
    timeTag: osc.timeTag(0),
    packets: packets.map((p) => ({ address: p.address, args: p.args })),
  };
}

function intArg(value) {
  return [{ type: 'i', value }];
}

function finiteOrNull(value) {
  if (value == null || value === '') return null;
  const n = Number(value);
  return Number.isFinite(n) ? n : null;
}

function intOrNull(value) {
  const n = finiteOrNull(value);
  return n == null ? null : Math.trunc(n);
}

export function isMulticastHost(host) {
  const parts = String(host ?? '').trim().split('.');
  if (parts.length !== 4) return false;
  const octets = parts.map(Number);
  if (octets.some((n) => !Number.isInteger(n) || n < 0 || n > 255)) return false;
  return octets[0] >= 224 && octets[0] <= 239;
}

export function isAbletonDestination(dest, ingest) {
  if (!dest || !ingest) return false;
  return dest.host === ingest.abletonHost && Number(dest.port) === Number(ingest.oscSendPort);
}

export function resolveDestinations(oscOut, ingest) {
  const dests = [];
  const skippedAbleton = [];
  for (const raw of oscOut?.destinations ?? []) {
    const host = String(raw?.host ?? '').trim();
    const port = Number(raw?.port);
    if (!host || !Number.isInteger(port) || port < 1 || port > 65535) continue;
    const dest = { host, port, multicast: isMulticastHost(host) };
    if (isAbletonDestination(dest, ingest)) {
      skippedAbleton.push(`${host}:${port}`);
      continue;
    }
    dests.push(dest);
  }
  return { destinations: dests, skippedAbleton };
}

/**
 * Diff previous clock state vs a NowPlaying event and return OSC packets.
 * On downbeat (beat-in-bar === 1), bar is sent before beat.
 * Pulse addresses (1) fire only on real ticks, never on snapshot.
 */
export function clockPackets(event, prev = null, { snapshot = false } = {}) {
  const prevSent = prev ?? {};
  const next = {
    tempo: finiteOrNull(event?.tempo),
    isPlaying: event?.isPlaying === true ? 1 : event?.isPlaying === false ? 0 : null,
    signatureNumerator: intOrNull(event?.signatureNumerator),
    signatureDenominator: intOrNull(event?.signatureDenominator),
    songBeat: finiteOrNull(event?.beat),
  };
  const live = liveTransportClock(
    next.songBeat,
    next.signatureNumerator ?? 4,
    next.signatureDenominator ?? 4,
  );
  next.bar = live.bar;
  next.beatInBar = live.beat;

  const packets = [];
  const changed = (key) => snapshot || prevSent[key] !== next[key];

  if (next.isPlaying != null && changed('isPlaying')) {
    packets.push({
      address: OSC_OUT_ADDRESSES.IS_PLAYING,
      args: [{ type: 'i', value: next.isPlaying }],
    });
  }
  if (next.tempo != null && changed('tempo')) {
    packets.push({
      address: OSC_OUT_ADDRESSES.TEMPO,
      args: [{ type: 'f', value: next.tempo }],
    });
  }
  if (
    next.signatureNumerator != null
    && next.signatureDenominator != null
    && (snapshot
      || prevSent.signatureNumerator !== next.signatureNumerator
      || prevSent.signatureDenominator !== next.signatureDenominator)
  ) {
    packets.push({
      address: OSC_OUT_ADDRESSES.SIGNATURE,
      args: [
        { type: 'i', value: next.signatureNumerator },
        { type: 'i', value: next.signatureDenominator },
      ],
    });
  }

  const beatTick = next.songBeat != null && (snapshot || prevSent.songBeat !== next.songBeat);
  const realBeatTick = !snapshot && next.songBeat != null && prevSent.songBeat !== next.songBeat;
  const barTick = next.bar != null && changed('bar');
  const beatInBarTick = next.beatInBar != null && (snapshot || prevSent.beatInBar !== next.beatInBar || beatTick);
  const pulses = { beat: false, bar: false };

  function pushBarNumber() {
    packets.push({ address: OSC_OUT_ADDRESSES.BAR, args: intArg(next.bar) });
  }
  function pushBeatNumber() {
    packets.push({ address: OSC_OUT_ADDRESSES.BEAT, args: intArg(next.beatInBar) });
  }
  function pushBarPulse() {
    packets.push({ address: OSC_OUT_ADDRESSES.BAR_PULSE, args: intArg(1) });
    pulses.bar = true;
  }
  function pushBeatPulse() {
    packets.push({ address: OSC_OUT_ADDRESSES.BEAT_PULSE, args: intArg(1) });
    pulses.beat = true;
  }

  if (beatTick && next.beatInBar === 1) {
    if (next.bar != null) {
      pushBarNumber();
      if (realBeatTick) pushBarPulse();
    }
    pushBeatNumber();
    if (realBeatTick) pushBeatPulse();
  } else {
    if (barTick) pushBarNumber();
    if (beatInBarTick) {
      pushBeatNumber();
      if (realBeatTick) pushBeatPulse();
    }
  }

  return { packets, sent: next, pulses };
}

function destFingerprint(oscOut, ingest) {
  const { destinations } = resolveDestinations(oscOut, ingest);
  return JSON.stringify({
    enabled: oscOut?.enabled === true,
    dests: destinations.map((d) => `${d.host}:${d.port}`),
  });
}

export function createOscOutput({
  getConfig,
  bus,
  log,
  sendPacket = null,
  lockPath,
  now = () => (typeof performance !== 'undefined' ? performance.now() : Date.now()),
  wallNow = () => Date.now(),
  setIntervalFn = null,
  clearIntervalFn = clearInterval,
  reclaimMs = OSC_OUT_RECLAIM_MS,
  lockPid = process.pid,
}) {
  let udp = null;
  let lastEvent = null;
  let lastSent = null;
  let lastDestKey = null;
  let lockHeld = false;
  let sendBlocked = false;
  let reclaimTimer = null;
  const pulseTimers = { beat: null, bar: null };

  function resolvedLockPath() {
    if (lockPath === null) return null;
    if (typeof lockPath === 'string') return lockPath;
    if (sendPacket) return null;
    return DEFAULT_OSC_OUT_LOCK;
  }

  function takeLock() {
    const file = resolvedLockPath();
    if (!file) return true;
    const result = acquireOscOutLock(file, {
      pid: lockPid,
      httpPort: getConfig().server?.httpPort ?? null,
    });
    if (!result.ok) {
      log.error(
        { ownerPid: result.existing?.pid, ownerHttpPort: result.existing?.httpPort, lockPath: file },
        'osc output skipped — another AbleView is already sending (npm run stop-extras)',
      );
      return false;
    }
    if (result.stole) {
      log.warn(
        { previousPid: result.replaced?.pid, previousHttpPort: result.replaced?.httpPort },
        'osc output took the lock from a leftover AbleView (prefer :8080)',
      );
    }
    lockHeld = true;
    return true;
  }

  function dropLock() {
    if (!lockHeld) return;
    releaseOscOutLock(resolvedLockPath(), lockPid);
    lockHeld = false;
  }

  function enabled() {
    return getConfig().oscOut?.enabled === true;
  }

  function pulseResetMs() {
    const n = getConfig().oscOut?.pulseResetMs;
    return Number.isFinite(n) && n >= 0 ? n : OSC_OUT_PULSE_RESET_MS;
  }

  function ownsLock() {
    const file = resolvedLockPath();
    if (!file) return true;
    const existing = readOscOutLock(file);
    return existing?.pid === lockPid;
  }

  function loseLock(reason) {
    lockHeld = false;
    sendBlocked = true;
    lastDestKey = null;
    breath.syncTimer(false);
    colors.sync(false);
    log.error({ owner: resolvedLockPath() ? readOscOutLock(resolvedLockPath()) : null }, reason);
    scheduleReclaim();
  }

  function clearReclaimTimer() {
    if (!reclaimTimer) return;
    clearTimeout(reclaimTimer);
    reclaimTimer = null;
  }

  function scheduleReclaim() {
    if (sendPacket || reclaimTimer || !sendBlocked || !enabled()) return;
    reclaimTimer = setTimeout(() => {
      reclaimTimer = null;
      start().catch((err) => {
        log.error({ err: err.message }, 'osc clock output reclaim failed');
      });
    }, reclaimMs);
    reclaimTimer.unref?.();
  }

  function dispatch(packets, { bundle = false } = {}) {
    if (sendBlocked || !packets.length) return;
    if (lockHeld && !ownsLock()) {
      loseLock('osc output released — another AbleView took the lock');
      return;
    }
    const { destinations, skippedAbleton } = resolveDestinations(
      getConfig().oscOut,
      getConfig().ingest,
    );
    if (skippedAbleton.length) {
      log.warn({ skippedAbleton }, 'osc clock output skipped Ableton ingest destination (NFR-1)');
    }
    if (!destinations.length) return;

    for (const dest of destinations) {
      if (bundle && packets.length > 1 && udp && !sendPacket) {
        udp.send(toOscBundle(packets), dest.host, dest.port);
        continue;
      }
      for (const packet of packets) {
        if (sendPacket) {
          sendPacket({ ...packet, host: dest.host, port: dest.port, bundle });
        } else if (udp) {
          udp.send({ address: packet.address, args: packet.args }, dest.host, dest.port);
        }
      }
    }
  }

  function pulseAddress(kind) {
    return kind === 'bar' ? OSC_OUT_ADDRESSES.BAR_PULSE : OSC_OUT_ADDRESSES.BEAT_PULSE;
  }

  function clearPulseTimer(kind, { reset = false } = {}) {
    if (!pulseTimers[kind]) return;
    clearTimeout(pulseTimers[kind]);
    pulseTimers[kind] = null;
    if (reset) dispatch([{ address: pulseAddress(kind), args: intArg(0) }]);
  }

  function clearPulseTimers({ reset = false } = {}) {
    clearPulseTimer('bar', { reset });
    clearPulseTimer('beat', { reset });
  }

  function schedulePulseReset(kind) {
    clearPulseTimer(kind);
    const timer = setTimeout(() => {
      pulseTimers[kind] = null;
      dispatch([{ address: pulseAddress(kind), args: intArg(0) }]);
    }, pulseResetMs());
    timer.unref?.();
    pulseTimers[kind] = timer;
  }

  function emitFromEvent(event, { snapshot = false } = {}) {
    if (!enabled()) return;
    if (!sendPacket && !udp) return;
    const { packets, sent, pulses } = clockPackets(event, snapshot ? null : lastSent, { snapshot });
    lastSent = sent;
    dispatch(packets);
    if (pulses.bar) schedulePulseReset('bar');
    if (pulses.beat) schedulePulseReset('beat');
  }

  const breath = createBreathRuntime({
    getSettings: () => getConfig().oscOut?.breath,
    dispatch,
    now,
    wallNow,
    setIntervalFn,
    clearIntervalFn,
  });

  function breathWanted() {
    return enabled() && getConfig().oscOut?.breath?.enabled === true;
  }

  const colors = createColorRuntime({
    getSettings: () => getConfig().oscOut?.colors,
    dispatch,
    now,
  });

  function colorsWanted() {
    return enabled() && getConfig().oscOut?.colors?.enabled === true;
  }

  function onNowPlaying(event) {
    lastEvent = event;
    breath.onNowPlaying(event);
    emitFromEvent(event);
  }

  bus.on(EVENTS.NOW_PLAYING, onNowPlaying);
  bus.on(EVENTS.LIVE_COLORS, colors.onLiveColors);

  async function openUdp() {
    udp = new osc.UDPPort({
      localAddress: '0.0.0.0',
      localPort: 0,
      metadata: true,
    });
    await new Promise((resolve, reject) => {
      udp.once('ready', resolve);
      udp.once('error', reject);
      udp.open();
    });
    udp.on('error', (err) => {
      log.error({ err: err.message }, 'osc clock output error');
    });
    const { destinations } = resolveDestinations(getConfig().oscOut, getConfig().ingest);
    if (destinations.some((d) => d.multicast) && typeof udp.socket?.setMulticastTTL === 'function') {
      udp.socket.setMulticastTTL(1);
    }
  }

  function closeUdp() {
    if (!udp) return;
    try {
      udp.close();
    } catch { /* already closed */ }
    udp = null;
  }

  async function start() {
    const cfg = getConfig();
    const nextKey = destFingerprint(cfg.oscOut, cfg.ingest);
    const alreadyOpen = Boolean(sendPacket || udp);
    if (alreadyOpen && lastDestKey === nextKey && enabled()) {
      if (lastEvent) breath.onNowPlaying(lastEvent);
      breath.syncTimer(breathWanted());
      colors.sync(colorsWanted());
      return;
    }

    clearPulseTimers({ reset: true });
    colors.sync(false);
    closeUdp();
    lastSent = null;
    lastDestKey = nextKey;
    if (!enabled()) {
      sendBlocked = false;
      dropLock();
      clearReclaimTimer();
      breath.syncTimer(false);
      log.info('osc clock output disabled');
      return;
    }
    if (!takeLock()) {
      sendBlocked = true;
      lastDestKey = null;
      breath.syncTimer(false);
      scheduleReclaim();
      return;
    }
    sendBlocked = false;
    clearReclaimTimer();
    if (!sendPacket) {
      await openUdp();
    }
    const { destinations } = resolveDestinations(cfg.oscOut, cfg.ingest);
    log.info({ destinations: destinations.length, breath: breathWanted(), colors: colorsWanted() }, 'osc clock output ready');
    if (lastEvent) {
      breath.onNowPlaying(lastEvent);
      emitFromEvent(lastEvent, { snapshot: true });
    }
    breath.syncTimer(breathWanted());
    colors.sync(colorsWanted());
  }

  function getStatus() {
    const file = resolvedLockPath();
    return {
      enabled: enabled(),
      sending: enabled() && !sendBlocked && Boolean(sendPacket || udp),
      blocked: sendBlocked,
      pid: lockPid,
      httpPort: getConfig().server?.httpPort ?? null,
      owner: file ? readOscOutLock(file) : null,
    };
  }

  function stop() {
    bus.off(EVENTS.NOW_PLAYING, onNowPlaying);
    bus.off(EVENTS.LIVE_COLORS, colors.onLiveColors);
    clearReclaimTimer();
    breath.stop();
    colors.stop();
    clearPulseTimers({ reset: true });
    closeUdp();
    dropLock();
    lastDestKey = null;
  }

  return { start, stop, getStatus };
}
