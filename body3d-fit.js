// 3D-тіло: підгонка заготовки MakeHuman (CC0) під мірки. Усе рахується на пристрої, мірки нікуди не йдуть.
// Одиниця заготовки — дециметр; мірки — сантиметри.
export function parseBody(ab) {
  const hl = new DataView(ab).getUint32(0, true);
  const H = JSON.parse(new TextDecoder().decode(new Uint8Array(ab, 4, hl)));
  const o = 4 + hl;
  const A = (T, [p, n]) => new T(ab, o + p, n);
  const B = { n: H.n, nj: H.nj, sets: H.sets, bones: H.bones, pos: A(Float32Array, H.pos), bi: A(Uint8Array, H.bi), bw: A(Uint8Array, H.bw), q: {}, t: {} };
  for (const k in H.q) B.q[k] = A(Uint16Array, H.q[k]);
  for (const k in H.t) B.t[k] = { i: A(Uint16Array, H.t[k].i), d: A(Int16Array, H.t[k].d), Q: H.Q };
  if (H.uvv) { B.uvv = A(Uint16Array, H.uvv); B.uv = A(Float32Array, H.uv); B.uvq = A(Uint16Array, H.uvq); }
  const q = B.q.body, seen = new Set(), E = [];
  for (let i = 0; i < q.length; i += 4) for (let j = 0; j < 4; j++) {
    const a = q[i + j], b = q[i + ((j + 1) % 4)], key = a < b ? a * 65536 + b : b * 65536 + a;
    if (!seen.has(key)) { seen.add(key); E.push(a, b); }
  }
  B.edges = Uint16Array.from(E);
  B.bone = Object.fromEntries(B.bones.map((b, i) => [b.n, i]));
  // до якої частини належить точка: 0 тулуб, 1 ліва рука, 2 права, 3 ліва нога, 4 права, 5 голова/шия
  B.part = new Uint8Array(B.n);
  const kind = B.bones.map(({ n }) => /^(upperarm|lowerarm|wrist|finger)/.test(n) ? (n.endsWith('.L') ? 1 : 2) : /^(upperleg|lowerleg|foot)/.test(n) ? (n.endsWith('.L') ? 3 : 4) : /^(head|neck)/.test(n) ? 5 : 0);
  for (let i = 0; i < B.n; i++) { const s = [0, 0, 0, 0, 0, 0]; for (let j = 0; j < 4; j++) s[kind[B.bi[i * 4 + j]]] += B.bw[i * 4 + j]; B.part[i] = s.indexOf(Math.max(...s)); }
  return B;
}
export function add(P, t, k) {
  if (!k) return;
  const { i, d } = t, f = k * t.Q;
  for (let n = 0; n < i.length; n++) { const v = i[n] * 3; P[v] += d[n * 3] * f; P[v + 1] += d[n * 3 + 1] * f; P[v + 2] += d[n * 3 + 2] * f; }
}
const clamp = (x, a, b) => Math.min(b, Math.max(a, x));
function hullLen(p) {
  if (p.length < 3) return 0;
  p.sort((a, b) => a[0] - b[0] || a[1] - b[1]);
  const cr = (o, a, b) => (a[0] - o[0]) * (b[1] - o[1]) - (a[1] - o[1]) * (b[0] - o[0]);
  const half = (l) => { const h = []; for (const x of l) { while (h.length > 1 && cr(h[h.length - 2], h[h.length - 1], x) <= 0) h.pop(); h.push(x); } h.pop(); return h; };
  const h = [...half(p), ...half(p.reverse())];
  let s = 0; h.forEach((a, i) => { const b = h[(i + 1) % h.length]; s += Math.hypot(a[0] - b[0], a[1] - b[1]); });
  return s;
}
// обхват як стрічкою: переріз площиною (точка c, напрям n) і довжина опуклого контуру
function girth(B, P, c, n, parts) {
  const l = Math.hypot(...n); n = n.map((x) => x / l);
  const u = Math.abs(n[1]) > 0.9 ? [1, 0, 0] : [0, 1, 0];
  let a = [u[1] * n[2] - u[2] * n[1], u[2] * n[0] - u[0] * n[2], u[0] * n[1] - u[1] * n[0]]; const la = Math.hypot(...a); a = a.map((x) => x / la);
  const b = [n[1] * a[2] - n[2] * a[1], n[2] * a[0] - n[0] * a[2], n[0] * a[1] - n[1] * a[0]];
  const E = B.edges, pts = [];
  for (let e = 0; e < E.length; e += 2) {
    const i = E[e], j = E[e + 1];
    if (!parts.includes(B.part[i]) || !parts.includes(B.part[j])) continue;
    const di = (P[i * 3] - c[0]) * n[0] + (P[i * 3 + 1] - c[1]) * n[1] + (P[i * 3 + 2] - c[2]) * n[2];
    const dj = (P[j * 3] - c[0]) * n[0] + (P[j * 3 + 1] - c[1]) * n[1] + (P[j * 3 + 2] - c[2]) * n[2];
    if ((di > 0) === (dj > 0)) continue;
    const t = di / (di - dj), v = [0, 1, 2].map((k) => P[i * 3 + k] + (P[j * 3 + k] - P[i * 3 + k]) * t - c[k]);
    pts.push([v[0] * a[0] + v[1] * a[1] + v[2] * a[2], v[0] * b[0] + v[1] * b[1] + v[2] * b[2]]);
  }
  return hullLen(pts);
}
export function volume(B, P) {
  const q = B.q.body; let s = 0;
  const tri = (a, b, c) => { a *= 3; b *= 3; c *= 3; s += P[a] * (P[b + 1] * P[c + 2] - P[b + 2] * P[c + 1]) + P[a + 1] * (P[b + 2] * P[c] - P[b] * P[c + 2]) + P[a + 2] * (P[b] * P[c + 1] - P[b + 1] * P[c]); };
  for (let i = 0; i < q.length; i += 4) { tri(q[i], q[i + 1], q[i + 2]); tri(q[i], q[i + 2], q[i + 3]); }
  return Math.abs(s / 6);
}
export const joint = (B, P, bone, end = 'h') => { const v = (B.n + B.bones[B.bone[bone]][end]) * 3; return [P[v], P[v + 1], P[v + 2]]; };
const dist = (a, b) => Math.hypot(a[0] - b[0], a[1] - b[1], a[2] - b[2]);

