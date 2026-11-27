import { T, TILE, createState, step, visibility, snapshot, restore } from './lightEngine.js';
import { buildWorld, ZONES, CODEX } from './world.js';

const TAU = Math.PI * 2;
const RGBS = ['68,74,102', '255,61,94', '61,255,142', '255,226,74', '77,132,255', '255,77,252', '69,247,255', '242,245,255'];
const col = (mask, a = 1) => `rgba(${RGBS[mask]},${a})`;
const clamp = (v, a, b) => Math.max(a, Math.min(b, v));
const $ = id => document.getElementById(id);

const canvas = $('game'), ctx = canvas.getContext('2d');
const light = document.createElement('canvas'), lctx = light.getContext('2d');
const mini = $('minimap'), mctx = mini.getContext('2d');

const world = buildWorld();
let state = createState(world);
let running = false, vw = 0, vh = 0, dpr = 1, zoom = 1, shake = 0, frameNo = 0, zoneIdx = -1, hudKey = '';
const cam = { x: state.player.x, y: state.player.y };
const keys = new Set();
const mouse = { x: innerWidth / 2, y: innerHeight / 2 - 120, down: false, wheel: 0 };
const particles = [];
const VIS_N = 360, AURA = 270;
const vis = new Float32Array(VIS_N * 2);
const MK = 3; // minimap px per tile
mini.width = world.W * MK; mini.height = world.H * MK;

const CODEX_KEYS = Object.keys(CODEX);
const codexSeen = new Set();
try { JSON.parse(localStorage.getItem('lumina-codex') || '[]').forEach(k => CODEX[k] && codexSeen.add(k)); } catch { /* storage unavailable */ }
const toastQ = [];
let toastT = 0;

const SAVE_KEY = 'lumina-save', RESTART_HOLD = 0.9;
let checkpoint = null;
try { checkpoint = JSON.parse(localStorage.getItem(SAVE_KEY) || 'null'); } catch { checkpoint = null; }
if (!checkpoint || checkpoint.v !== 1) checkpoint = null;
function writeSave() {
  try { if (checkpoint) localStorage.setItem(SAVE_KEY, JSON.stringify(checkpoint)); else localStorage.removeItem(SAVE_KEY); } catch { /* storage unavailable */ }
}
const zoneAt = (x, y) => ZONES.find(z => z.test(x / T, y / T));
let rHold = 0, rLatch = false, noticeT = 0;

const audio = {
  ctx: null, muted: false,
  init() {
    if (this.ctx) return;
    const AC = window.AudioContext || window.webkitAudioContext;
    if (!AC) return;
    const c = this.ctx = new AC();
    this.master = c.createGain(); this.master.gain.value = 0.6; this.master.connect(c.destination);
    // ambient drone: detuned saws under a slowly breathing low-pass
    const lp = c.createBiquadFilter(); lp.type = 'lowpass'; lp.frequency.value = 190; lp.Q.value = 5;
    const dg = c.createGain(); dg.gain.value = 0.085; lp.connect(dg).connect(this.master);
    [55, 55.4, 82.6, 110.3].forEach((f, i) => { const o = c.createOscillator(); o.type = i < 2 ? 'sawtooth' : 'sine'; o.frequency.value = f; o.connect(lp); o.start(); });
    const lfo = c.createOscillator(), lg = c.createGain(); lfo.frequency.value = 0.06; lg.gain.value = 90; lfo.connect(lg).connect(lp.frequency); lfo.start();
    // beam hum, gated by firing
    this.beamG = c.createGain(); this.beamG.gain.value = 0;
    const bp = c.createBiquadFilter(); bp.type = 'bandpass'; bp.frequency.value = 880; bp.Q.value = 3; bp.connect(this.beamG).connect(this.master);
    [220, 330.6, 441].forEach(f => { const o = c.createOscillator(); o.type = 'sawtooth'; o.frequency.value = f; o.connect(bp); o.start(); });
  },
  toggle() { this.muted = !this.muted; if (this.ctx) this.master.gain.setTargetAtTime(this.muted ? 0 : 0.6, this.ctx.currentTime, 0.05); },
  beam(on) { if (this.ctx) this.beamG.gain.setTargetAtTime(on ? 0.045 : 0, this.ctx.currentTime, 0.04); },
  tone(f, delay, dur, type = 'sine', vol = 0.14, slideTo = 0) {
    if (!this.ctx) return;
    const c = this.ctx, t0 = c.currentTime + delay, o = c.createOscillator(), g = c.createGain();
    o.type = type; o.frequency.setValueAtTime(f, t0);
    if (slideTo) o.frequency.exponentialRampToValueAtTime(slideTo, t0 + dur);
    g.gain.setValueAtTime(0.0001, t0); g.gain.linearRampToValueAtTime(vol, t0 + 0.012); g.gain.exponentialRampToValueAtTime(0.0001, t0 + dur);
    o.connect(g).connect(this.master); o.start(t0); o.stop(t0 + dur + 0.05);
  },
  chime(mask) { // each colour has its own root, so mixes sound like chords
    const root = [0, 392, 494, 440, 587, 523, 659, 784][mask];
    [1, 1.25, 1.5, 2].forEach((m, i) => { this.tone(root * m, i * 0.09, 1.4, 'sine', 0.13); this.tone(root * m * 2.01, i * 0.09, 0.7, 'triangle', 0.04); });
  },
  gate() { this.tone(130, 0, 1.3, 'sawtooth', 0.12, 38); this.tone(65, 0, 1.6, 'sine', 0.25, 30); [523, 659, 784].forEach((f, i) => this.tone(f, 0.25 + i * 0.12, 1.2, 'sine', 0.07)); },
  shard() { [1319, 1568, 2093, 2637].forEach((f, i) => this.tone(f, i * 0.06, 0.5, 'sine', 0.08)); },
  codex() { [659, 988, 1319].forEach((f, i) => this.tone(f, i * 0.11, 1.6, 'sine', 0.07)); },
  tick() { this.tone(1900, 0, 0.03, 'square', 0.015); },
  rewind() { this.tone(1200, 0, 0.5, 'sine', 0.08, 300); this.tone(300, 0.35, 0.7, 'triangle', 0.07, 600); },
  anchor() { this.tone(180, 0, 0.25, 'triangle', 0.09, 90); this.tone(1400, 0.04, 0.12, 'sine', 0.03); },
  save() { [784, 1047].forEach((f, i) => this.tone(f, 0.6 + i * 0.12, 0.8, 'triangle', 0.05)); },
  bump(v) { this.tone(70, 0, 0.18, 'sine', clamp(v / 900, 0.02, 0.2), 40); },
  win() { [262, 330, 392, 523, 659, 784, 1047].forEach((f, i) => this.tone(f, i * 0.14, 3.5, 'sine', 0.11)); },
};

function mulberry(a) { return () => { a |= 0; a = a + 0x6D2B79F5 | 0; let t = Math.imul(a ^ a >>> 15, 1 | a); t = t + Math.imul(t ^ t >>> 7, 61 | t) ^ t; return ((t ^ t >>> 14) >>> 0) / 4294967296; }; }

