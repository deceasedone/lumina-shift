import { T, TILE, LAMBDA, GRATING_D } from './lightEngine.js';

const c = t => (t + 0.5) * T;
const at = (id, tx, ty, extra) => ({ id, x: c(tx), y: c(ty), ...extra });
const deg = d => d * Math.PI / 180;
const sp = (tx, ty) => [tx * T, ty * T];   // tile units → px

// The spire's receivers sit where each diffraction order lands at the solved angle.
export const GRATING_AT = { x: c(37), y: c(65) };
export const GRATING_SOLUTION = deg(65);
export const GRATING_START = deg(118);
function onOrder(a, m, bit, dist) {           // incoming light travels +x
  const tx = Math.cos(a), ty = Math.sin(a);
  let nx = -ty, ny = tx;
  if (nx < 0) { nx = -nx; ny = -ny; }
  const sm = tx + m * LAMBDA[bit] / GRATING_D, cm = Math.sqrt(1 - sm * sm);
  return { x: GRATING_AT.x + (cm * nx + sm * tx) * dist, y: GRATING_AT.y + (cm * ny + sm * ty) * dist };
}

export function buildWorld() {
  const W = 70, H = 74;
  const grid = new Uint8Array(W * H).fill(TILE.WALL);
  const set = (x, y, v) => { grid[y * W + x] = v; };
  const fill = (x, y, w, h, v) => { for (let j = y; j < y + h; j++) for (let i = x; i < x + w; i++) set(i, j, v); };
  const carve = (x, y, w, h) => fill(x, y, w, h, TILE.EMPTY);
  const pillars = list => list.forEach(([x, y]) => set(x, y, TILE.WALL));
  const { LATTICE, FR, FG, FB, FOG, SMOKE, CLEAR, WALL } = TILE;

  // I — Dormant Antechamber
  carve(2, 16, 12, 8);
  carve(8, 13, 1, 3); set(8, 15, LATTICE);
  carve(14, 19, 4, 2);
  carve(5, 24, 1, 3);
  pillars([[5, 18], [11, 18], [5, 21], [11, 21]]);

  // II — Hall of Mirrors
  carve(18, 14, 12, 10);
  carve(24, 11, 1, 3); carve(24, 11, 5, 1); set(24, 13, LATTICE);
  carve(30, 18, 4, 2);
  carve(27, 24, 1, 2); carve(27, 25, 4, 1);
  pillars([[20, 16], [21, 21], [27, 17], [27, 21]]);

  // III — Chroma Gallery
  carve(34, 12, 14, 14);
  carve(37, 9, 1, 3); set(37, 11, LATTICE); set(37, 15, FR);
  carve(48, 14, 3, 1); set(48, 14, LATTICE); set(46, 17, FB);
  carve(48, 22, 4, 2);
  carve(34, 26, 1, 3);
  pillars([[40, 15], [41, 15], [40, 20], [43, 22], [36, 21]]);

  // IV — Prism Vault
  carve(52, 10, 16, 18);
  carve(60, 28, 2, 4);
  carve(66, 28, 1, 3);
  pillars([[55, 20], [56, 20], [64, 24], [58, 25]]);

  // V — Heart of the Core
  carve(36, 32, 32, 10);
  for (let y = 32; y <= 41; y++) set(41, y, WALL);
  carve(44, 42, 1, 2); carve(41, 43, 4, 1); set(44, 42, LATTICE); set(44, 40, FG);
  carve(64, 42, 1, 2);
  carve(37, 42, 2, 4);
  pillars([[62, 40], [63, 40], [59, 34], [45, 34], [45, 35]]);

  // VI — Refractory
  carve(28, 46, 22, 11);
  fill(43, 49, 7, 4, WALL);
  fill(46, 53, 4, 4, WALL);
  fill(42, 53, 4, 4, CLEAR);
  carve(44, 57, 2, 1);
  carve(21, 51, 3, 2);
  carve(20, 55, 8, 2);
  pillars([[32, 50], [33, 54], [38, 52]]);

  // VII — Scattering Fields
  carve(3, 46, 17, 12);
  fill(7, 46, 5, 12, FOG);
  carve(15, 58, 2, 2);
  pillars([[16, 51], [17, 51]]);

  // VIII — Polarization Hall
  carve(6, 60, 20, 11);
  set(5, 64, LATTICE); set(4, 64, LATTICE); set(3, 64, LATTICE); set(2, 64, TILE.EMPTY);
  fill(19, 65, 6, 1, SMOKE);
  fill(18, 66, 7, 5, LATTICE);
  fill(25, 65, 1, 6, WALL); set(18, 65, WALL);
  carve(26, 61, 2, 2);
  pillars([[11, 63], [11, 64], [14, 68]]);

  // IX — Diffraction Spire
  carve(28, 60, 28, 11);
  carve(56, 64, 1, 2);
  carve(57, 61, 10, 9);
  pillars([[47, 61], [51, 69], [30, 61]]);

  const ga = GRATING_SOLUTION;
  const xr = onOrder(ga, -1, 1, 220), xg = onOrder(ga, 1, 2, 180), xb = onOrder(ga, 1, 4, 240);

  return {
    W, H, grid,
    start: { x: c(4), y: c(20) },
    receivers: [
      at('r1', 8, 13, { need: 7 }),
      at('r2', 28, 11, { need: 7 }),
      at('r3', 37, 9, { need: 1 }),
      at('r4', 50, 14, { need: 4 }),
      at('ign', 53, 17, { need: 7 }),
      at('rc', 66, 19, { need: 6 }),
      at('rr', 54, 11, { need: 1 }),
      at('ry', 48, 40, { need: 3 }),
      at('rm', 48, 34, { need: 5 }),
      at('rg', 41, 43, { need: 2 }),
      at('vs', 45, 57, { need: 7 }),
      { id: 'vf', x: c(22), y: 2066, need: 7 },
      at('vy', 5, 48, { need: 3 }),
      at('vr', 5, 55, { need: 1 }),
      at('vp', 2, 64, { need: 7, min: 0.1 }),
      at('vt1', 21, 70, { need: 7, min: 0.35, hold: true }),
      at('vt2', 24, 67, { need: 7, min: 0.35, hold: true }),
      { id: 'xr', ...xr, need: 1, min: 0.15, hold: true },
      { id: 'xg', ...xg, need: 2, min: 0.15, hold: true },
      { id: 'xb', ...xb, need: 4, min: 0.15, hold: true },
    ],
    mirrors: [
      at('m1', 24, 11, { a: 0.5 }),
      at('m2', 46, 14, { a: 1.2 }),
      at('d_r', 61, 11, { a: 0.2 }),
      at('d_g', 66, 14, { a: -0.6 }),
      at('d_b', 63, 19, { a: 1.0 }),
      at('e_r', 53, 40, { a: 0.4 }),
      at('e_g', 48, 37, { a: 0.8 }),
      at('e_b', 53, 34, { a: -0.9 }),
      at('e_k', 44, 43, { a: 0.3 }),
    ],
    splitters: [at('bs', 21, 67, { a: 0.3 })],
    gratings: [{ id: 'gr', ...GRATING_AT, a: GRATING_START }],
    polarizers: [
      at('pa', 5, 64, { a: 0, fixed: true }),
      at('pb', 4, 64, { a: 0 }),
      at('pc', 3, 64, { a: Math.PI / 2, fixed: true }),
    ],
    glass: [
      { id: 'slab', n: 1.5, fixed: true, codex: 'refraction', pts: [[1680, 2120], [1840, 2120], [1840, 2280], [1680, 2280]] },
      { id: 'fib1', n: 1.65, fixed: true, codex: 'tir', pts: [[912, 1928], [1124, 1928], [1124, 1952], [912, 1952]] },
      { id: 'fib2', n: 1.65, fixed: true, codex: 'tir', pts: [[912, 1928], [912, 1952], [888, 1952]] },
      { id: 'fib3', n: 1.65, fixed: true, codex: 'tir', pts: [[888, 1952], [912, 1952], [912, 2042], [888, 2042]] },
    ],
    prisms: [at('p1', 58, 14), at('p2', 56, 37)],
    emitters: [
      at('e1', 53, 14, { a: 0, mask: 7, needs: 'ign' }),
      at('e2', 66, 37, { a: Math.PI, mask: 7 }),
      at('e3', 31, 65, { a: 0, mask: 7 }),
    ],
    gates: [
      { tiles: [[14, 19], [14, 20]], needs: ['r1'], spawn: sp(18.5, 20) },
      { tiles: [[30, 18], [30, 19]], needs: ['r2'], spawn: sp(34.5, 19) },
      { tiles: [[48, 22], [48, 23]], needs: ['r3', 'r4'], spawn: sp(52.5, 23) },
      { tiles: [[60, 28], [61, 28]], needs: ['rc', 'rr'], spawn: sp(61, 30.5) },
      { tiles: [[41, 36], [41, 37]], needs: ['ry', 'rm', 'rg'], spawn: sp(38, 47.5) },
      { tiles: [[27, 55], [27, 56]], needs: ['vs', 'vf'], spawn: sp(24.5, 56) },
      { tiles: [[15, 58], [16, 58]], needs: ['vy', 'vr'], spawn: sp(16, 61) },
      { tiles: [[27, 61], [27, 62]], needs: ['vp', 'vt1', 'vt2'], spawn: sp(29.5, 62.5) },
      { tiles: [[56, 64], [56, 65]], needs: ['xr', 'xg', 'xb'], spawn: sp(61.5, 63) },
    ],
    shards: [
      at('s1', 5, 26), at('s2', 30, 25), at('s3', 34, 28), at('s4', 66, 30), at('s5', 64, 43),
      at('s6', 49, 46), at('s7', 19, 46), at('s8', 6, 70), at('s9', 55, 70),
    ],
    portal: { x: 62 * T, y: 65 * T, gate: 8 },
  };
}