// Виміряти модель так само, як людину. k — см на одиницю заготовки.
export function landmarks(B, P) {
  const [b0, bn] = B.sets.body; let lo = 1e9, hi = -1e9, cr = 1e9, chest = [0, -1e9];
  const mid = joint(B, P, 'upperleg01.L')[1];
  const sh = joint(B, P, 'upperarm01.L')[1];
  for (let i = b0; i < b0 + bn; i++) {
    const x = P[i * 3], y = P[i * 3 + 1], z = P[i * 3 + 2];
    if (y < lo) lo = y; if (y > hi) hi = y;
    if (Math.abs(x) < 0.06 && y < mid + 1 && y < cr && B.part[i] !== 5) cr = y;
    if (B.part[i] === 0 && Math.abs(x) > 0.5 && y > sh - 2.6 && y < sh - 0.6 && z > chest[1]) chest = [y, z];
  }
  return { lo, hi, crotch: cr, chestY: chest[0], shY: sh, hipY: mid };
}
export function measure(B, P, o = {}) {
  const L = landmarks(B, P), k = o.k || 10, up = [0, 1, 0], J = (n, e) => joint(B, P, n, e);
  const ua = J('upperarm01.L'), el = J('lowerarm01.L'), wr = J('wrist.L'), kn = J('lowerleg01.L'), an = J('foot.L');
  const lerp = (a, b, t) => a.map((x, i) => x + (b[i] - x) * t), dir = (a, b) => b.map((x, i) => x - a[i]);
  let waistY = o.belt ? L.lo + o.belt / k : 0;
  const torso = [0, 3, 4];
  const G = {
    height: () => L.hi - L.lo,
    inseam: () => L.crotch - L.lo,
    chest: () => girth(B, P, [0, L.chestY, 0], up, [0]),
    waist: () => {
      if (waistY) return girth(B, P, [0, clamp(waistY, L.hipY + 0.35, L.chestY - 1), 0], up, torso);
      let m = 1e9; for (let y = L.hipY + 1; y < L.chestY - 1; y += 0.2) m = Math.min(m, girth(B, P, [0, y, 0], up, torso)); return m;
    },
    hips: () => { let m = 0; for (let y = L.crotch + 0.1; y < L.hipY + 0.8; y += 0.15) m = Math.max(m, girth(B, P, [0, y, 0], up, torso)); return m; },
    neck: () => { const a = J('neck01'), b = J('head'); let m = 1e9; for (const t of [0.35, 0.5, 0.65]) m = Math.min(m, girth(B, P, lerp(a, b, t), dir(a, b), [5])); return m; },
    biceps: () => { let m = 0; for (const t of [0.45, 0.55, 0.65]) m = Math.max(m, girth(B, P, lerp(ua, el, t), dir(ua, el), [1])); return m; },
    thigh: () => girth(B, P, [0, L.crotch - 0.25, 0], up, [3]),
    calf: () => { let m = 0; for (const t of [0.2, 0.3, 0.4]) m = Math.max(m, girth(B, P, lerp(kn, an, t), dir(kn, an), [3])); return m; },
    shoulders: () => 2 * ua[0] + 0.5,
    sleeve: () => dist(ua, el) + dist(el, wr) + 0.3,
    foot: () => { let a = 1e9, b = -1e9; for (let i = 0; i < B.sets.body[1]; i++) if (B.part[i] === 3 && P[i * 3 + 1] < L.lo + 0.7) { a = Math.min(a, P[i * 3 + 2]); b = Math.max(b, P[i * 3 + 2]); } return b - a; },
  };
  return { L, G: (n) => G[n]() * k };
}
// мірка → яким «важелем» її підганяти
const LEVER = { neck: 'neck-circ', biceps: 'upperarm-circ', chest: 'bust-circ', waist: 'waist-circ', hips: 'hips-circ', thigh: 'thigh-circ', calf: 'calf-circ' };
const M6 = (mu, we) => { const a = 1 - mu, w = we < 0.5 ? [1 - 2 * we, 2 * we, 0] : [0, 2 - 2 * we, 2 * we - 1]; return { m_average_min: a * w[0], m_average_average: a * w[1], m_average_max: a * w[2], m_max_min: mu * w[0], m_max_average: mu * w[1], m_max_max: mu * w[2] }; };

