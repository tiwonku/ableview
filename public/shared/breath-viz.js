// Shader breath visualizer for OBS browser sources and TouchDesigner Web Render TOP.
// Follows the same Ableton-locked envelope as /views/breath. No operator chrome.

import {
  DEFAULT_BREATH,
  INITIAL_BREATH_TRANSPORT,
  applyBreathTransport,
  breathAt,
  interpolateSongBeat,
  normalizeBreathSettings,
} from './breath-math.js';
import {
  BREATH_VIZ_LOOKS,
  breathVizPath,
  parseBreathVizQuery,
} from './breath-viz-query.js';
import { withKioskQuery } from './kiosk-controls.js';

const SETTINGS_POLL_MS = 2000;
const VERT = `
attribute vec2 a_pos;
void main() {
  gl_Position = vec4(a_pos, 0.0, 1.0);
}
`;

const FRAG = `
precision mediump float;
uniform vec2 u_resolution;
uniform float u_value;
uniform float u_phase;
uniform float u_time;
uniform float u_overlay;
uniform float u_look;
uniform float u_inhale;
uniform float u_exhale;
uniform float u_hold;

void main() {
  vec2 uv = (gl_FragCoord.xy - 0.5 * u_resolution) / max(min(u_resolution.x, u_resolution.y), 1.0);
  float r = length(uv);
  float value = clamp(u_value, 0.0, 1.0);
  vec3 inhaleCol = vec3(0.36, 0.62, 0.98);
  vec3 exhaleCol = vec3(0.96, 0.62, 0.32);
  vec3 holdCol = vec3(0.42, 0.86, 0.68);
  vec3 tint = mix(inhaleCol, exhaleCol, u_exhale);
  tint = mix(tint, holdCol, u_hold);

  vec3 color = vec3(0.04, 0.05, 0.08);
  float alpha = 1.0 - u_overlay;

  if (u_look < 0.5) {
    float radius = mix(0.14, 0.40, value);
    float body = smoothstep(radius + 0.012, radius - 0.018, r);
    float glow = exp(-pow((r - radius) * 9.0, 2.0));
    float core = smoothstep(radius, 0.0, r) * 0.35;
    color = mix(color, tint, body);
    color += tint * glow * 0.85;
    color += vec3(1.0) * core * body;
    alpha = max(alpha, body * 0.96 + glow * 0.55);
    if (u_overlay > 0.5) {
      color = tint * (body + glow);
      alpha = body * 0.72 + glow * 0.40;
    }
  } else if (u_look < 1.5) {
    float wave = 0.5 + 0.5 * sin((r * 22.0 - u_phase * 6.28318 - u_time * 0.15) * 3.0);
    float ring = smoothstep(0.55, 0.95, wave) * smoothstep(0.62, 0.18, r);
    float pulse = mix(0.25, 1.0, value);
    color = mix(color, tint, ring * pulse);
    alpha = max(alpha * 0.0 + (1.0 - u_overlay), ring * pulse * mix(0.95, 0.55, u_overlay));
    if (u_overlay < 0.5) alpha = 1.0;
  } else {
    float veil = smoothstep(0.12, 0.92, r + (1.0 - value) * 0.22);
    float rim = smoothstep(0.38, 0.95, r) * mix(0.28, 0.62, value);
    color = tint * (0.45 + 0.55 * value);
    alpha = veil * mix(0.18, 0.46, value) + rim;
    if (u_overlay < 0.5) {
      vec3 bg = vec3(0.04, 0.05, 0.08);
      color = mix(bg, tint, veil * 0.55 + rim);
      alpha = 1.0;
    }
  }

  gl_FragColor = vec4(color, clamp(alpha, 0.0, 1.0));
}
`;

function compile(gl, type, source) {
  const shader = gl.createShader(type);
  gl.shaderSource(shader, source);
  gl.compileShader(shader);
  if (!gl.getShaderParameter(shader, gl.COMPILE_STATUS)) {
    const info = gl.getShaderInfoLog(shader) || 'shader compile failed';
    gl.deleteShader(shader);
    throw new Error(info);
  }
  return shader;
}