// Tested in order against the player's tile position. A hint shows until its
// receiver id (or 'gate:N') is done; `null` is the fallback.
export const ZONES = [
  {
    name: 'Dormant Antechamber', sub: 'Sector I', test: (x, y) => y < 30 && x < 18,
    hints: [
      ['r1', 'Drift with WASD — hold Shift for gentle thrust, Space to anchor in place. Hold LEFT MOUSE to weave a beam. Light slips through lattice — you cannot. Wake the receiver up the ceiling shaft.'],
      [null, 'The barrier has dissolved. Drift east.'],
    ],
  },
  {
    name: 'Hall of Mirrors', sub: 'Sector II', test: (x, y) => y < 30 && x < 34,
    hints: [
      ['r2', 'Angle in equals angle out. Drift close to a mirror and turn it with Q / E or the mouse wheel — tap for fine steps. Bend your beam around the corner.'],
      [null, 'Onward. The dark ahead has colour in it.'],
    ],
  },
  {
    name: 'Chroma Gallery', sub: 'Sector III', test: (x, y) => y < 30 && x < 52,
    hints: [
      ['r3', 'A receiver wakes only to exactly its own colour. Your light is white — pass it through tinted glass to stain it.'],
      ['r4', 'The blue receiver hides down a side shaft. Stain the beam first, then bend it.'],
      [null, 'Both tones are singing. The gate to the vault is open.'],
    ],
  },
  {
    name: 'Prism Vault', sub: 'Sector IV', test: (x, y) => y < 30,
    hints: [
      ['ign', 'A dormant emitter. Strike its ignition node to wake it.'],
      ['rr', 'A prism tears white light into red, green and blue. Send the red arm home.'],
      ['rc', 'Light adds. Green + blue = cyan — two beams must meet on the same receiver.'],
      [null, 'The vault floor has opened. Descend.'],
    ],
  },
  {
    name: 'Heart of the Core', sub: 'Sector V', test: (x, y) => y < 46,
    hints: [
      ['ry', 'Yellow is red + green. Receivers stay awake once lit, so beams can be re-used.'],
      ['rm', 'Magenta is red + blue. There is only one red arm — send it somewhere new.'],
      ['rg', 'One lock still wants your own light: green, down a shaft in the floor.'],
      [null, 'The sanctum floor has opened. The lower core is waiting.'],
    ],
  },
  {
    name: 'Refractory', sub: 'Sector VI', test: (x, y) => y < 58 && x >= 27,
    hints: [
      ['vs', 'Glass bends light toward the normal (Snell\'s law). The eye beneath the slab is not where it looks — aim past it and let the glass bend you in.'],
      ['vf', 'A glass fibre in the west wall traps light by total internal reflection. Feed it head-on: steep beams leak out at the bend.'],
      [null, 'The refractory gate is open. West, into the haze.'],
    ],
  },
  {
    name: 'Scattering Fields', sub: 'Sector VII', test: (x, y) => y < 59.5 && x < 27,
    hints: [
      ['vy', 'Haze scatters blue light first — that is why the sky is blue. Send white light straight across and wake the yellow eye.'],
      ['vr', 'A longer road through the haze strips green too, like a sunset. Cross it on a steep slant to wake the red eye.'],
      [null, 'The floor gate has opened. Descend.'],
    ],
  },
  {
    name: 'Polarization Hall', sub: 'Sector VIII', test: (x, y) => x < 27,
    hints: [
      ['vp', 'Two crossed polarizers block everything. Turn the filter caught between them and watch light return — brightest at 45°.'],
      ['gate:7', 'The twin eyes must burn at the same moment. A half-silvered mirror splits one beam in two — but smoked glass drinks half your light.'],
      [null, 'The diffraction spire lies east.'],
    ],
  },
  {
    name: 'Diffraction Spire', sub: 'Sector IX', test: () => true,
    hints: [
      ['gate:8', 'A grating fans light by wavelength: d·sin θ = mλ, and red bends the most. Turn it until the red, green and blue eyes burn together.'],
      [null, 'The portal is awake. Go home, weaver.'],
    ],
  },
];