function buildStatic() {
  const { W, H, grid } = world;
  const cv = document.createElement('canvas'); cv.width = W * T; cv.height = H * T;
  const g = cv.getContext('2d'), rnd = mulberry(11);
  const at = (x, y) => (x < 0 || y < 0 || x >= W || y >= H) ? 1 : grid[y * W + x];
  for (let y = 0; y < H; y++) for (let x = 0; x < W; x++) {
    const c = at(x, y), px = x * T, py = y * T;
    if (c === TILE.WALL) {
      let edge = false;
      for (let j = -1; j <= 1; j++) for (let i = -1; i <= 1; i++) if (at(x + i, y + j) !== 1) edge = true;
      if (!edge) { g.fillStyle = '#04040a'; g.fillRect(px, py, T, T); continue; }
      const gr = g.createLinearGradient(px, py, px + T, py + T);
      gr.addColorStop(0, '#1d2347'); gr.addColorStop(1, '#0d1026');
      g.fillStyle = gr; g.fillRect(px, py, T, T);
      g.strokeStyle = 'rgba(150,170,255,.17)'; g.lineWidth = 1; g.strokeRect(px + 4.5, py + 4.5, T - 9, T - 9);
      g.fillStyle = 'rgba(170,190,255,.4)';
      for (const [i, j] of [[7, 7], [T - 9, 7], [7, T - 9], [T - 9, T - 9]]) g.fillRect(px + i, py + j, 2, 2);
      if (rnd() < 0.3) {            // etched circuit glyph
        g.strokeStyle = `rgba(${rnd() < 0.5 ? '110,230,255' : '190,130,255'},.3)`;
        g.beginPath(); const k = 10 + Math.floor(rnd() * 3) * 5;
        g.moveTo(px + 10, py + k); g.lineTo(px + 20, py + k); g.lineTo(px + 20, py + T - k); g.lineTo(px + 30, py + T - k); g.stroke();
        g.fillStyle = g.strokeStyle; g.fillRect(px + 29, py + T - k - 1.5, 3, 3);
      }
      g.fillStyle = 'rgba(125,145,255,.6)'; // rim light on faces that touch open space
      if (at(x, y - 1) !== 1) g.fillRect(px, py, T, 2);
      if (at(x, y + 1) !== 1) g.fillRect(px, py + T - 2, T, 2);
      if (at(x - 1, y) !== 1) g.fillRect(px, py, 2, T);
      if (at(x + 1, y) !== 1) g.fillRect(px + T - 2, py, 2, T);
      continue;
    }
    // open floor: transparent so the deep void shows through, only a structural grid
    g.strokeStyle = 'rgba(95,110,235,.10)'; g.lineWidth = 1; g.strokeRect(px + 0.5, py + 0.5, T, T);
    const r = rnd();
    if (r < 0.07) { g.strokeStyle = 'rgba(150,115,255,.17)'; g.beginPath(); g.arc(px + 20, py + 20, 5 + rnd() * 9, 0, TAU); g.stroke(); }
    else if (r < 0.14) { g.fillStyle = 'rgba(120,150,255,.16)'; g.fillRect(px + 19, py + 14, 2, 12); g.fillRect(px + 14, py + 19, 12, 2); }
    if (c === TILE.LATTICE) {
      g.save(); g.beginPath(); g.rect(px, py, T, T); g.clip();
      g.fillStyle = 'rgba(16,19,44,.7)'; g.fillRect(px, py, T, T);
      g.strokeStyle = 'rgba(160,175,245,.8)'; g.lineWidth = 1.5; g.beginPath();
      for (let k = -T; k <= T; k += 10) { g.moveTo(px + k, py); g.lineTo(px + k + T, py + T); g.moveTo(px + k + T, py); g.lineTo(px + k, py + T); }
      g.stroke(); g.restore();
      g.strokeStyle = 'rgba(190,205,255,.9)'; g.lineWidth = 2; g.strokeRect(px + 1, py + 1, T - 2, T - 2);
    } else if (c >= TILE.FR && c <= TILE.FB) {
      const m = c === TILE.FR ? 1 : c === TILE.FG ? 2 : 4;
      g.fillStyle = col(m, 0.24); g.fillRect(px, py, T, T);
      g.strokeStyle = col(m, 0.95); g.lineWidth = 2; g.strokeRect(px + 2, py + 2, T - 4, T - 4);
      g.strokeStyle = 'rgba(255,255,255,.3)'; g.lineWidth = 3; g.beginPath(); g.moveTo(px + 8, py + 24); g.lineTo(px + 24, py + 8); g.stroke();
    } else if (c === TILE.FOG) {      // tank wall where the haze meets open floor
      g.fillStyle = 'rgba(60,40,130,.2)'; g.fillRect(px, py, T, T);
      for (let k = 0; k < 3; k++) {
        const bx = px + rnd() * T, by = py + rnd() * T, br = 14 + rnd() * 20;
        const rg = g.createRadialGradient(bx, by, 0, bx, by, br);
        rg.addColorStop(0, 'rgba(150,120,255,.13)'); rg.addColorStop(1, 'rgba(150,120,255,0)');
        g.fillStyle = rg; g.fillRect(px - 20, py - 20, T + 40, T + 40);
      }
      g.fillStyle = 'rgba(170,190,255,.5)';
      const open = k => k !== TILE.FOG && k !== TILE.WALL;
      if (open(at(x - 1, y))) g.fillRect(px, py, 2, T);
      if (open(at(x + 1, y))) g.fillRect(px + T - 2, py, 2, T);
    } else if (c === TILE.SMOKE) {
      g.fillStyle = 'rgba(22,20,30,.88)'; g.fillRect(px, py, T, T);
      g.strokeStyle = 'rgba(150,145,175,.6)'; g.lineWidth = 2; g.strokeRect(px + 1, py + 1, T - 2, T - 2);
      g.strokeStyle = 'rgba(255,255,255,.1)'; g.lineWidth = 4; g.beginPath(); g.moveTo(px + 6, py + 30); g.lineTo(px + 30, py + 6); g.stroke();
    } else if (c === TILE.CLEAR) {    // the slab itself is drawn live on top
      g.fillStyle = 'rgba(40,70,120,.18)'; g.fillRect(px, py, T, T);
    }
  }
  return cv;
}
const staticMap = buildStatic();

const dust = Array.from({ length: 150 }, (_, i) => ({ x: Math.random(), y: Math.random(), z: 0.15 + Math.random() * 0.5, s: Math.random() < 0.15 ? 2 : 1, c: i % 3 }));
const nebulae = [[0.2, 0.3, '90,60,200'], [0.7, 0.6, '40,90,220'], [0.5, 0.15, '150,50,180'], [0.85, 0.2, '40,140,200']];

function spawn(x, y, vx, vy, life, rgb, size = 2) { if (particles.length < 900) particles.push({ x, y, vx, vy, life, max: life, rgb, size }); }
function burst(x, y, n, rgb, speed) {
  for (let i = 0; i < n; i++) { const a = Math.random() * TAU, v = speed * (0.2 + Math.random()); spawn(x, y, Math.cos(a) * v, Math.sin(a) * v, 0.5 + Math.random() * 0.9, rgb, 1 + Math.random() * 2.5); }
}