function createGlProgram(gl) {
  const vs = compile(gl, gl.VERTEX_SHADER, VERT);
  const fs = compile(gl, gl.FRAGMENT_SHADER, FRAG);
  const program = gl.createProgram();
  gl.attachShader(program, vs);
  gl.attachShader(program, fs);
  gl.linkProgram(program);
  gl.deleteShader(vs);
  gl.deleteShader(fs);
  if (!gl.getProgramParameter(program, gl.LINK_STATUS)) {
    const info = gl.getProgramInfoLog(program) || 'program link failed';
    gl.deleteProgram(program);
    throw new Error(info);
  }
  const buffer = gl.createBuffer();
  gl.bindBuffer(gl.ARRAY_BUFFER, buffer);
  gl.bufferData(gl.ARRAY_BUFFER, new Float32Array([-1, -1, 1, -1, -1, 1, 1, 1]), gl.STATIC_DRAW);
  return {
    program,
    buffer,
    loc: {
      pos: gl.getAttribLocation(program, 'a_pos'),
      resolution: gl.getUniformLocation(program, 'u_resolution'),
      value: gl.getUniformLocation(program, 'u_value'),
      phase: gl.getUniformLocation(program, 'u_phase'),
      time: gl.getUniformLocation(program, 'u_time'),
      overlay: gl.getUniformLocation(program, 'u_overlay'),
      look: gl.getUniformLocation(program, 'u_look'),
      inhale: gl.getUniformLocation(program, 'u_inhale'),
      exhale: gl.getUniformLocation(program, 'u_exhale'),
      hold: gl.getUniformLocation(program, 'u_hold'),
    },
  };
}

function resizeCanvas(canvas) {
  const cssW = Math.max(1, canvas.clientWidth || window.innerWidth);
  const cssH = Math.max(1, canvas.clientHeight || window.innerHeight);
  const dpr = Math.min(2, window.devicePixelRatio || 1);
  const w = Math.max(1, Math.round(cssW * dpr));
  const h = Math.max(1, Math.round(cssH * dpr));
  if (canvas.width !== w || canvas.height !== h) {
    canvas.width = w;
    canvas.height = h;
  }
  return { w, h };
}

function drawFallback(ctx, canvas, state, query) {
  const { w, h } = resizeCanvas(canvas);
  ctx.setTransform(1, 0, 0, 1, 0, 0);
  if (query.overlay) ctx.clearRect(0, 0, w, h);
  else {
    ctx.fillStyle = '#0b0d13';
    ctx.fillRect(0, 0, w, h);
  }
  const cx = w / 2;
  const cy = h / 2;
  const minSide = Math.min(w, h);
  const value = Math.min(1, Math.max(0, state.value));
  const inhale = state.exhale ? '#f59e42' : state.inhale ? '#5b8def' : '#3ecf8e';
  if (query.look === 'wash') {
    const grd = ctx.createRadialGradient(cx, cy, minSide * 0.08, cx, cy, minSide * 0.55);
    grd.addColorStop(0, 'rgba(0,0,0,0)');
    grd.addColorStop(1, inhale);
    ctx.globalAlpha = query.overlay ? 0.12 + value * 0.28 : 0.35 + value * 0.4;
    ctx.fillStyle = grd;
    ctx.fillRect(0, 0, w, h);
    ctx.globalAlpha = 1;
    return;
  }
  if (query.look === 'rings') {
    ctx.strokeStyle = inhale;
    ctx.lineWidth = Math.max(2, minSide * 0.008);
    for (let i = 1; i <= 5; i++) {
      ctx.globalAlpha = (query.overlay ? 0.25 : 0.55) * value + 0.1;
      ctx.beginPath();
      ctx.arc(cx, cy, minSide * (0.08 * i + value * 0.04), 0, Math.PI * 2);
      ctx.stroke();
    }
    ctx.globalAlpha = 1;
    return;
  }
  const radius = minSide * (0.14 + value * 0.26);
  ctx.beginPath();
  ctx.fillStyle = inhale;
  ctx.globalAlpha = query.overlay ? 0.7 : 1;
  ctx.arc(cx, cy, radius, 0, Math.PI * 2);
  ctx.fill();
  ctx.globalAlpha = 1;
}

