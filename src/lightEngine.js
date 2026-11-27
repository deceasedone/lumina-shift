// Colours are bitmasks: R=1, G=2, B=4. Light adds by OR, filters subtract by AND.
// Every beam also carries an intensity I (0..1) and a polarization axis (or null).

export const T = 40; // tile size in px
export const TILE = { EMPTY: 0, WALL: 1, LATTICE: 2, FR: 3, FG: 4, FB: 5, GATE: 6, FOG: 7, SMOKE: 8, CLEAR: 9 };
export const MIRROR_RANGE = 165;
export const LAMBDA = { 1: 650, 2: 530, 4: 450 };  // nm
export const GRATING_D = 1000;                       // nm line spacing
export const FOG_LEN = { 4: 110, 2: 230 };           // haze path length (px) that scatters each colour away
export const I_MIN = 0.04;                           // dimmer beams are lost

const FILTER = [0, 0, 0, 1, 2, 4, 0, 0, 0, 0];
const PRISM_OFF = { 1: -Math.PI / 4, 2: 0, 4: Math.PI / 4 };
const SCATTER = 99;
const FOG_ABSORB = 900;        // Beer–Lambert length of the haze
const SMOKE_T = 0.5;
const SPLIT_R = 0.5;           // half-silvered mirror reflectance
const GRATE_I = { 0: 0.4, 1: 0.3 };
const PRESENT = 0.05;
const CHARGE_TIME = 0.85;
const MAX_SEGMENTS = 240, MAX_DEPTH = 40;

const THRUST = 300, MAX_SPEED = 230, DRAG = 1.25, RAMP = 0.4;
const PRECISE_THRUST = 0.4, PRECISE_SPEED = 90, ANCHOR_DRAG = 9;

export function createState(world) {
  const { W, H } = world;
  const s = {
    W, H,
    grid: Uint8Array.from(world.grid),
    gateAt: new Int16Array(W * H).fill(-1),
    explored: new Uint8Array(W * H),
    fogLit: new Uint8Array(W * H),
    gates: world.gates.map(g => ({ tiles: g.tiles, needs: g.needs, open: false, t: 0 })),
    mirrors: world.mirrors.map(m => ({ kind: 'mirror', len: 52, ...m })),
    splitters: (world.splitters || []).map(m => ({ kind: 'splitter', len: 52, ...m })),
    gratings: (world.gratings || []).map(m => ({ kind: 'grating', len: 60, ...m })),
    polarizers: (world.polarizers || []).map(p => ({ kind: 'polarizer', r: 16, ...p })),
    glass: (world.glass || []).map(makeGlass),
    prisms: world.prisms.map(p => ({ kind: 'prism', ...p, r: 15 })),
    receivers: world.receivers.map(r => ({ min: 0.2, hold: false, ...r, r: 17, charge: 0, lit: false, incoming: 0, inc: [0, 0, 0], dim: false })),
    emitters: world.emitters.map(e => ({ pol: null, ...e, on: !e.needs })),
    shards: world.shards.map(c => ({ ...c, got: false })),
    portal: { ...world.portal, active: false },
    player: { x: world.start.x, y: world.start.y, vx: 0, vy: 0, r: 11, aim: 0, firing: false, tx: 0, ty: 0, ramp: 0, anchored: false, precise: false },
    beams: [], hits: [], scatters: [], events: [],
    sel: -1, rotHold: 0, rotTick: 0, bump: 0, time: 0, won: false, segs: 0,
  };
  s.gates.forEach((g, i) => g.tiles.forEach(([x, y]) => {
    s.grid[y * W + x] = TILE.GATE;
    s.gateAt[y * W + x] = i;
  }));
  s.recv = Object.fromEntries(s.receivers.map(r => [r.id, r]));
  s.rotors = [...s.mirrors, ...s.splitters, ...s.gratings, ...s.polarizers, ...s.glass].filter(e => !e.fixed);
  s.glass.forEach(updateGlass);
  return s;
}