// want: {height, weight, inseam, outseam, chest, waist, hips, neck, biceps, thigh, calf, shoulders, sleeve, foot}, muscle 0..1
export function fitBody(B, want, muscle = 0.6) {
  want = { ...want }; const guess = [];
  // чого не поміряли — оцінюємо за іншими мірками (спортивна статура), решту добирає вага
  if (!want.hips && want.waist) { want.hips = Math.max(want.waist * 1.08, want.waist + 12); guess.push('hips'); }
  if (!want.biceps && want.chest && muscle > 0.5) { want.biceps = want.chest * 0.36; guess.push('biceps'); }
  const L = {}; let we = 0.45;
  const part = (key, v) => [B.t[key + (v < 0 ? '-' : '+')], Math.abs(v)];
  const put = (P, key, v) => { if (v) add(P, ...part(key, v)); };
  const make = () => {
    const P = Float32Array.from(B.pos), m = M6(muscle, we);
    for (const k in m) add(P, B.t[k], m[k]);
    for (const k in L) put(P, k, L[k]);
    return P;
  };
  let P = make(), k = 10;
  const scale = () => { const l = landmarks(B, P); k = want.height / (l.hi - l.lo); };
  const set = (key, v) => { const o = L[key] || 0; if (v === o) return; put(P, key, o < 0 ? 0 : 0); const [t0, a0] = part(key, o); if (a0) add(P, t0, -a0); L[key] = v; put(P, key, v); };
  const tune = (keys, f, target, lim) => {
    keys = [].concat(keys);
    for (let n = 0; n < 4; n++) {
      const x = L[keys[0]] || 0, y = f(), e = target - y;
      if (Math.abs(e) < 0.05) return;
      const h = e > 0 ? 0.15 : -0.15; keys.forEach((q) => set(q, x + h));
      const s = (f() - y) / h;
      keys.forEach((q) => set(q, clamp(x + clamp(Math.abs(s) > 0.05 ? e / s : 0, -1, 1), -lim, lim)));
    }
  };
  const M = (n) => measure(B, P, { k, belt: want.belt }).G(n);
  for (let it = 0; it < 7; it++) {
    scale();
    if (want.inseam) { tune(['upperleg-height', 'lowerleg-height'], () => { scale(); return M('inseam'); }, want.inseam, 2.2); scale(); }
    if (want.shoulders) tune('shoulder-dist', () => M('shoulders'), want.shoulders, 2.5);
    if (want.sleeve) tune(['upperarm-length', 'lowerarm-length'], () => M('sleeve'), want.sleeve, 2.2);
    for (const n of ['hips', 'thigh', 'calf', 'waist', 'chest', 'neck', 'biceps']) if (want[n]) tune(LEVER[n], () => M(n), want[n], 2.5);
    if (want.weight && it < 6) {
      const mass = () => volume(B, P) * (k / 10) ** 3;
      const a = mass(), w0 = we, e = want.weight - a;
      if (Math.abs(e) > 0.4) { we = clamp(w0 + (e > 0 ? 0.05 : -0.05), 0.05, 0.95); P = make(); scale(); const s = (mass() - a) / (we - w0 || 1); we = clamp(w0 + clamp(e / (s || 1), -0.15, 0.15) * 0.8, 0.1, 0.9); P = make(); }
    }
  }
  scale();
  // стопа: розтягуємо відносно п'яти
  if (want.foot) {
    const f = clamp(want.foot / M('foot'), 0.85, 1.2);
    for (const s of ['.L', '.R']) { const bi = B.bone['foot' + s], a = joint(B, P, 'foot' + s); for (let i = 0; i < B.n; i++) { let w = 0; for (let j = 0; j < 4; j++) if (B.bi[i * 4 + j] === bi) w += B.bw[i * 4 + j] / 255; if (w) { P[i * 3 + 2] = a[2] + (P[i * 3 + 2] - a[2]) * (1 + (f - 1) * w); P[i * 3] = a[0] + (P[i * 3] - a[0]) * (1 + (f - 1) * 0.5 * w); } } }
  }
  const got = {}; for (const n of ['height', 'inseam', 'chest', 'waist', 'hips', 'neck', 'biceps', 'thigh', 'calf', 'shoulders', 'sleeve', 'foot']) got[n] = Math.round(M(n) * 10) / 10;
  got.weight = Math.round(volume(B, P) * (k / 10) ** 3 * 10) / 10;
  // у метри, підошви на нулі
  const lo = landmarks(B, P).lo, R = new Float32Array(P.length);
  for (let i = 0; i < P.length; i += 3) { R[i] = P[i] * k / 100; R[i + 1] = (P[i + 1] - lo) * k / 100; R[i + 2] = P[i + 2] * k / 100; }
  return { pos: R, got, guess, levers: { ...L, weight: we, muscle } };
}