async function fetchBreathSettings() {
  const res = await fetch('/api/config/settings');
  if (!res.ok) throw new Error(`settings ${res.status}`);
  const body = await res.json();
  return normalizeBreathSettings(body.settings?.oscOut?.breath ?? DEFAULT_BREATH);
}

function mountPreview(root, query) {
  if (!root) return;
  root.hidden = !query.preview;
  if (!query.preview) {
    root.replaceChildren();
    return;
  }
  root.replaceChildren();
  const back = document.createElement('a');
  back.href = withKioskQuery('/views/breath');
  back.textContent = 'Breath';
  const looks = document.createElement('div');
  looks.className = 'breath-viz-looks';
  for (const look of BREATH_VIZ_LOOKS) {
    const link = document.createElement('a');
    const mode = look.mode;
    link.href = withKioskQuery(breathVizPath({ look: look.id, mode, preview: true }));
    link.textContent = look.title;
    if (look.id === query.look && mode === query.mode) link.className = 'is-active';
    looks.appendChild(link);
    if (look.mode !== 'overlay') {
      const overlay = document.createElement('a');
      overlay.href = withKioskQuery(breathVizPath({ look: look.id, mode: 'overlay', preview: true }));
      overlay.textContent = `${look.title} overlay`;
      if (look.id === query.look && query.mode === 'overlay') overlay.className = 'is-active';
      looks.appendChild(overlay);
    }
  }
  const hint = document.createElement('p');
  hint.className = 'breath-viz-hint';
  hint.dataset.role = 'obs-url';
  const obs = `${location.origin}${breathVizPath({ look: query.look, mode: query.mode })}`;
  hint.textContent = `OBS / TouchDesigner: ${obs}`;
  const live = document.createElement('p');
  live.className = 'breath-viz-hint';
  live.dataset.role = 'live-state';
  live.textContent = 'Waiting for transport…';
  root.append(back, looks, hint, live);
  return live;
}