function resize() {
  dpr = Math.min(window.devicePixelRatio || 1, 2);
  vw = innerWidth; vh = innerHeight;
  canvas.width = Math.round(vw * dpr); canvas.height = Math.round(vh * dpr);
  light.width = Math.ceil(vw / 2); light.height = Math.ceil(vh / 2);
  zoom = clamp(Math.min(vh / 780, vw / 1100), 0.6, 1.5);
}
addEventListener('resize', resize); resize();

addEventListener('keydown', e => {
  if (['Space', 'ArrowUp', 'ArrowDown', 'ArrowLeft', 'ArrowRight'].includes(e.code)) e.preventDefault();
  if (e.code === 'KeyM' && !e.repeat) audio.toggle();
  if ((e.code === 'KeyC' || (e.code === 'Escape' && codexOpen)) && !e.repeat && running) toggleCodex();
  keys.add(e.code);
});
addEventListener('keyup', e => keys.delete(e.code));
addEventListener('blur', () => { keys.clear(); mouse.down = false; });
addEventListener('mousemove', e => { mouse.x = e.clientX; mouse.y = e.clientY; });
canvas.addEventListener('mousedown', e => { if (e.button === 0) mouse.down = true; });
addEventListener('mouseup', e => { if (e.button === 0) mouse.down = false; });
canvas.addEventListener('wheel', e => { mouse.wheel += Math.sign(e.deltaY); e.preventDefault(); }, { passive: false });
canvas.addEventListener('contextmenu', e => e.preventDefault());

function begin(fromSave) {
  audio.init();
  if (fromSave && checkpoint) state = restore(world, checkpoint);
  else { state = createState(world); checkpoint = null; writeSave(); }
  particles.length = 0; zoneIdx = -1; hudKey = ''; rHold = 0;
  cam.x = state.player.x; cam.y = state.player.y;
  running = true;
  document.body.classList.add('playing');
  $('title').classList.add('hidden'); $('win').classList.add('hidden');
}
function refreshTitle() {
  $('continue').hidden = !checkpoint;
  if (checkpoint) $('continue').textContent = `Continue · ${zoneAt(...checkpoint.spawn).name}`;
  $('start').textContent = checkpoint ? 'New game' : 'Awaken';
}
refreshTitle();
$('start').addEventListener('click', () => begin(false));
$('continue').addEventListener('click', () => begin(true));
$('again').addEventListener('click', () => begin(false));

// Rewinding keeps the run time and any shards found since the checkpoint.
function restartFromCheckpoint() {
  const old = state;
  state = checkpoint ? restore(world, checkpoint) : createState(world);
  state.time = old.time;
  for (let i = 0; i < state.explored.length; i++) state.explored[i] |= old.explored[i];
  old.shards.forEach((c, i) => { if (c.got) state.shards[i].got = true; });
  particles.length = 0; zoneIdx = -1; hudKey = '';
  cam.x = state.player.x; cam.y = state.player.y;
  burst(state.player.x, state.player.y, 90, '190,210,255', 220); shake = 6;
  audio.rewind();
  notice(checkpoint ? `Back to checkpoint · ${zoneAt(...checkpoint.spawn).name}` : 'Restarted from the beginning');
}
function notice(text) { const el = $('notice'); el.textContent = text; el.classList.add('show'); noticeT = 3; }
function updateRestart(dt) {
  const r = keys.has('KeyR') && running && !codexOpen;
  if (r && !rLatch) {
    rHold += dt;
    if (rHold >= RESTART_HOLD) { rLatch = true; rHold = 0; restartFromCheckpoint(); }
  } else if (!r) { rHold = 0; rLatch = false; }
  const el = $('restart');
  el.classList.toggle('show', rHold > 0);
  if (rHold > 0) {
    el.style.setProperty('--p', (rHold / RESTART_HOLD).toFixed(3));
    el.querySelector('span').textContent = checkpoint ? `Hold R · back to ${zoneAt(...checkpoint.spawn).name}` : 'Hold R · restart from the beginning';
  }
  if (noticeT > 0 && (noticeT -= dt) <= 0) $('notice').classList.remove('show');
}

const held = (...codes) => codes.some(c => keys.has(c));
function readInput() {
  const inp = {
    ax: (held('KeyD', 'ArrowRight') ? 1 : 0) - (held('KeyA', 'ArrowLeft') ? 1 : 0),
    ay: (held('KeyS', 'ArrowDown') ? 1 : 0) - (held('KeyW', 'ArrowUp') ? 1 : 0),
    brake: held('Space'),
    precise: held('ShiftLeft', 'ShiftRight'),
    aimX: cam.x + (mouse.x - vw / 2) / zoom, aimY: cam.y + (mouse.y - vh / 2) / zoom,
    fire: mouse.down,
    rot: (held('KeyE') ? 1 : 0) - (held('KeyQ') ? 1 : 0),
    wheel: mouse.wheel,
  };
  mouse.wheel = 0;
  return inp;
}
const IDLE = { ax: 0, ay: 0, brake: false, precise: false, aimX: 0, aimY: 0, fire: false, rot: 0, wheel: 0 };

let codexOpen = false;
function toggleCodex() {
  codexOpen = !codexOpen;
  $('codex').classList.toggle('hidden', !codexOpen);
  document.body.classList.toggle('codex-open', codexOpen);
  if (!codexOpen) return;
  $('codex-list').innerHTML = CODEX_KEYS.map(k => {
    const e = CODEX[k];
    return codexSeen.has(k)
      ? `<div class="entry"><b>${e.title}</b><i>${e.law}</i><p>${e.text}</p></div>`
      : '<div class="entry locked"><b>Undiscovered</b><i>· · ·</i><p>Keep exploring the core.</p></div>';
  }).join('');
}

function discover(k) {
  if (codexSeen.has(k)) return;
  codexSeen.add(k);
  toastQ.push(k);
  try { localStorage.setItem('lumina-codex', JSON.stringify([...codexSeen])); } catch { /* storage unavailable */ }
}

function scanCodex() {
  const s = state, p = s.player, near = (o, d) => Math.hypot(o.x - p.x, o.y - p.y) < d;
  if (s.mirrors.some(m => near(m, 230))) discover('reflection');
  if (s.prisms.some(m => near(m, 280))) discover('dispersion');
  if (s.receivers.some(r => [3, 5, 6].includes(r.need) && near(r, 280))) discover('additive');
  for (const g of s.glass) if (g.codex && near(g, 260)) discover(g.codex);
  if (s.polarizers.some(m => near(m, 260))) discover('polarization');
  if (s.splitters.some(m => near(m, 260))) discover('splitter');
  if (s.gratings.some(m => near(m, 330))) discover('diffraction');
  const tx = Math.floor(p.x / T), ty = Math.floor(p.y / T);
  for (let y = ty - 5; y <= ty + 5; y++) for (let x = tx - 5; x <= tx + 5; x++) {
    if (x < 0 || y < 0 || x >= s.W || y >= s.H) continue;
    const c = s.grid[y * s.W + x];
    if (c >= TILE.FR && c <= TILE.FB) discover('absorption');
    else if (c === TILE.FOG) discover('scattering');
    else if (c === TILE.SMOKE) discover('beer');
  }
}