// Фігура з картинки: готові «важелі» форми, лише масштаб під зріст
export function shapeBody(B, shape, height) {
  const P = Float32Array.from(B.pos), m = M6(shape.muscle ?? 0.6, shape.weight ?? 0.5);
  for (const k in m) add(P, B.t[k], m[k]);
  for (const k in shape) { if (k === 'muscle' || k === 'weight') continue; const v = shape[k]; if (v && B.t[k + (v < 0 ? '-' : '+')]) add(P, B.t[k + (v < 0 ? '-' : '+')], Math.abs(v)); }
  const l = landmarks(B, P), k = height / (l.hi - l.lo), M = measure(B, P, { k }), got = {};
  for (const n of ['height', 'inseam', 'chest', 'waist', 'hips', 'neck', 'biceps', 'thigh', 'calf', 'shoulders', 'sleeve', 'foot']) got[n] = Math.round(M.G(n) * 10) / 10;
  got.weight = Math.round(volume(B, P) * (k / 10) ** 3 * 10) / 10;
  const R = new Float32Array(P.length);
  for (let i = 0; i < P.length; i += 3) { R[i] = P[i] * k / 100; R[i + 1] = (P[i + 1] - l.lo) * k / 100; R[i + 2] = P[i + 2] * k / 100; }
  return { pos: R, got, guess: [], levers: shape, shaped: true };
}