// Glass is a convex polygon given in world space; it is stored relative to its
// centroid so it can rotate about it.
function makeGlass(g) {
  const cx = g.pts.reduce((a, p) => a + p[0], 0) / g.pts.length;
  const cy = g.pts.reduce((a, p) => a + p[1], 0) / g.pts.length;
  return { kind: 'glass', n: 1.5, a: 0, ...g, x: cx, y: cy, local: g.pts.map(([x, y]) => [x - cx, y - cy]), poly: [], edges: [] };
}
function updateGlass(g) {
  const c = Math.cos(g.a), s = Math.sin(g.a);
  g.poly = g.local.map(([x, y]) => [g.x + x * c - y * s, g.y + x * s + y * c]);
  g.edges = g.poly.map((p, i) => {
    const q = g.poly[(i + 1) % g.poly.length];
    const ex = q[0] - p[0], ey = q[1] - p[1], l = Math.hypot(ex, ey);
    let nx = ey / l, ny = -ex / l;
    if ((g.x - p[0]) * nx + (g.y - p[1]) * ny > 0) { nx = -nx; ny = -ny; } // outward
    return { ax: p[0], ay: p[1], bx: q[0], by: q[1], nx, ny };
  });
}
function insideGlass(g, x, y) {
  for (const e of g.edges) if ((x - e.ax) * e.nx + (y - e.ay) * e.ny > 0.01) return false;
  return true;
}

const passable = c => c === TILE.EMPTY;
function blocksBody(s, tx, ty) {
  if (tx < 0 || ty < 0 || tx >= s.W || ty >= s.H) return true;
  const i = ty * s.W + tx, c = s.grid[i];
  if (passable(c)) return false;
  if (c === TILE.GATE) return !s.gates[s.gateAt[i]].open;
  return true;
}
function blocksLight(s, x, y) {
  const tx = Math.floor(x / T), ty = Math.floor(y / T);
  if (tx < 0 || ty < 0 || tx >= s.W || ty >= s.H) return true;
  const i = ty * s.W + tx, c = s.grid[i];
  return c === TILE.WALL || (c === TILE.GATE && !s.gates[s.gateAt[i]].open);
}

// DDA walk across the tile grid. Stops at the first tile that matters to light:
// walls and closed gates always; tinted/smoked glass too unless `opaqueOnly`.
// Haze tiles are traversed, and the walk also stops once `fogBudget` px of haze
// have been crossed (a scattering event). Reuses `gh` to avoid per-ray garbage.
const gh = { t: 0, c: 0, fog: 0 };
function gridCast(s, ox, oy, dx, dy, maxT, opaqueOnly, mark, fogBudget = Infinity, litMask = 0) {
  let tx = Math.floor(ox / T), ty = Math.floor(oy / T);
  const sx = dx > 0 ? 1 : -1, sy = dy > 0 ? 1 : -1;
  const ddx = dx !== 0 ? Math.abs(T / dx) : Infinity;
  const ddy = dy !== 0 ? Math.abs(T / dy) : Infinity;
  let mx = dx !== 0 ? ((dx > 0 ? (tx + 1) * T : tx * T) - ox) / dx : Infinity;
  let my = dy !== 0 ? ((dy > 0 ? (ty + 1) * T : ty * T) - oy) / dy : Infinity;
  let tPrev = 0, fog = 0;
  if (mark) mark[ty * s.W + tx] = 1;
  for (;;) {
    let t, nx = tx, ny = ty;
    if (mx < my) { t = mx; mx += ddx; nx += sx; } else { t = my; my += ddy; ny += sy; }
    // the stretch [tPrev, tEnd] lies inside the current tile
    if (!opaqueOnly && tx >= 0 && ty >= 0 && tx < s.W && ty < s.H && s.grid[ty * s.W + tx] === TILE.FOG) {
      const len = Math.min(t, maxT) - tPrev;
      if (litMask) s.fogLit[ty * s.W + tx] |= litMask;
      if (fog + len >= fogBudget) { gh.t = tPrev + (fogBudget - fog); gh.c = SCATTER; gh.fog = fogBudget; return gh; }
      fog += len;
    }
    if (t >= maxT) { gh.t = maxT; gh.c = 0; gh.fog = fog; return gh; }
    tx = nx; ty = ny; tPrev = t;
    if (tx < 0 || ty < 0 || tx >= s.W || ty >= s.H) { gh.t = t; gh.c = TILE.WALL; gh.fog = fog; return gh; }
    const i = ty * s.W + tx, c = s.grid[i];
    if (mark) mark[i] = 1;
    if (c === TILE.WALL || (c === TILE.GATE && !s.gates[s.gateAt[i]].open)) { gh.t = t; gh.c = TILE.WALL; gh.fog = fog; return gh; }
    if (!opaqueOnly && ((c >= TILE.FR && c <= TILE.FB) || c === TILE.SMOKE)) { gh.t = t; gh.c = c; gh.fog = fog; return gh; }
  }
}