function updateToast(dt) {
  const el = $('toast');
  if (toastT > 0) { toastT -= dt; if (toastT <= 0) el.classList.remove('show'); return; }
  if (!toastQ.length || el.classList.contains('show')) return;
  const e = CODEX[toastQ.shift()];
  el.querySelector('b').textContent = e.title;
  el.querySelector('i').textContent = e.law;
  el.querySelector('p').textContent = e.text;
  el.classList.add('show');
  audio.codex();
  toastT = 8;
}

let tickAcc = 0, wasAnchored = false;
function handleEvents() {
  const s = state;
  for (const e of s.events) {
    if (e.type === 'receiver') { burst(e.x, e.y, 60, RGBS[e.mask], 190); audio.chime(e.mask); shake = Math.max(shake, 3); }
    else if (e.type === 'emitter') { burst(e.x, e.y, 40, RGBS[7], 150); }
    else if (e.type === 'gate') {
      audio.gate(); shake = 10;
      for (const [tx, ty] of s.gates[e.gate].tiles) burst((tx + 0.5) * T, (ty + 0.5) * T, 45, '255,170,70', 160);
      checkpoint = snapshot(s, world.gates[e.gate].spawn);
      writeSave();
      audio.save();
      notice(`Checkpoint saved · ${zoneAt(...checkpoint.spawn).name}`);
    }
    else if (e.type === 'shard') { burst(e.x, e.y, 50, '190,240,255', 220); audio.shard(); }
    else if (e.type === 'win') finishRun();
  }
  tickAcc += s.rotTick;
  if (tickAcc > 0.05) { tickAcc = 0; audio.tick(); }
  if (s.bump > 90) audio.bump(s.bump);
  audio.beam(s.player.firing);
  if (s.player.anchored && !wasAnchored) audio.anchor();
  wasAnchored = s.player.anchored;
}

function finishRun() {
  const s = state;
  audio.init(); audio.win(); audio.beam(false); running = false;
  if (codexOpen) toggleCodex();
  burst(s.portal.x, s.portal.y, 200, RGBS[7], 320);
  const t = Math.floor(s.time);
  $('win-time').textContent = `${Math.floor(t / 60)}:${String(t % 60).padStart(2, '0')}`;
  $('win-shards').textContent = `${s.shards.filter(c => c.got).length}/${s.shards.length}`;
  $('win-codex').textContent = `${codexSeen.size}/${CODEX_KEYS.length}`;
  checkpoint = null; writeSave();
  document.body.classList.remove('playing');
  $('title').classList.add('hidden'); $('restart').classList.remove('show');
  setTimeout(() => $('win').classList.remove('hidden'), 900);
}

function done(s, id) {
  if (id.startsWith('gate:')) return s.gates[+id.slice(5)].open;
  return s.recv[id].lit;
}

function updateHud() {
  const s = state, p = s.player;
  const tx = p.x / T, ty = p.y / T;
  const zi = ZONES.findIndex(z => z.test(tx, ty));
  if (zi !== zoneIdx) {
    zoneIdx = zi;
    const b = $('banner');
    b.querySelector('small').textContent = ZONES[zi].sub; b.querySelector('span').textContent = ZONES[zi].name;
    b.classList.remove('show'); void b.offsetWidth; b.classList.add('show');
  }
  const z = ZONES[zi];
  const hint = (z.hints.find(([id]) => id === null || !done(s, id)) || z.hints.at(-1))[1];
  const nr = s.receivers.filter(r => r.lit).length, ns = s.shards.filter(c => c.got).length;
  const ng = s.gates.filter(g => g.open).length;
  const key = [zi, hint, ng, ns, codexSeen.size].join('|');
  if (key === hudKey) return;
  hudKey = key;
  $('zonesub').textContent = `${z.sub} of IX`; $('zone').textContent = z.name; $('hint').textContent = hint;
  $('st-gate').textContent = `${ng}/${s.gates.length}`; $('st-shard').textContent = `${ns}/${s.shards.length}`;
  $('st-codex').textContent = `${codexSeen.size}/${CODEX_KEYS.length}`;
  void nr;
}

function drawMinimap() {
  const s = state, k = MK;
  mctx.clearRect(0, 0, mini.width, mini.height);
  for (let y = 0; y < s.H; y++) for (let x = 0; x < s.W; x++) {
    const i = y * s.W + x;
    if (!s.explored[i]) continue;
    const c = s.grid[i];
    mctx.fillStyle = c === TILE.WALL ? '#3a4384' : c === TILE.GATE ? (s.gates[s.gateAt[i]].open ? '#141833' : '#ffaa46')
      : c === TILE.LATTICE ? '#7783c4' : c === TILE.FOG ? '#4b3a8c' : c === TILE.SMOKE ? '#45434f' : c === TILE.CLEAR ? '#26446e'
      : c >= TILE.FR ? col(c === TILE.FR ? 1 : c === TILE.FG ? 2 : 4, 0.9) : '#141833';
    mctx.fillRect(x * k, y * k, k, k);
  }
  const seen = o => s.explored[Math.floor(o.y / T) * s.W + Math.floor(o.x / T)];
  for (const r of s.receivers) if (seen(r)) { mctx.fillStyle = col(r.need, r.lit ? 1 : 0.55); mctx.fillRect(r.x / T * k - 2, r.y / T * k - 2, r.lit ? 4 : 3, r.lit ? 4 : 3); }
  if (s.portal.active) { mctx.fillStyle = '#fff'; mctx.beginPath(); mctx.arc(s.portal.x / T * k, s.portal.y / T * k, 3 + Math.sin(s.time * 5), 0, TAU); mctx.fill(); }
  mctx.fillStyle = '#fff'; mctx.fillRect(s.player.x / T * k - 1.5, s.player.y / T * k - 1.5, 3, 3);
}

function glow(x, y, r, color0, color1 = 'rgba(0,0,0,0)') {
  const g = ctx.createRadialGradient(x, y, 0, x, y, r);
  g.addColorStop(0, color0); g.addColorStop(1, color1);
  ctx.fillStyle = g; ctx.beginPath(); ctx.arc(x, y, r, 0, TAU); ctx.fill();
}
function hole(x, y, r, a) {
  const g = lctx.createRadialGradient(x, y, 0, x, y, r);
  g.addColorStop(0, `rgba(0,0,0,${a})`); g.addColorStop(1, 'rgba(0,0,0,0)');
  lctx.fillStyle = g; lctx.beginPath(); lctx.arc(x, y, r, 0, TAU); lctx.fill();
}
const inView = (x, y, m, cx, cy) => Math.abs(x - cx) < vw / 2 / zoom + m && Math.abs(y - cy) < vh / 2 / zoom + m;

function drawBackdrop(cx, cy) {
  ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
  ctx.fillStyle = '#05050a'; ctx.fillRect(0, 0, vw, vh);
  for (const [nx, ny, rgb] of nebulae) {
    const x = ((nx * 2400 - cx * 0.25) % (vw + 900) + vw + 900) % (vw + 900) - 450;
    const y = ((ny * 1600 - cy * 0.25) % (vh + 900) + vh + 900) % (vh + 900) - 450;
    glow(x, y, 460, `rgba(${rgb},.22)`);
  }
  for (const d of dust) {
    const x = ((d.x * vw * 2 - cx * d.z) % vw + vw) % vw, y = ((d.y * vh * 2 - cy * d.z) % vh + vh) % vh;
    ctx.fillStyle = ['rgba(150,170,255,.7)', 'rgba(200,150,255,.6)', 'rgba(140,230,255,.6)'][d.c];
    ctx.fillRect(x, y, d.s, d.s);
  }
}

