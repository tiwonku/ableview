// Query contract for /views/breath-viz (OBS browser source + TouchDesigner Web Render TOP).

export const BREATH_VIZ_LOOKS = Object.freeze([
  { id: 'orb', title: 'Orb', mode: 'full', shader: 0 },
  { id: 'rings', title: 'Rings', mode: 'full', shader: 1 },
  { id: 'wash', title: 'Wash', mode: 'overlay', shader: 2 },
]);

const LOOK_IDS = new Set(BREATH_VIZ_LOOKS.map((look) => look.id));

function truthyFlag(value) {
  if (value == null) return false;
  if (value === '') return true;
  const normalized = String(value).trim().toLowerCase();
  return normalized === '1' || normalized === 'true' || normalized === 'yes';
}

export function breathVizLook(id) {
  return BREATH_VIZ_LOOKS.find((look) => look.id === id) ?? BREATH_VIZ_LOOKS[0];
}

export function parseBreathVizQuery(search = '') {
  const params = new URLSearchParams(String(search ?? '').replace(/^\?/, ''));
  const lookId = LOOK_IDS.has(params.get('look')) ? params.get('look') : 'orb';
  const look = breathVizLook(lookId);
  const modeRaw = String(params.get('mode') ?? '').trim().toLowerCase();
  const mode = modeRaw === 'overlay' || modeRaw === 'full' ? modeRaw : look.mode;
  return {
    look: look.id,
    shader: look.shader,
    mode,
    overlay: mode === 'overlay',
    preview: truthyFlag(params.get('preview')),
  };
}

export function breathVizPath({ look = 'orb', mode, preview = false } = {}) {
  const parsed = parseBreathVizQuery(
    `look=${encodeURIComponent(look)}${mode ? `&mode=${encodeURIComponent(mode)}` : ''}${preview ? '&preview=1' : ''}`,
  );
  const params = new URLSearchParams();
  params.set('look', parsed.look);
  params.set('mode', parsed.mode);
  if (parsed.preview) params.set('preview', '1');
  return `/views/breath-viz?${params.toString()}`;
}