// Line-of-sight fan around a point. Fills `out` with n polygon vertices and
// marks every tile the rays touch as explored (drives the minimap).
export function visibility(s, x, y, n, maxR, out) {
  for (let i = 0; i < n; i++) {
    const a = (i / n) * Math.PI * 2, dx = Math.cos(a), dy = Math.sin(a);
    const t = Math.min(gridCast(s, x, y, dx, dy, maxR, true, s.explored).t + 30, maxR);
    out[i * 2] = x + dx * t;
    out[i * 2 + 1] = y + dy * t;
  }
}

function hitCircle(ox, oy, dx, dy, c) {
  const cx = c.x - ox, cy = c.y - oy;
  const proj = cx * dx + cy * dy;
  const d2 = cx * cx + cy * cy - proj * proj, r2 = c.r * c.r;
  if (d2 > r2) return Infinity;
  const t = proj - Math.sqrt(r2 - d2);
  return t > 1e-4 ? t : Infinity;
}

function raySeg(ox, oy, dx, dy, ax, ay, bx, by) {
  const ex = bx - ax, ey = by - ay, px = ax - ox, py = ay - oy;
  const den = dx * ey - dy * ex;
  if (Math.abs(den) < 1e-9) return Infinity;
  const t = (px * ey - py * ex) / den;
  const u = (px * dy - py * dx) / den;
  return t > 1e-4 && u >= 0 && u <= 1 ? t : Infinity;
}

function hitBar(ox, oy, dx, dy, m) {
  const hx = Math.cos(m.a) * m.len / 2, hy = Math.sin(m.a) * m.len / 2;
  return raySeg(ox, oy, dx, dy, m.x - hx, m.y - hy, m.x + hx, m.y + hy);
}

// Snell's law in vector form. N faces against d, eta = n1 / n2.
// Returns null on total internal reflection.
const rf = { x: 0, y: 0 };
function refract(dx, dy, nx, ny, eta) {
  const cosi = -(nx * dx + ny * dy);
  const k = 1 - eta * eta * (1 - cosi * cosi);
  if (k < 0) return null;
  const f = eta * cosi - Math.sqrt(k);
  rf.x = eta * dx + f * nx; rf.y = eta * dy + f * ny;
  return rf;
}

function seg(s, x1, y1, x2, y2, mask, I, pol, inGlass) {
  s.beams.push({ x1, y1, x2, y2, mask, I, pol, inGlass });
}