export const CODEX = {
  reflection: { title: 'Reflection', law: 'θᵢ = θᵣ', text: 'A mirror returns light at the angle it arrived. Turn a mirror and its beam swings twice as far.' },
  absorption: { title: 'Selective absorption', law: 'white − (absorbed) = colour', text: 'Tinted glass absorbs every wavelength except its own. White goes in, one colour comes out.' },
  dispersion: { title: 'Dispersion', law: 'n = n(λ)', text: 'Glass bends each wavelength by a different amount, so a prism fans white light into its colours. Blue bends most.' },
  additive: { title: 'Additive colour', law: 'R + G + B = white', text: 'Light adds. Red + green = yellow, green + blue = cyan, red + blue = magenta.' },
  refraction: { title: 'Refraction', law: 'n₁ sin θ₁ = n₂ sin θ₂', text: 'Light slows in glass (n ≈ 1.5) and bends toward the normal. Anything under glass is never quite where it looks.' },
  tir: { title: 'Total internal reflection', law: 'θc = sin⁻¹(1 / n)', text: 'Light inside glass that meets the wall beyond the critical angle cannot leave. Optical fibres carry light this way.' },
  scattering: { title: 'Rayleigh scattering', law: 'I ∝ 1 / λ⁴', text: 'Small particles scatter blue far more than red. That is why the sky is blue, and why long paths through air turn sunsets red.' },
  beer: { title: 'Absorption', law: 'I = I₀ · e^(−αx)', text: 'Smoked glass and haze swallow part of the light. A dim beam cannot wake a hungry receiver.' },
  polarization: { title: 'Polarization', law: 'I = I₀ cos²θ  (Malus)', text: 'A polarizer passes only light vibrating along its axis. Two crossed filters block everything — a third between them lets light through.' },
  splitter: { title: 'Partial reflection', law: 'R + T = 1', text: 'A half-silvered mirror reflects half the light and transmits the rest. One beam becomes two.' },
  diffraction: { title: 'Diffraction', law: 'd sin θ = mλ', text: 'A grating\'s fine lines spread light by wavelength into orders. Unlike a prism, red bends the most.' },
};