function bar(m, back, paint) {
  ctx.save(); ctx.translate(m.x, m.y); ctx.rotate(m.a);
  const L = m.len;
  ctx.fillStyle = back; ctx.fillRect(-L / 2 - 2, -4.5, L + 4, 9);
  paint(L);
  ctx.beginPath(); ctx.arc(0, 0, 5.5, 0, TAU); ctx.fillStyle = '#161b3a'; ctx.fill(); ctx.strokeStyle = '#aab8ff'; ctx.lineWidth = 1.5; ctx.stroke();
  ctx.restore();
}

function drawGlass(s) {
  for (const gl of s.glass) {
    const fibre = gl.codex === 'tir';
    ctx.beginPath(); gl.poly.forEach(([x, y], i) => i ? ctx.lineTo(x, y) : ctx.moveTo(x, y)); ctx.closePath();
    ctx.fillStyle = fibre ? 'rgba(110,220,255,.26)' : 'rgba(140,195,255,.14)'; ctx.fill();
    // outline only the faces that are not shared with another piece of the same glass
    ctx.strokeStyle = 'rgba(185,230,255,.8)'; ctx.lineWidth = fibre ? 1 : 1.6; ctx.beginPath();
    for (const e of gl.edges) {
      const mx = (e.ax + e.bx) / 2 + e.nx * 1.5, my = (e.ay + e.by) / 2 + e.ny * 1.5;
      if (s.glass.some(o => o !== gl && o.poly.length && pointIn(o, mx, my))) continue;
      ctx.moveTo(e.ax, e.ay); ctx.lineTo(e.bx, e.by);
    }
    ctx.stroke();
    if (!fibre) {
      const [a, b] = gl.poly;
      ctx.strokeStyle = 'rgba(255,255,255,.18)'; ctx.lineWidth = 3; ctx.beginPath();
      ctx.moveTo(a[0] + 10, a[1] + 10); ctx.lineTo(b[0] - 40, b[1] + 10); ctx.stroke();
    }
  }
}
function pointIn(g, x, y) { for (const e of g.edges) if ((x - e.ax) * e.nx + (y - e.ay) * e.ny > 0) return false; return true; }

function drawEntities(t) {
  const s = state;
  drawGlass(s);
  // one pip per receiver the gate is waiting on
  for (const g of s.gates) {
    if (g.t >= 1) continue;
    const a = 1 - g.t;
    let mx = 0, my = 0;
    for (const [tx, ty] of g.tiles) {
      const px = tx * T, py = ty * T; mx += px + T / 2; my += py + T / 2;
      ctx.fillStyle = `rgba(255,150,50,${0.16 * a})`; ctx.fillRect(px, py, T, T);
      ctx.fillStyle = `rgba(255,190,90,${a})`;
      for (let k = 0; k < 4; k++) {
        const w = T * a * (0.8 + 0.2 * Math.sin(t * 9 + k * 2 + tx));
        ctx.fillRect(px + (T - w) / 2, py + 5 + k * 10, w, 2);
      }
    }
    mx /= g.tiles.length; my /= g.tiles.length;
    g.needs.forEach((id, i) => {
      const r = s.recv[id], x = mx + (i - (g.needs.length - 1) / 2) * 13;
      ctx.beginPath(); ctx.arc(x, my, 4.5, 0, TAU);
      ctx.fillStyle = '#080914'; ctx.fill();
      if (r.lit) { ctx.fillStyle = col(r.need, a); ctx.fill(); }
      ctx.strokeStyle = col(r.need, a); ctx.lineWidth = 1.5; ctx.stroke();
    });
  }
  for (const e of s.emitters) {
    ctx.save(); ctx.translate(e.x, e.y); ctx.rotate(e.a);
    ctx.fillStyle = '#161b3a'; ctx.strokeStyle = e.on ? '#c9d6ff' : '#4a5490'; ctx.lineWidth = 1.5;
    ctx.beginPath(); ctx.roundRect(-16, -13, 26, 26, 4); ctx.fill(); ctx.stroke();
    ctx.fillStyle = e.on ? '#f2f5ff' : '#2a3060'; ctx.fillRect(10, -5, 8, 10);
    ctx.restore();
  }
  for (const r of s.receivers) {
    const c = r.need;
    ctx.beginPath(); ctx.arc(r.x, r.y, r.r, 0, TAU); ctx.fillStyle = '#0a0c1c'; ctx.fill();
    ctx.strokeStyle = col(c, r.lit ? 1 : 0.75); ctx.lineWidth = 2.5; ctx.stroke();
    if (r.hold) {
      ctx.setLineDash([4, 5]); ctx.lineDashOffset = -t * 14;
      ctx.beginPath(); ctx.arc(r.x, r.y, r.r + 7, 0, TAU); ctx.strokeStyle = col(c, r.lit ? 0.95 : 0.45); ctx.lineWidth = 1.5; ctx.stroke();
      ctx.setLineDash([]);
    } else {
      ctx.beginPath(); ctx.arc(r.x, r.y, r.r + 5, 0, TAU); ctx.strokeStyle = col(c, 0.25); ctx.lineWidth = 1; ctx.stroke();
    }
    if (r.lit) glow(r.x, r.y, r.r - 2, '#fff', col(c, 0.9));
    else {
      ctx.beginPath(); ctx.arc(r.x, r.y, 4.5, 0, TAU);
      ctx.fillStyle = r.incoming ? col(r.incoming) : col(c, 0.35 + 0.2 * Math.sin(t * 3)); ctx.fill();
      if (r.charge > 0) { ctx.beginPath(); ctx.arc(r.x, r.y, r.r - 5, -Math.PI / 2, -Math.PI / 2 + r.charge * TAU); ctx.strokeStyle = col(c); ctx.lineWidth = 3; ctx.stroke(); }
    }
    if (r.dim) { // right colour, not bright enough
      const k = 0.5 + 0.5 * Math.sin(t * 8);
      ctx.beginPath(); ctx.arc(r.x, r.y, r.r + 12, 0, TAU); ctx.strokeStyle = `rgba(255,170,70,${0.4 + 0.5 * k})`; ctx.lineWidth = 2; ctx.stroke();
      ctx.font = '600 10px "Segoe UI", system-ui, sans-serif'; ctx.textAlign = 'center'; ctx.fillStyle = 'rgba(255,190,110,.95)';
      ctx.fillText('TOO DIM', r.x, r.y - r.r - 17);
    }
  }
  for (const m of s.mirrors) bar(m, '#0c0f24', L => {
    const gr = ctx.createLinearGradient(0, -3, 0, 3);
    gr.addColorStop(0, '#eef3ff'); gr.addColorStop(0.5, '#8ea2f0'); gr.addColorStop(1, '#eef3ff');
    ctx.fillStyle = gr; ctx.fillRect(-L / 2, -2.5, L, 5);
  });
  for (const m of s.splitters) bar(m, 'rgba(12,15,36,.6)', L => {
    ctx.fillStyle = 'rgba(200,215,255,.35)'; ctx.fillRect(-L / 2, -2.5, L, 5);
    ctx.setLineDash([5, 4]); ctx.strokeStyle = 'rgba(235,242,255,.95)'; ctx.lineWidth = 1.5;
    ctx.beginPath(); ctx.moveTo(-L / 2, 0); ctx.lineTo(L / 2, 0); ctx.stroke(); ctx.setLineDash([]);
  });
  for (const m of s.gratings) bar(m, '#0c0f24', L => {
    const gr = ctx.createLinearGradient(-L / 2, 0, L / 2, 0);
    ['#ff3d5e', '#ffe24a', '#3dff8e', '#45f7ff', '#4d84ff', '#ff4dfc'].forEach((cc, i) => gr.addColorStop(i / 5, cc));
    ctx.globalAlpha = 0.75 + 0.25 * Math.sin(t * 2); ctx.fillStyle = gr; ctx.fillRect(-L / 2, -2.5, L, 5); ctx.globalAlpha = 1;
    ctx.strokeStyle = 'rgba(10,12,30,.9)'; ctx.lineWidth = 1; ctx.beginPath();
    for (let x = -L / 2 + 2; x < L / 2; x += 3) { ctx.moveTo(x, -2.5); ctx.lineTo(x, 2.5); }
    ctx.stroke();
  });
  for (const p of s.polarizers) {
    ctx.save(); ctx.translate(p.x, p.y);
    ctx.beginPath(); ctx.arc(0, 0, p.r, 0, TAU); ctx.fillStyle = 'rgba(12,14,34,.9)'; ctx.fill();
    ctx.save(); ctx.clip(); ctx.rotate(p.a);
    ctx.strokeStyle = 'rgba(170,205,255,.6)'; ctx.lineWidth = 1; ctx.beginPath();
    for (let k = -15; k <= 15; k += 4) { ctx.moveTo(-20, k); ctx.lineTo(20, k); }
    ctx.stroke(); ctx.restore();
    ctx.beginPath(); ctx.arc(0, 0, p.r, 0, TAU); ctx.strokeStyle = p.fixed ? '#5d68a8' : '#c4d4ff'; ctx.lineWidth = 2; ctx.stroke();
    ctx.rotate(p.a); ctx.strokeStyle = p.fixed ? '#8c97d8' : '#e8efff'; ctx.lineWidth = 2; ctx.beginPath();
    ctx.moveTo(p.r + 2, 0); ctx.lineTo(p.r + 7, 0); ctx.moveTo(-p.r - 2, 0); ctx.lineTo(-p.r - 7, 0); ctx.stroke();
    ctx.restore();
  }
  for (const p of s.prisms) {
    ctx.save(); ctx.translate(p.x, p.y); ctx.rotate(t * 0.4);
    ctx.beginPath(); for (let i = 0; i < 3; i++) { const a = i * TAU / 3 - Math.PI / 2; ctx.lineTo(Math.cos(a) * 19, Math.sin(a) * 19); } ctx.closePath();
    ctx.fillStyle = 'rgba(200,220,255,.16)'; ctx.fill();
    const gr = ctx.createLinearGradient(-18, 0, 18, 0);
    gr.addColorStop(0, col(1)); gr.addColorStop(0.5, col(2)); gr.addColorStop(1, col(4));
    ctx.strokeStyle = gr; ctx.lineWidth = 2; ctx.stroke();
    ctx.restore();
  }
  for (const c of s.shards) {
    if (c.got) continue;
    ctx.save(); ctx.translate(c.x, c.y + Math.sin(t * 2 + c.x) * 3); ctx.rotate(t * 0.8);
    ctx.beginPath(); ctx.moveTo(0, -11); ctx.lineTo(7, 0); ctx.lineTo(0, 11); ctx.lineTo(-7, 0); ctx.closePath();
    ctx.fillStyle = 'rgba(190,240,255,.85)'; ctx.fill(); ctx.strokeStyle = '#fff'; ctx.lineWidth = 1; ctx.stroke();
    ctx.restore();
  }
}

