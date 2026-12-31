import { LIVE_COLOR_SLOTS, cloneSlotColors } from '../core/live-colors.js';

// GrandMA colors (sACN) → OSC. Shares the clock's socket, destinations, and lock.

export const DEFAULT_OSC_COLORS = Object.freeze({ enabled: false, rateHz: 30 });

// No packets are sent to the parents of these paths (OscIn prefix collision).
export const COLOR_OSC_ADDRESSES = Object.freeze({
  LIVE: '/ableview/color/live',
  FX: '/ableview/color/fx',
  LOOK: '/ableview/color/look',
});

export function normalizeOscColors(raw) {
  const hz = raw?.rateHz;
  return {
    enabled: raw?.enabled === true,
    rateHz: Number.isInteger(hz) && hz >= 1 && hz <= 60 ? hz : DEFAULT_OSC_COLORS.rateHz,
  };
}

function sameRgb(a, b) {
  return a?.r === b?.r && a?.g === b?.g && a?.b === b?.b;
}

/** Changed slots only. A slot with no color yet is skipped and keeps its last sent value. */
export function colorPacketDiff(status, prev = null) {
  const sent = {
    live: status?.live === true ? 1 : 0,
    fx: cloneSlotColors(prev?.fx),
    look: cloneSlotColors(prev?.look),
  };
  const packets = [];
  if (prev?.live !== sent.live) {
    packets.push({ address: COLOR_OSC_ADDRESSES.LIVE, args: [{ type: 'i', value: sent.live }] });
  }
  const buses = [
    ['look', COLOR_OSC_ADDRESSES.LOOK, cloneSlotColors(status?.staticColors)],
    ['fx', COLOR_OSC_ADDRESSES.FX, cloneSlotColors(status?.colors)],
  ];
  for (const [key, base, colors] of buses) {
    for (const id of LIVE_COLOR_SLOTS) {
      const c = colors[id];
      if (!c || sameRgb(c, sent[key][id])) continue;
      sent[key][id] = c;
      packets.push({
        address: `${base}/${id}`,
        args: [c.r, c.g, c.b].map((n) => ({ type: 'f', value: n / 255 })),
      });
    }
  }
  return { packets, sent };
}

/** Sends on change, at most rateHz. The newest state always goes out when the window ends. */
export function createColorRuntime({
  getSettings,
  dispatch,
  now = () => performance.now(),
  setTimeoutFn = setTimeout,
  clearTimeoutFn = clearTimeout,
}) {
  let latest = null;
  let lastSent = null;
  let lastSentAt = null;
  let timer = null;
  let active = false;

  function clearTimer() {
    if (timer == null) return;
    clearTimeoutFn(timer);
    timer = null;
  }

  function flush() {
    if (!active || !latest) return;
    const { packets, sent } = colorPacketDiff(latest, lastSent);
    if (!packets.length) return;
    lastSent = sent;
    lastSentAt = now();
    dispatch(packets);
  }

  function onLiveColors(status) {
    latest = status;
    if (!active || timer != null) return;
    const period = 1000 / normalizeOscColors(getSettings()).rateHz;
    const wait = lastSentAt == null ? 0 : lastSentAt + period - now();
    if (wait <= 0) {
      flush();
      return;
    }
    timer = setTimeoutFn(() => {
      timer = null;
      flush();
    }, wait);
    timer?.unref?.();
  }

  /** Turning on sends the full current state; turning off forgets what was sent. */
  function sync(want) {
    if (want === active) return;
    active = want;
    clearTimer();
    lastSent = null;
    lastSentAt = null;
    flush();
  }

  return { onLiveColors, sync, stop: () => sync(false) };
}