function trace(s, ox, oy, dx, dy, mask, I, pol, fog, depth, ignore) {
  if (!mask || I < I_MIN || depth > MAX_DEPTH || ++s.segs > MAX_SEGMENTS) return;
  let budget = Infinity;
  if (mask & 4) budget = Math.min(budget, FOG_LEN[4] - fog);
  if (mask & 2) budget = Math.min(budget, FOG_LEN[2] - fog);
  const g = gridCast(s, ox, oy, dx, dy, 6000, false, null, Math.max(0, budget));
  let best = g.t, kind = 0, ent = null, edge = null;
  const tile = g.c, castFog = g.fog;
  for (const m of s.mirrors) { if (m !== ignore) { const t = hitBar(ox, oy, dx, dy, m); if (t < best) { best = t; kind = 1; ent = m; } } }
  for (const m of s.splitters) { if (m !== ignore) { const t = hitBar(ox, oy, dx, dy, m); if (t < best) { best = t; kind = 2; ent = m; } } }
  for (const m of s.gratings) { if (m !== ignore) { const t = hitBar(ox, oy, dx, dy, m); if (t < best) { best = t; kind = 3; ent = m; } } }
  for (const p of s.prisms) { if (p !== ignore) { const t = hitCircle(ox, oy, dx, dy, p); if (t < best) { best = t; kind = 4; ent = p; } } }
  for (const p of s.polarizers) { if (p !== ignore) { const t = hitCircle(ox, oy, dx, dy, p); if (t < best) { best = t; kind = 5; ent = p; } } }
  for (const r of s.receivers) { const t = hitCircle(ox, oy, dx, dy, r); if (t < best) { best = t; kind = 6; ent = r; } }
  for (const gl of s.glass) {
    if (gl === ignore) continue;
    for (const e of gl.edges) {
      if (e.nx * dx + e.ny * dy >= 0) continue;           // only faces we can enter through
      const t = raySeg(ox, oy, dx, dy, e.ax, e.ay, e.bx, e.by);
      if (t < best) { best = t; kind = 7; ent = gl; edge = e; }
    }
  }
  // haze actually crossed on this stretch (an entity may cut it short); also lights the haze
  let fogUsed = castFog;
  if (castFog > 0 || tile === SCATTER) fogUsed = gridCast(s, ox, oy, dx, dy, best, false, null, Infinity, mask).fog;
  const hx = ox + dx * best, hy = oy + dy * best;
  const I2 = fogUsed > 0 ? I * Math.exp(-fogUsed / FOG_ABSORB) : I;
  const fog2 = fog + fogUsed;
  seg(s, ox, oy, hx, hy, mask, I, pol, false);

  if (kind === 1 || kind === 2) {           // mirror / half-silvered mirror: angle in = angle out
    const mx = Math.cos(ent.a), my = Math.sin(ent.a), dm = dx * mx + dy * my;
    const rx = 2 * dm * mx - dx, ry = 2 * dm * my - dy;
    s.hits.push({ x: hx, y: hy, mask, I: I2, soft: true });
    if (kind === 1) trace(s, hx, hy, rx, ry, mask, I2, pol, fog2, depth + 1, ent);
    else {
      trace(s, hx, hy, rx, ry, mask, I2 * SPLIT_R, pol, fog2, depth + 1, ent);
      trace(s, hx, hy, dx, dy, mask, I2 * (1 - SPLIT_R), pol, fog2, depth + 1, ent);
    }
  } else if (kind === 3) {                  // grating: d·sinθm = d·sinθi + mλ
    const tx = Math.cos(ent.a), ty = Math.sin(ent.a);
    let nx = -ty, ny = tx;
    if (nx * dx + ny * dy < 0) { nx = -nx; ny = -ny; }
    const si = dx * tx + dy * ty;
    s.hits.push({ x: hx, y: hy, mask, I: I2, soft: true });
    trace(s, hx, hy, dx, dy, mask, I2 * GRATE_I[0], pol, fog2, depth + 1, ent);
    for (const m of [-1, 1]) {
      for (const bit of [1, 2, 4]) {
        if (!(mask & bit)) continue;
        const sm = si + m * LAMBDA[bit] / GRATING_D;
        if (Math.abs(sm) >= 1) continue;      // evanescent: this order does not exist
        const cm = Math.sqrt(1 - sm * sm);
        trace(s, hx, hy, cm * nx + sm * tx, cm * ny + sm * ty, bit, I2 * GRATE_I[1], pol, fog2, depth + 1, ent);
      }
    }
  } else if (kind === 4) {                  // dispersion crystal: fan each colour out at its own angle
    s.beams[s.beams.length - 1].x2 = ent.x; s.beams[s.beams.length - 1].y2 = ent.y;
    const ang = Math.atan2(dy, dx);
    for (const bit of [1, 2, 4]) {
      if (mask & bit) trace(s, ent.x, ent.y, Math.cos(ang + PRISM_OFF[bit]), Math.sin(ang + PRISM_OFF[bit]), bit, I2, pol, fog2, depth + 1, ent);
    }
  } else if (kind === 5) {                  // polarizer: Malus's law
    const out = pol === null ? I2 * 0.5 : I2 * Math.cos(pol - ent.a) ** 2;
    if (out < I_MIN) s.hits.push({ x: hx, y: hy, mask, I: I2, soft: true });
    trace(s, hx, hy, dx, dy, mask, out, ent.a, fog2, depth + 1, ent);
  } else if (kind === 6) {                  // receiver: absorbs, accumulates colour and intensity
    if (mask & 1) ent.inc[0] += I2;
    if (mask & 2) ent.inc[1] += I2;
    if (mask & 4) ent.inc[2] += I2;
    s.hits.push({ x: hx, y: hy, mask, I: I2 });
  } else if (kind === 7) {                  // into glass: bends toward the normal
    const r = refract(dx, dy, edge.nx, edge.ny, 1 / ent.n);
    traceGlass(s, ent, hx, hy, r.x, r.y, mask, I2, pol, fog2, depth + 1);
  } else if (tile === SCATTER) {            // Rayleigh: the shortest wavelength still present scatters away
    let removed = 0;
    for (const bit of [4, 2]) if ((mask & bit) && FOG_LEN[bit] - fog2 <= 0.5) removed |= bit;
    if (!removed) removed = mask & 4 ? 4 : 2;
    s.scatters.push({ x: hx, y: hy, mask: removed });
    trace(s, hx, hy, dx, dy, mask & ~removed, I2, pol, fog2, depth + 1, null);
  } else {
    const f = FILTER[tile];
    if (f && (mask & f)) {                  // tinted glass: only its own colour survives
      trace(s, hx + dx * 0.5, hy + dy * 0.5, dx, dy, mask & f, I2, pol, fog2, depth + 1, null);
    } else if (tile === TILE.SMOKE) {       // smoked glass: absorbs half of everything
      trace(s, hx + dx * 0.5, hy + dy * 0.5, dx, dy, mask, I2 * SMOKE_T, pol, fog2, depth + 1, null);
    } else {
      s.hits.push({ x: hx, y: hy, mask, I: I2 });
    }
  }
}