// Darkness is a separate half-res layer: opaque black with holes punched where
// light reaches. The weaver's own aura is clipped to its line-of-sight polygon.
function drawDarkness(cx, cy, t) {
  const s = state, p = s.player, L = lctx, sc = zoom * 0.5;
  L.setTransform(1, 0, 0, 1, 0, 0);
  L.globalCompositeOperation = 'source-over';
  L.clearRect(0, 0, light.width, light.height);
  L.fillStyle = 'rgba(3,3,9,.9)'; L.fillRect(0, 0, light.width, light.height);
  L.globalCompositeOperation = 'destination-out';
  L.setTransform(sc, 0, 0, sc, (vw / 2 - cx * zoom) * 0.5, (vh / 2 - cy * zoom) * 0.5);

  const g = L.createRadialGradient(p.x, p.y, 8, p.x, p.y, AURA);
  g.addColorStop(0, 'rgba(0,0,0,1)'); g.addColorStop(0.6, 'rgba(0,0,0,.85)'); g.addColorStop(1, 'rgba(0,0,0,0)');
  L.fillStyle = g; L.beginPath();
  for (let i = 0; i < VIS_N; i++) L.lineTo(vis[i * 2], vis[i * 2 + 1]);
  L.closePath(); L.fill();

  if (s.beams.length) {
    L.lineCap = 'round'; L.beginPath();
    for (const b of s.beams) { L.moveTo(b.x1, b.y1); L.lineTo(b.x2, b.y2); }
    L.strokeStyle = 'rgba(0,0,0,.2)'; L.lineWidth = 110; L.stroke();
    L.strokeStyle = 'rgba(0,0,0,.45)'; L.lineWidth = 46; L.stroke();
    for (const h of s.hits) hole(h.x, h.y, h.soft ? 70 : 110, 0.7);
  }
  for (const r of s.receivers) if (r.lit) hole(r.x, r.y, 130 + Math.sin(t * 2 + r.x) * 8, 0.9);
  for (const e of s.emitters) if (e.on) hole(e.x, e.y, 80, 0.8);
  for (const gt of s.gates) if (gt.open && gt.t < 1) for (const [tx, ty] of gt.tiles) hole((tx + 0.5) * T, (ty + 0.5) * T, 200, 1 - gt.t);
  if (s.sel >= 0) hole(s.rotors[s.sel].x, s.rotors[s.sel].y, 70, 0.75);
  if (s.portal.active) hole(s.portal.x, s.portal.y, 260, 0.95);

  ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
  ctx.drawImage(light, 0, 0, vw, vh);
}

function strokeBeams(list, style, width) {
  ctx.strokeStyle = style; ctx.lineWidth = width; ctx.beginPath();
  for (const b of list) { ctx.moveTo(b.x1, b.y1); ctx.lineTo(b.x2, b.y2); }
  ctx.stroke();
}
const bucket = I => I >= 0.75 ? 0 : I >= 0.4 ? 1 : I >= 0.18 ? 2 : 3;
const BUCKET_A = [1, 0.7, 0.46, 0.28], BUCKET_W = [1, 0.85, 0.72, 0.6];