export function mountBreathViz({ canvas, previewRoot, search = location.search } = {}) {
  if (!canvas) throw new Error('breath viz canvas is required');
  const query = parseBreathVizQuery(search);
  document.body.classList.toggle('layout-breath-viz-overlay', query.overlay);
  document.body.classList.toggle('layout-breath-viz-preview', query.preview);
  document.title = query.overlay ? 'AbleView — Breath overlay' : 'AbleView — Breath viz';
  const liveStateEl = mountPreview(previewRoot, query);

  let settings = { ...DEFAULT_BREATH };
  let transport = { ...INITIAL_BREATH_TRANSPORT };
  let lastEvent = null;
  let fallbackAt = null;
  let raf = 0;
  let pollTimer = 0;
  let ws = null;
  let reconnectTimer = 0;
  let destroyed = false;
  const startedAt = performance.now();

  const gl = canvas.getContext('webgl', {
    alpha: true,
    premultipliedAlpha: false,
    antialias: true,
  });
  let gpu = null;
  if (gl) {
    try {
      gpu = createGlProgram(gl);
      gl.enable(gl.BLEND);
      gl.blendFunc(gl.SRC_ALPHA, gl.ONE_MINUS_SRC_ALPHA);
    } catch {
      gpu = null;
    }
  }
  const ctx2d = gpu ? null : canvas.getContext('2d');

  function applyPayload(payload) {
    if (!payload) return;
    lastEvent = payload;
    transport = applyBreathTransport(transport, {
      tempo: payload.tempo,
      beat: payload.beat,
      songTime: payload.songTime,
      isPlaying: payload.isPlaying,
      signatureNumerator: payload.signatureNumerator,
      signatureDenominator: payload.signatureDenominator,
    }, Date.now());
  }

  function currentSongBeat() {
    const now = Date.now();
    const songBeat = interpolateSongBeat({ ...transport, now });
    if (songBeat != null) {
      fallbackAt = null;
      return { songBeat, fallback: false };
    }
    // Internal sim currently emits tempo without beat. Keep the examples moving.
    if (transport.isPlaying === true && Number(transport.tempo) > 0) {
      if (fallbackAt == null) fallbackAt = now;
      const beats = ((now - fallbackAt) / 1000) * (Number(transport.tempo) / 60);
      return { songBeat: beats, fallback: true };
    }
    return { songBeat: null, fallback: false };
  }

  function currentState() {
    const { songBeat } = currentSongBeat();
    return breathAt(songBeat, settings);
  }

  function paint() {
    if (destroyed) return;
    const clock = currentSongBeat();
    const state = breathAt(clock.songBeat, settings);
    if (liveStateEl) {
      liveStateEl.textContent = clock.songBeat == null
        ? 'Waiting for transport…'
        : `value ${state.value.toFixed(3)} · phase ${state.phase.toFixed(3)}${clock.fallback ? ' · sim tempo fallback (no song beat)' : ''}`;
    }
    const size = resizeCanvas(canvas);
    if (gpu && gl) {
      gl.viewport(0, 0, size.w, size.h);
      gl.clearColor(0, 0, 0, query.overlay ? 0 : 1);
      gl.clear(gl.COLOR_BUFFER_BIT);
      gl.useProgram(gpu.program);
      gl.bindBuffer(gl.ARRAY_BUFFER, gpu.buffer);
      gl.enableVertexAttribArray(gpu.loc.pos);
      gl.vertexAttribPointer(gpu.loc.pos, 2, gl.FLOAT, false, 0, 0);
      gl.uniform2f(gpu.loc.resolution, size.w, size.h);
      gl.uniform1f(gpu.loc.value, state.value);
      gl.uniform1f(gpu.loc.phase, state.phase);
      gl.uniform1f(gpu.loc.time, (performance.now() - startedAt) / 1000);
      gl.uniform1f(gpu.loc.overlay, query.overlay ? 1 : 0);
      gl.uniform1f(gpu.loc.look, query.shader);
      gl.uniform1f(gpu.loc.inhale, state.inhale);
      gl.uniform1f(gpu.loc.exhale, state.exhale);
      gl.uniform1f(gpu.loc.hold, state.hold);
      gl.drawArrays(gl.TRIANGLE_STRIP, 0, 4);
    } else if (ctx2d) {
      drawFallback(ctx2d, canvas, state, query);
    }
    raf = requestAnimationFrame(paint);
  }

  function connect() {
    if (destroyed) return;
    const proto = location.protocol === 'https:' ? 'wss' : 'ws';
    ws = new WebSocket(`${proto}://${location.host}/ws?view=breath-viz`);
    ws.addEventListener('message', (event) => {
      let msg;
      try {
        msg = JSON.parse(event.data);
      } catch {
        return;
      }
      if (msg.type === 'init' && msg.payload) applyPayload(msg.payload);
      if (msg.type === 'cue' && msg.payload) applyPayload(msg.payload);
    });
    ws.addEventListener('close', () => {
      if (destroyed) return;
      reconnectTimer = window.setTimeout(connect, 1000);
    });
  }

  async function refreshSettings() {
    try {
      settings = await fetchBreathSettings();
    } catch {
      // Keep last good envelope if settings are briefly unavailable.
    }
  }

  refreshSettings();
  pollTimer = window.setInterval(refreshSettings, SETTINGS_POLL_MS);
  connect();
  raf = requestAnimationFrame(paint);

  return {
    destroy() {
      destroyed = true;
      if (raf) cancelAnimationFrame(raf);
      if (pollTimer) clearInterval(pollTimer);
      if (reconnectTimer) clearTimeout(reconnectTimer);
      try { ws?.close(); } catch { /* already closed */ }
    },
    getLastEvent() {
      return lastEvent;
    },
  };
}