// Inside a glass body: run to the far wall, then either pass into a touching
// piece of the same glass, escape with refraction, or reflect totally.
function traceGlass(s, gl, x, y, dx, dy, mask, I, pol, fog, depth) {
  if (depth > MAX_DEPTH || ++s.segs > MAX_SEGMENTS) return;
  let best = Infinity, edge = null;
  for (const e of gl.edges) {
    if (e.nx * dx + e.ny * dy <= 0) continue;
    const t = raySeg(x, y, dx, dy, e.ax, e.ay, e.bx, e.by);
    if (t < best) { best = t; edge = e; }
  }
  if (!edge) return;
  const hx = x + dx * best, hy = y + dy * best;
  seg(s, x, y, hx, hy, mask, I, pol, true);
  for (const o of s.glass) {
    if (o !== gl && o.n === gl.n && insideGlass(o, hx + dx * 0.8, hy + dy * 0.8)) {
      traceGlass(s, o, hx, hy, dx, dy, mask, I, pol, fog, depth + 1);
      return;
    }
  }
  const r = refract(dx, dy, -edge.nx, -edge.ny, gl.n);
  if (!r) {                                  // beyond the critical angle: trapped
    const dn = dx * edge.nx + dy * edge.ny;
    s.hits.push({ x: hx, y: hy, mask, I, soft: true, tir: true });
    traceGlass(s, gl, hx, hy, dx - 2 * dn * edge.nx, dy - 2 * dn * edge.ny, mask, I, pol, fog, depth + 1);
    return;
  }
  const ox = r.x, oy = r.y;
  if (blocksLight(s, hx + ox * 0.6, hy + oy * 0.6)) { s.hits.push({ x: hx, y: hy, mask, I, leak: true }); return; }
  trace(s, hx, hy, ox, oy, mask, I, pol, fog, depth + 1, gl);
}

function collide(s, p) {
  for (let pass = 0; pass < 2; pass++) {
    const x0 = Math.floor((p.x - p.r) / T), x1 = Math.floor((p.x + p.r) / T);
    const y0 = Math.floor((p.y - p.r) / T), y1 = Math.floor((p.y + p.r) / T);
    for (let ty = y0; ty <= y1; ty++) {
      for (let tx = x0; tx <= x1; tx++) {
        if (!blocksBody(s, tx, ty)) continue;
        const cx = Math.max(tx * T, Math.min(p.x, tx * T + T));
        const cy = Math.max(ty * T, Math.min(p.y, ty * T + T));
        const dx = p.x - cx, dy = p.y - cy, d2 = dx * dx + dy * dy;
        if (d2 >= p.r * p.r) continue;
        let nx, ny, push;
        if (d2 > 1e-9) {
          const d = Math.sqrt(d2);
          nx = dx / d; ny = dy / d; push = p.r - d;
        } else {                      // centre ended up inside the tile: leave by nearest face
          const l = p.x - tx * T, r = tx * T + T - p.x, u = p.y - ty * T, b = ty * T + T - p.y;
          const m = Math.min(l, r, u, b);
          nx = m === l ? -1 : m === r ? 1 : 0;
          ny = nx ? 0 : m === u ? -1 : 1;
          push = m + p.r;
        }
        p.x += nx * push; p.y += ny * push;
        const vn = p.vx * nx + p.vy * ny;
        if (vn < 0) {
          p.vx -= 1.3 * vn * nx; p.vy -= 1.3 * vn * ny;
          s.bump = Math.max(s.bump, -vn);
        }
      }
    }
  }
}