function drawGlowLayer(t, cx, cy) {
  const s = state, p = s.player;
  ctx.globalCompositeOperation = 'lighter';
  ctx.lineCap = 'round';

  // haze glows with the colour it scatters out of passing beams
  const x0 = Math.max(0, Math.floor((cx - vw / 2 / zoom) / T) - 1), x1 = Math.min(s.W - 1, Math.floor((cx + vw / 2 / zoom) / T) + 1);
  const y0 = Math.max(0, Math.floor((cy - vh / 2 / zoom) / T) - 1), y1 = Math.min(s.H - 1, Math.floor((cy + vh / 2 / zoom) / T) + 1);
  for (let ty = y0; ty <= y1; ty++) for (let tx = x0; tx <= x1; tx++) {
    const i = ty * s.W + tx;
    if (s.grid[i] !== TILE.FOG) continue;
    const px = (tx + 0.5) * T, py = (ty + 0.5) * T;
    ctx.fillStyle = 'rgba(175,155,255,.28)';
    for (let k = 0; k < 2; k++) {
      const ph = i * 1.7 + k * 3.1;
      ctx.fillRect(px + Math.sin(t * 0.35 + ph) * 16, py + Math.cos(t * 0.27 + ph * 1.3) * 16, 1.5, 1.5);
    }
    const m = s.fogLit[i];
    if (m) { const sc = m & 4 ? 4 : m & 2 ? 2 : 1; glow(px, py, 40, col(sc, m & 4 ? 0.2 : 0.1)); }
  }
  for (const sc of s.scatters) {
    glow(sc.x, sc.y, 26, col(sc.mask, 0.6));
    if (Math.random() < 0.35) { const a = Math.random() * TAU; spawn(sc.x, sc.y, Math.cos(a) * 70, Math.sin(a) * 70, 0.6, RGBS[sc.mask], 1.6); }
  }

  // batched by colour and brightness to keep stroke calls down
  const flick = 0.85 + 0.15 * Math.sin(t * 40);
  const groups = new Map();
  for (const b of s.beams) { const k = b.mask * 4 + bucket(b.I); if (!groups.has(k)) groups.set(k, []); groups.get(k).push(b); }
  for (const [k, list] of groups) {
    const m = k >> 2, a = BUCKET_A[k & 3], w = BUCKET_W[k & 3];
    strokeBeams(list, col(m, 0.10 * flick * a), 22 * w);
    strokeBeams(list, col(m, 0.28 * a), 9 * w);
    strokeBeams(list, col(m, 0.9 * a), 3.5 * w);
    strokeBeams(list, `rgba(255,255,255,${0.85 * a})`, 1.3);
    ctx.setLineDash([5, 30]); ctx.lineDashOffset = -t * 320;
    strokeBeams(list, `rgba(255,255,255,${0.7 * a})`, 2.5 * w);
    ctx.setLineDash([]);
  }
  // polarization ticks line up with a polarizer's hatching when they pass it
  ctx.strokeStyle = 'rgba(255,255,255,.6)'; ctx.lineWidth = 1.3; ctx.beginPath();
  for (const b of s.beams) {
    if (b.pol === null || b.pol === undefined) continue;
    const len = Math.hypot(b.x2 - b.x1, b.y2 - b.y1), n = Math.floor(len / 16);
    const ox = Math.cos(b.pol) * 5, oy = Math.sin(b.pol) * 5, ph = (t * 2) % 1;
    for (let k = 0; k < n; k++) {
      const f = (k + ph) / n, x = b.x1 + (b.x2 - b.x1) * f, y = b.y1 + (b.y2 - b.y1) * f;
      ctx.moveTo(x - ox, y - oy); ctx.lineTo(x + ox, y + oy);
    }
  }
  ctx.stroke();
  for (const h of s.hits) {
    const a = Math.min(1, (h.I ?? 1) * 1.3);
    if (h.tir) { glow(h.x, h.y, 12, `rgba(170,240,255,${0.8 * a})`); continue; }
    if (h.leak) { glow(h.x, h.y, 14, `rgba(255,160,80,${0.7 * a})`); continue; }
    glow(h.x, h.y, h.soft ? 16 : 30, col(h.mask, 0.8 * a));
    if (Math.random() < (h.soft ? 0.12 : 0.5) * a) { const an = Math.random() * TAU, v = 40 + Math.random() * 120; spawn(h.x, h.y, Math.cos(an) * v, Math.sin(an) * v, 0.25 + Math.random() * 0.4, RGBS[h.mask], 1.5); }
  }

  // beacons drawn above the darkness so they read from afar
  for (const r of s.receivers) {
    if (r.lit) glow(r.x, r.y, 60 + Math.sin(t * 2 + r.x) * 6, col(r.need, 0.5));
    else glow(r.x, r.y, 13, col(r.need, 0.22 + 0.14 * Math.sin(t * 2.4 + r.y)));
  }
  for (const e of s.emitters) if (e.on) glow(e.x, e.y, 34, col(e.mask, 0.6));
  for (const pr of s.prisms) glow(pr.x, pr.y, 10, `rgba(220,230,255,${0.1 + 0.08 * Math.sin(t * 3)})`);
  for (const gr of s.gratings) glow(gr.x, gr.y, 14, `rgba(220,200,255,${0.12 + 0.08 * Math.sin(t * 2)})`);
  for (const c of s.shards) {
    if (c.got) continue;
    const tw = Math.pow(Math.max(0, Math.sin(t * 1.7 + c.x * 0.37)), 6);
    glow(c.x, c.y, 6 + tw * 16, `rgba(190,240,255,${0.15 + tw * 0.7})`);
  }

  const po = s.portal;
  if (po.active && inView(po.x, po.y, 200, cx, cy)) {
    glow(po.x, po.y, 110, 'rgba(180,200,255,.55)');
    for (let i = 0; i < 6; i++) {
      const m = [1, 3, 2, 6, 4, 5][i], a0 = t * (1.2 + i * 0.25) * (i % 2 ? -1 : 1) + i;
      ctx.beginPath(); ctx.arc(po.x, po.y, 16 + i * 7, a0, a0 + 2.4); ctx.strokeStyle = col(m, 0.9); ctx.lineWidth = 3; ctx.stroke();
    }
    glow(po.x, po.y, 14, '#fff');
    if (Math.random() < 0.6) { const a = Math.random() * TAU; spawn(po.x + Math.cos(a) * 70, po.y + Math.sin(a) * 70, -Math.cos(a) * 60 - Math.sin(a) * 40, -Math.sin(a) * 60 + Math.cos(a) * 40, 1, RGBS[1 + Math.floor(Math.random() * 7)], 2); }
  }

  for (const q of particles) {
    ctx.fillStyle = `rgba(${q.rgb},${(q.life / q.max) * 0.9})`;
    ctx.fillRect(q.x - q.size / 2, q.y - q.size / 2, q.size, q.size);
  }

  // aura fills exactly the line-of-sight polygon
  const ag = ctx.createRadialGradient(p.x, p.y, 0, p.x, p.y, AURA);
  ag.addColorStop(0, 'rgba(110,140,255,.16)'); ag.addColorStop(1, 'rgba(90,70,220,0)');
  ctx.fillStyle = ag; ctx.beginPath();
  for (let i = 0; i < VIS_N; i++) ctx.lineTo(vis[i * 2], vis[i * 2 + 1]);
  ctx.closePath(); ctx.fill();
  glow(p.x, p.y, 34, 'rgba(150,180,255,.5)');
  glow(p.x, p.y, 9, '#fff', 'rgba(190,210,255,.0)');
  ctx.strokeStyle = 'rgba(200,220,255,.9)'; ctx.lineWidth = 1.6;
  for (let i = 0; i < 2; i++) { const a = t * 2.4 * (i ? -1 : 1) + i * 2; ctx.beginPath(); ctx.arc(p.x, p.y, 11 + i * 4, a, a + 1.9); ctx.stroke(); }
  if (p.anchored) {
    const moving = Math.hypot(p.vx, p.vy) > 1, R = moving ? 27 : 22;
    ctx.strokeStyle = `rgba(150,235,255,${moving ? 0.6 : 0.95})`; ctx.lineWidth = 2;
    for (let k = 0; k < 4; k++) {
      const a = k * Math.PI / 2 + Math.PI / 4;
      ctx.beginPath(); ctx.arc(p.x, p.y, R, a - 0.38, a + 0.38); ctx.stroke();
      ctx.beginPath(); ctx.moveTo(p.x + Math.cos(a) * R, p.y + Math.sin(a) * R); ctx.lineTo(p.x + Math.cos(a) * (R - 6), p.y + Math.sin(a) * (R - 6)); ctx.stroke();
    }
    if (!moving) glow(p.x, p.y, 30, 'rgba(120,220,255,.18)');
  }
  if (!p.firing && running) {
    ctx.setLineDash([2, 7]); ctx.strokeStyle = 'rgba(200,220,255,.45)'; ctx.lineWidth = 1.2;
    ctx.beginPath(); ctx.moveTo(p.x + Math.cos(p.aim) * 20, p.y + Math.sin(p.aim) * 20); ctx.lineTo(p.x + Math.cos(p.aim) * 78, p.y + Math.sin(p.aim) * 78); ctx.stroke();
    ctx.setLineDash([]);
  }

  if (s.sel >= 0 && running) {
    const m = s.rotors[s.sel], R = m.kind === 'glass' ? 60 : 36;
    ctx.setLineDash([6, 8]); ctx.lineDashOffset = t * 20; ctx.strokeStyle = 'rgba(140,235,255,.8)'; ctx.lineWidth = 1.5;
    ctx.beginPath(); ctx.arc(m.x, m.y, R, 0, TAU); ctx.stroke(); ctx.setLineDash([]);
    ctx.globalCompositeOperation = 'source-over';
    const deg = Math.round(((-m.a * 180 / Math.PI) % 180 + 180) % 180);
    const name = { mirror: 'mirror', splitter: 'half-mirror', grating: 'grating', polarizer: 'polarizer axis', glass: 'glass' }[m.kind];
    ctx.font = '600 13px "Segoe UI", system-ui, sans-serif'; ctx.textAlign = 'center'; ctx.fillStyle = 'rgba(190,240,255,.95)';
    ctx.fillText('Q  ‹  turn  ›  E', m.x, m.y + R + 22);
    ctx.font = '500 11px "Segoe UI", system-ui, sans-serif'; ctx.fillStyle = 'rgba(170,200,255,.8)';
    ctx.fillText(`${name} · ${deg}°`, m.x, m.y + R + 38);
  }
  ctx.globalCompositeOperation = 'source-over';
}

function drawReticle() {
  ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
  if (!running) return;
  const { x, y } = mouse;
  ctx.strokeStyle = 'rgba(220,232,255,.9)'; ctx.lineWidth = 1.2;
  ctx.beginPath(); ctx.arc(x, y, 7, 0, TAU);
  for (const [i, j] of [[1, 0], [-1, 0], [0, 1], [0, -1]]) { ctx.moveTo(x + i * 10, y + j * 10); ctx.lineTo(x + i * 15, y + j * 15); }
  ctx.stroke();
  ctx.fillStyle = '#fff'; ctx.fillRect(x - 1, y - 1, 2, 2);
}

function render(t) {
  const cx = cam.x + (Math.random() - 0.5) * shake, cy = cam.y + (Math.random() - 0.5) * shake;
  drawBackdrop(cx, cy);
  const world2screen = () => ctx.setTransform(dpr * zoom, 0, 0, dpr * zoom, (vw / 2 - cx * zoom) * dpr, (vh / 2 - cy * zoom) * dpr);
  world2screen();
  ctx.drawImage(staticMap, 0, 0);
  drawEntities(t);
  drawDarkness(cx, cy, t);
  world2screen();
  drawGlowLayer(t, cx, cy);
  drawReticle();
}

let last = performance.now(), frameMs = 0;
function frame(now) {
  const dt = Math.min(0.033, (now - last) / 1000); last = now;
  const s = state, p = s.player;

  step(s, running ? readInput() : IDLE, dt);
  if (running) {
    handleEvents();
    if (frameNo % 6 === 0) { updateHud(); drawMinimap(); }
    if (frameNo % 10 === 0) scanCodex();
  }
  updateToast(dt);
  updateRestart(dt);
  visibility(s, p.x, p.y, VIS_N, AURA, vis);

  // tx/ty are zero while anchored, so no exhaust
  if (p.tx || p.ty) {
    const n = p.precise ? (frameNo % 2) : 2, v = p.precise ? 70 : 170, jit = p.precise ? 30 : 70;
    for (let i = 0; i < n; i++) spawn(p.x - p.tx * 10, p.y - p.ty * 10, p.vx - p.tx * v + (Math.random() - 0.5) * jit, p.vy - p.ty * v + (Math.random() - 0.5) * jit, 0.3 + Math.random() * 0.3, '150,190,255', p.precise ? 1.4 : 2);
  }
  for (let i = particles.length - 1; i >= 0; i--) {
    const q = particles[i];
    q.life -= dt; q.x += q.vx * dt; q.y += q.vy * dt; q.vx *= 0.985; q.vy *= 0.985;
    if (q.life <= 0) { particles[i] = particles[particles.length - 1]; particles.pop(); }
  }

  // camera leans toward the cursor
  const lookX = running ? (mouse.x - vw / 2) / zoom * 0.16 : 0, lookY = running ? (mouse.y - vh / 2) / zoom * 0.16 : 0;
  const k = 1 - Math.exp(-5 * dt);
  cam.x += (p.x + lookX - cam.x) * k; cam.y += (p.y + lookY - cam.y) * k;
  shake *= Math.exp(-6 * dt);

  render(now / 1000);
  frameMs = performance.now() - now;
  frameNo++;
  requestAnimationFrame(frame);
}
requestAnimationFrame(frame);

if (import.meta.env?.DEV) window.__lumina = { get state() { return state; }, mouse, keys, cam, get frameMs() { return frameMs; }, codexSeen, restart: () => restartFromCheckpoint() };