// inp: { ax, ay, brake, precise, aimX, aimY, fire, rot (-1|0|1), wheel (notches) }

export function step(s, inp, dt) {
  s.time += dt;
  s.events.length = 0;
  s.bump = 0;
  const p = s.player;

  // Thrust ramps up while held and bites harder when reversing.
  // Space (anchor) cuts the thrusters and stops dead; Shift is the same glide with less push.
  p.anchored = !!inp.brake;
  p.precise = !p.anchored && !!inp.precise;
  let ax = p.anchored ? 0 : inp.ax, ay = p.anchored ? 0 : inp.ay;
  const al = Math.hypot(ax, ay);
  if (al > 1) { ax /= al; ay /= al; }
  p.tx = ax; p.ty = ay;
  p.ramp = al ? Math.min(1, p.ramp + dt / RAMP) : 0;
  let thrust = THRUST * (0.3 + 0.7 * p.ramp) * (p.precise ? PRECISE_THRUST : 1);
  if (ax * p.vx + ay * p.vy < 0) thrust *= 1.6;
  p.vx += ax * thrust * dt; p.vy += ay * thrust * dt;
  const drag = Math.exp(-(p.anchored ? ANCHOR_DRAG : DRAG) * dt);
  p.vx *= drag; p.vy *= drag;
  if (p.anchored && Math.hypot(p.vx, p.vy) < 4) { p.vx = 0; p.vy = 0; }
  const cap = p.precise ? PRECISE_SPEED : MAX_SPEED;
  const sp = Math.hypot(p.vx, p.vy);
  if (sp > cap) { const k = Math.max(cap / sp, Math.exp(-4 * dt)); p.vx *= k; p.vy *= k; }
  p.x += p.vx * dt; p.y += p.vy * dt;
  collide(s, p);
  p.aim = Math.atan2(inp.aimY - p.y, inp.aimX - p.x);
  p.firing = !!inp.fire;

  // Turning accelerates the longer Q/E is held, so taps stay fine.
  s.sel = -1;
  let bestD = MIRROR_RANGE;
  s.rotors.forEach((m, i) => {
    const d = Math.hypot(m.x - p.x, m.y - p.y);
    if (d < bestD) { bestD = d; s.sel = i; }
  });
  s.rotTick = 0;
  if (s.sel >= 0) {
    let d = 0;
    if (inp.rot) {
      s.rotHold += dt;
      const k = Math.min(1, s.rotHold / 0.9);
      d += inp.rot * (0.18 + k * k * 1.5) * dt;
    } else s.rotHold = 0;
    if (inp.wheel) d += inp.wheel * Math.PI / 180;
    const r = s.rotors[s.sel];
    r.a += d;
    if (d && r.kind === 'glass') updateGlass(r);
    s.rotTick = Math.abs(d);
  } else s.rotHold = 0;

  s.beams.length = 0; s.hits.length = 0; s.scatters.length = 0; s.segs = 0;
  s.fogLit.fill(0);
  for (const r of s.receivers) { r.inc[0] = r.inc[1] = r.inc[2] = 0; }
  for (const e of s.emitters) {
    if (!e.on && s.recv[e.needs].lit) { e.on = true; s.events.push({ type: 'emitter', x: e.x, y: e.y }); }
    if (e.on) trace(s, e.x, e.y, Math.cos(e.a), Math.sin(e.a), e.mask, 1, e.pol, 0, 0, null);
  }
  if (p.firing) trace(s, p.x, p.y, Math.cos(p.aim), Math.sin(p.aim), 7, 1, null, 0, 0, null);

  // A receiver needs exactly its colour at or above its minimum intensity.
  // Most latch once lit; "hold" receivers only count while light is on them.
  for (const r of s.receivers) {
    r.incoming = (r.inc[0] >= PRESENT ? 1 : 0) | (r.inc[1] >= PRESENT ? 2 : 0) | (r.inc[2] >= PRESENT ? 4 : 0);
    let ok = r.incoming === r.need;
    if (ok) for (let k = 0; k < 3; k++) if ((r.need & (1 << k)) && r.inc[k] < r.min) ok = false;
    r.dim = r.incoming === r.need && !ok;
    if (r.lit && !r.hold) continue;
    if (ok) r.charge = Math.min(1, r.charge + dt / CHARGE_TIME);
    else r.charge = Math.max(0, r.charge - dt * (r.hold ? 1.2 : 1.6));
    if (!r.lit && r.charge >= 1) { r.lit = true; s.events.push({ type: 'receiver', x: r.x, y: r.y, mask: r.need }); }
    else if (r.lit && r.hold && r.charge < 0.6) r.lit = false;
  }

  s.gates.forEach((g, i) => {
    if (!g.open && g.needs.every(id => s.recv[id].lit)) { g.open = true; s.events.push({ type: 'gate', gate: i }); }
    if (g.open && g.t < 1) g.t = Math.min(1, g.t + dt / 0.9);
  });

  for (const c of s.shards) {
    if (!c.got && Math.hypot(c.x - p.x, c.y - p.y) < 24) { c.got = true; s.events.push({ type: 'shard', x: c.x, y: c.y }); }
  }

  const po = s.portal;
  if (!po.active && s.gates[po.gate].open) { po.active = true; s.events.push({ type: 'portal' }); }
  if (po.active && !s.won && Math.hypot(po.x - p.x, po.y - p.y) < 30) { s.won = true; s.events.push({ type: 'win' }); }
}

// Checkpoints are plain JSON. Hold receivers are left out on purpose: they only
// count while light is on them.

function packBits(arr) {
  const bytes = new Uint8Array(Math.ceil(arr.length / 8));
  for (let i = 0; i < arr.length; i++) if (arr[i]) bytes[i >> 3] |= 1 << (i & 7);
  let str = '';
  for (const b of bytes) str += String.fromCharCode(b);
  return btoa(str);
}
function unpackBits(b64, out) {
  const str = atob(b64);
  for (let i = 0; i < out.length; i++) out[i] = (str.charCodeAt(i >> 3) >> (i & 7)) & 1;
}

export function snapshot(s, spawn) {
  return {
    v: 1,
    time: s.time,
    spawn: spawn || [s.player.x, s.player.y],
    lit: s.receivers.filter(r => r.lit && !r.hold).map(r => r.id),
    gates: s.gates.map(g => g.open),
    emitters: s.emitters.map(e => e.on),
    rotors: Object.fromEntries(s.rotors.map(r => [r.id, +r.a.toFixed(6)])),
    shards: s.shards.filter(c => c.got).map(c => c.id),
    explored: packBits(s.explored),
  };
}

export function restore(world, snap) {
  const s = createState(world);
  if (!snap || snap.v !== 1) return s;
  s.time = snap.time || 0;
  for (const id of snap.lit || []) { const r = s.recv[id]; if (r && !r.hold) { r.lit = true; r.charge = 1; } }
  (snap.gates || []).forEach((open, i) => { if (open && s.gates[i]) { s.gates[i].open = true; s.gates[i].t = 1; } });
  (snap.emitters || []).forEach((on, i) => { if (on && s.emitters[i]) s.emitters[i].on = true; });
  for (const r of s.rotors) {
    const a = snap.rotors && snap.rotors[r.id];
    if (typeof a === 'number') { r.a = a; if (r.kind === 'glass') updateGlass(r); }
  }
  const got = new Set(snap.shards || []);
  for (const c of s.shards) if (got.has(c.id)) c.got = true;
  if (snap.explored) unpackBits(snap.explored, s.explored);
  if (snap.spawn) { s.player.x = snap.spawn[0]; s.player.y = snap.spawn[1]; }
  s.portal.active = s.gates[s.portal.gate].open;
  return s;
}
