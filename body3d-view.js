// 3D-тіло: поза, шкіра, волосся, показ. three.js вантажиться лише коли відкрито модель.
import * as THREE from 'https://esm.sh/three@0.169.0';
import { OrbitControls } from 'https://esm.sh/three@0.169.0/examples/jsm/controls/OrbitControls.js';
import { RoomEnvironment } from 'https://esm.sh/three@0.169.0/examples/jsm/environments/RoomEnvironment.js';
import { parseBody, fitBody, shapeBody, add, joint } from './body3d-fit.js';

let bodyP = null;
export const loadBody = () => (bodyP ||= (async () => {
  const r = await fetch(new URL('body3d.bin', import.meta.url)); if (!r.ok) throw new Error('Не вдалося завантажити 3D-модель');
  return parseBody(await new Response(r.body.pipeThrough(new DecompressionStream('gzip'))).arrayBuffer());
})().catch((e) => { bodyP = null; throw e; }));

const V3 = THREE.Vector3, rot = (ax, a) => new THREE.Quaternion().setFromAxisAngle(ax.clone().normalize(), a);
// Природна стійка: руки вздовж тіла, лікті й пальці трохи зігнуті
function pose(B, P) {
  const J = (n, e) => new V3(...joint(B, P, n, e)), R = {};
  const X = new V3(1, 0, 0), Z = new V3(0, 0, 1);
  for (const s of ['.L', '.R']) {
    const g = s === '.L' ? 1 : -1, ua = J('upperarm01' + s), el = J('lowerarm01' + s), wr = J('wrist' + s);
    const d = el.clone().sub(ua).normalize(), want = new V3(g * Math.sin(0.36), -Math.cos(0.36), -0.02).normalize();
    const full = new THREE.Quaternion().setFromUnitVectors(d, want), part = (t) => new THREE.Quaternion().slerp(full, t);
    R['shoulder01' + s] = part(0.22); R['upperarm01' + s] = part(0.78);
    const fd = wr.clone().sub(el).normalize();
    const total = R['shoulder01' + s].clone().premultiply(new THREE.Quaternion()); total.copy(part(1));
    const fNow = fd.clone().applyQuaternion(total), fWant = new V3(g * 0.2, -1, 0.12).normalize();
    const twist = rot(fWant, g * -0.55);
    const q = new THREE.Quaternion().setFromUnitVectors(fNow, fWant);
    R['lowerarm01' + s] = { world: twist.clone().multiply(q) };
    const i1 = J('finger2-1' + s), p1 = J('finger5-1' + s), m1 = J('finger3-1' + s);
    const palm = m1.clone().sub(wr).normalize(), across = p1.clone().sub(i1).normalize();
    for (let f = 1; f <= 5; f++) for (let j = 1; j <= 3; j++) R[`finger${f}-${j}${s}`] = f === 1 ? rot(across.clone().cross(palm), 0) : rot(across, -g * g * (j === 1 ? 0.22 : 0.3) * (1 + (f - 2) * 0.1) * (g));
    // пальці разом, а не віялом
    for (const f of [2, 4, 5]) { const fdv = J(`finger${f}-3${s}`).sub(J(`finger${f}-1${s}`)).normalize(), md = J('finger3-3' + s).sub(m1).normalize(); R[`finger${f}-1${s}`].multiply(new THREE.Quaternion().slerp(new THREE.Quaternion().setFromUnitVectors(fdv, md), 0.75)); }
    const hp = J('upperleg01' + s), an = J('foot' + s), ld = an.clone().sub(hp).normalize();
    const lw = new V3(g * 0.055, -1, ld.z / -ld.y).normalize(), lq = new THREE.Quaternion().setFromUnitVectors(ld, lw);
    R['upperleg01' + s] = lq; R['foot' + s] = lq.clone().invert();
  }
  const G = [], Q = [];
  B.bones.forEach((b, i) => {
    const pq = b.p < 0 ? new THREE.Quaternion() : Q[b.p], pm = b.p < 0 ? new THREE.Matrix4() : G[b.p];
    let r = R[b.n] || new THREE.Quaternion();
    if (r.world) r = pq.clone().invert().multiply(r.world).multiply(pq);
    const v = (B.n + b.h) * 3, h = new V3(P[v], P[v + 1], P[v + 2]);
    G[i] = pm.clone().multiply(new THREE.Matrix4().makeTranslation(h.x, h.y, h.z)).multiply(new THREE.Matrix4().makeRotationFromQuaternion(r)).multiply(new THREE.Matrix4().makeTranslation(-h.x, -h.y, -h.z));
    Q[i] = pq.clone().multiply(r);
  });
  const O = new Float32Array(B.n * 3);
  const JJ = B.bones.map((b, i) => { const v = (B.n + b.h) * 3; return new V3(P[v], P[v + 1], P[v + 2]).applyMatrix4(G[i]); });
  for (let i = 0; i < B.n; i++) {
    const x = P[i * 3], y = P[i * 3 + 1], z = P[i * 3 + 2];
    for (let j = 0; j < 4; j++) {
      const w = B.bw[i * 4 + j] / 255; if (!w) continue; const e = G[B.bi[i * 4 + j]].elements;
      O[i * 3] += w * (e[0] * x + e[4] * y + e[8] * z + e[12]); O[i * 3 + 1] += w * (e[1] * x + e[5] * y + e[9] * z + e[13]); O[i * 3 + 2] += w * (e[2] * x + e[6] * y + e[10] * z + e[14]);
    }
  }
  let lo = 1e9; for (let i = 1; i < B.sets.body[1] * 3; i += 3) lo = Math.min(lo, O[i]);
  for (let i = 1; i < O.length; i += 3) O[i] -= lo;
  O.joints = Object.fromEntries(B.bones.map((b, i) => [b.n, [JJ[i].x, JJ[i].y - lo, JJ[i].z]]));
  return O;
}
const tris = (q, keep) => { const t = []; for (let i = 0; i < q.length; i += 4) if (!keep || keep(q[i], q[i + 1], q[i + 2], q[i + 3])) t.push(q[i], q[i + 1], q[i + 2], q[i], q[i + 2], q[i + 3]); return t; };

const NOISE = `
float h3(vec3 p){p=fract(p*.3183099+.1);p*=17.;return fract(p.x*p.y*p.z*(p.x+p.y+p.z));}
float n3(vec3 x){vec3 i=floor(x),f=fract(x);f=f*f*(3.-2.*f);return mix(mix(mix(h3(i),h3(i+vec3(1,0,0)),f.x),mix(h3(i+vec3(0,1,0)),h3(i+vec3(1,1,0)),f.x),f.y),mix(mix(h3(i+vec3(0,0,1)),h3(i+vec3(1,0,1)),f.x),mix(h3(i+vec3(0,1,1)),h3(i+vec3(1,1,1)),f.x),f.y),f.z);}
`;
function patch(mat, color, uniforms = {}, vert = '') {
  mat.onBeforeCompile = (s) => {
    Object.assign(s.uniforms, uniforms);
    s.vertexShader = 'attribute vec3 rp; varying vec3 vR;\n' + s.vertexShader.replace('#include <begin_vertex>', '#include <begin_vertex>\n vR=rp;' + vert);
    s.fragmentShader = 'varying vec3 vR;\n' + NOISE + Object.keys(uniforms).map((k) => `uniform ${uniforms[k].value?.isColor ? 'vec3' : 'float'} ${k};\n`).join('') + s.fragmentShader.replace('#include <color_fragment>', '#include <color_fragment>\n' + color);
  };
  mat.customProgramCacheKey = () => color + vert;
  return mat;
}

export async function showBody(box, want, opt = {}) {
  const B = await loadBody();
  const O = { skin: '#d9a789', hair: '#2a1c14', eyes: '#5b4632', muscle: 1, ...opt };
  const rp = Float32Array.from(B.pos); add(rp, B.t.m_average_average, 1);
  const rpV = rp.slice(0, B.n * 3);
  const eye = B.sets['helper-l-eye'][0] * 3; let ex = 0, ey = 0, ez = 0; for (let i = 0; i < 72; i++) { ex += rp[eye + i * 3] / 72; ey += rp[eye + i * 3 + 1] / 72; ez += rp[eye + i * 3 + 2] / 72; }
  for (let i = 0; i < B.n; i++) { rpV[i * 3 + 1] -= ey; rpV[i * 3 + 2] -= ez; }   // нуль — між очима
  const renderer = new THREE.WebGLRenderer({ antialias: true, alpha: true, preserveDrawingBuffer: !!opt.shot });
  renderer.setPixelRatio(Math.min(devicePixelRatio || 1, 2)); renderer.toneMapping = THREE.ACESFilmicToneMapping; renderer.toneMappingExposure = 1.0;
  renderer.shadowMap.enabled = true; renderer.shadowMap.type = THREE.PCFSoftShadowMap;
  box.append(renderer.domElement); renderer.domElement.style.cssText = 'display:block;width:100%;height:100%;touch-action:none;outline:none';
  const scene = new THREE.Scene(), cam = new THREE.PerspectiveCamera(26, 1, 0.05, 30);
  const pm = new THREE.PMREMGenerator(renderer); scene.environment = pm.fromScene(new RoomEnvironment(), 0.04).texture; scene.environmentIntensity = 0.45;
  const key = new THREE.DirectionalLight('#fff1e2', 2.3); key.position.set(1.6, 3.2, 2.6); key.castShadow = true; key.shadow.mapSize.set(2048, 2048);
  Object.assign(key.shadow.camera, { left: -1.1, right: 1.1, top: 1.3, bottom: -1.3, near: 1, far: 8 }); key.shadow.bias = -0.0006; key.shadow.normalBias = 0.006; key.shadow.radius = 5; key.target.position.set(0, 0.95, 0);
  const rim = new THREE.DirectionalLight('#cfe0ff', 1.3); rim.position.set(-2.4, 2.4, -2.2); scene.add(key, key.target, rim);
  const floor = new THREE.Mesh(new THREE.CircleGeometry(1.2, 48), new THREE.ShadowMaterial({ opacity: 0.22 })); floor.rotation.x = -Math.PI / 2; floor.receiveShadow = true; scene.add(floor);
  const man = new THREE.Group(); scene.add(man);

  const U = { hairC: { value: new THREE.Color(O.hair) } };
  const skinMat = patch(new THREE.MeshPhysicalMaterial({ color: O.skin, roughness: 0.56, sheen: 0.35, sheenRoughness: 0.5, sheenColor: new THREE.Color('#ff9c7a') }), `
   vec3 p=vR; float ax=abs(p.x);
   float mott=n3(p*3.)*.5+n3(p*9.)*.3+n3(p*40.)*.2; diffuseColor.rgb*=mix(.93,1.05,mott);
   float face=step(-1.4,p.y)*step(-.2,p.z);
   float lips=1.-smoothstep(.75,1.1,length(vec2(ax/.34,(p.y+.875)/.1))); lips*=step(0.,p.z);
   diffuseColor.rgb=mix(diffuseColor.rgb,diffuseColor.rgb*vec3(.86,.56,.55),lips*.75);
   float cheek=(1.-smoothstep(.1,.45,length(vec2(ax-.42,p.y+.36))))*face; diffuseColor.rgb*=mix(vec3(1.),vec3(1.04,.9,.88),cheek*.6);
   float jaw=smoothstep(-.5,-.72,p.y-.25*smoothstep(.0,.75,ax))*smoothstep(-1.75,-1.35,p.y)*smoothstep(-1.1,-.75,p.z)*(1.-lips); jaw*=.75+.25*n3(p*60.);
   diffuseColor.rgb=mix(diffuseColor.rgb,diffuseColor.rgb*vec3(.72,.7,.72),jaw*.5);
   float bl=.2+.1*smoothstep(.1,.5,ax)-.16*smoothstep(.5,.75,ax); float bw=.062*(1.-.6*smoothstep(.35,.74,ax));
   float brow=(1.-smoothstep(bw*.6,bw*1.15,abs(p.y-bl)))*smoothstep(.1,.18,ax)*(1.-smoothstep(.66,.76,ax))*step(-.6,p.z);
   brow*=.55+.6*n3(vec3(ax*30.-p.y*30.,p.y*22.,p.z*8.)); diffuseColor.rgb=mix(diffuseColor.rgb,hairC*1.2,clamp(brow,0.,.92));
  `, { hairC: U.hairC });
  const geo = (idx, P) => { const g = new THREE.BufferGeometry(); g.setAttribute('position', new THREE.BufferAttribute(P, 3)); g.setAttribute('rp', new THREE.BufferAttribute(rpV, 3)); g.setIndex(idx); return g; };
  const smooth = (P, q) => { const g = new THREE.BufferGeometry(); g.setAttribute('position', new THREE.BufferAttribute(P, 3)); g.setIndex(tris(q)); g.computeVertexNormals(); return g.attributes.normal; };

  const r = (i, k) => rpV[i * 3 + k];
  const bodyIdx = tris(B.q.body);
  // волосся: багато тонких шарів-«ворсинок» над шкірою голови
  const hairM = new Float32Array(B.n);
  for (let i = 0; i < B.sets.body[1]; i++) {
    const x = Math.abs(r(i, 0)), y = r(i, 1), z = r(i, 2);
const sst = THREE.MathUtils.smoothstep, mix = (p, q, t) => p + (q - p) * t;
    let line = mix(0.2, 0.74, sst(z, -0.85, -0.3));                       // чоло → скроня
    line = mix(-0.2, line, sst(z, -0.98, -0.82));                          // бакенбард перед вухом
    line = mix(0.22, line, sst(z, -1.06, -0.98));                          // над вухом
    line = mix(-0.75, line, sst(z, -1.52, -1.32));                         // за вухом і потилиця
    if (B.part[i] === 5 && !(x > 0.9 && y < 0.2 && z > -1.5)) hairM[i] = THREE.MathUtils.clamp(0.5 + (y - line) * 1.6, 0.001, 1);
  }
  const hasHair = (...v) => v.every((i) => hairM[i] > 0) && v.some((i) => hairM[i] > 0.4);
  const hairIdx = O.hair ? tris(B.q.body, hasHair) : [];
  const LAY = 22, hairMats = [];
  for (let l = 0; l < LAY; l++) {
    const t = (l + 1) / LAY;
    hairMats.push(patch(new THREE.MeshStandardMaterial({ color: O.hair, roughness: 0.62, side: THREE.DoubleSide }), `
     vec3 q=vR; float a=atan(q.x,q.z+.5);
     vec3 s=vec3(q.x*26.,q.y*9.,q.z*7.)+n3(q*4.)*1.6; float st=n3(s)*.6+n3(s*2.3)*.4;
     float hh=smoothstep(.5,.72,vH+(n3(q*22.)-.5)*.09); if(hh<.02||st*hh<lt*.62+.02) discard;
     diffuseColor.rgb*=mix(.45,1.35,lt)*mix(.75,1.3,n3(s*1.4));`, { lt: { value: t } }, ''));
    const m = hairMats[l], o = m.onBeforeCompile;
    m.onBeforeCompile = (s) => { o(s); s.vertexShader = 'attribute float hm; varying float vH;\n' + s.vertexShader.replace('vR=rp;', 'vR=rp; vH=hm;'); s.fragmentShader = 'varying float vH;\n' + s.fragmentShader; };
    m.customProgramCacheKey = () => 'hair';
  }
  const eyeMat = patch(new THREE.MeshPhysicalMaterial({ color: '#fff', roughness: 0.12, clearcoat: 1, clearcoatRoughness: 0.05 }), `
    float d=length(vec2(abs(vR.x)-${ex.toFixed(4)},vR.y+.0)); float fr=step(0.05,vR.z);
    float ir=(1.-smoothstep(.058,.066,d))*fr; float pu=(1.-smoothstep(.022,.028,d))*fr;
    vec3 c=mix(vec3(.82,.78,.75),iris*mix(.6,1.5,smoothstep(.02,.06,d)),ir); diffuseColor.rgb=mix(c,vec3(.01),pu);`, { iris: { value: new THREE.Color(O.eyes) } });
  const shortsMat = patch(new THREE.MeshPhysicalMaterial({ color: '#1d2024', roughness: 0.85, sheen: 0.6, sheenColor: new THREE.Color('#8a94a5'), side: THREE.DoubleSide }), `
    if(vR.y<-10.2||vR.y>-6.35) discard; float sm=smoothstep(-6.66,-6.64,vR.y); diffuseColor.rgb*=mix(1.,1.9,sm);`, {});

  // справжня шкіра й голова людини (зберігаються лише на пристрої)
  let me = null;
  if (opt.me) {
    const by = (s) => Uint8Array.from(atob(s), (c) => c.charCodeAt(0)), m = opt.me;
    const T = async (s, srgb, flip) => { const u = URL.createObjectURL(new Blob([by(s)], { type: 'image/jpeg' })); try { const t = await new THREE.TextureLoader().loadAsync(u); t.flipY = flip; if (srgb) t.colorSpace = THREE.SRGBColorSpace; t.anisotropy = 8; return t; } finally { URL.revokeObjectURL(u); } };
    const [skin, map, nm] = await Promise.all([T(m.skin, 1, true), T(m.head, 1, false), T(m.nrm, 0, false)]);
    const P0 = Float32Array.from(new Int16Array(by(m.pos).buffer), (x) => x / 30000), hg = new THREE.BufferGeometry();
    hg.setAttribute('normal', new THREE.BufferAttribute(Float32Array.from(new Int8Array(by(m.nor).buffer), (x) => x / 127), 3));
    hg.setAttribute('uv', new THREE.BufferAttribute(Float32Array.from(new Uint16Array(by(m.uv).buffer), (x) => x / 65535), 2));
    hg.setIndex(new THREE.BufferAttribute(new Uint16Array(by(m.idx).buffer), 1));
    { // м'якші нормалі обличчя: світло не підкреслює дрібні нерівності моделі
      const nn = hg.attributes.normal.array, ix = hg.index.array, cnt = nn.length / 3, key = new Map(), id = new Int32Array(cnt);
      for (let i = 0; i < cnt; i++) { const k = `${Math.round(P0[i * 3] * 2000)},${Math.round(P0[i * 3 + 1] * 2000)},${Math.round(P0[i * 3 + 2] * 2000)}`; if (!key.has(k)) key.set(k, key.size); id[i] = key.get(k); }
      const nb = Array.from({ length: key.size }, () => new Set()); for (let t = 0; t < ix.length; t += 3) for (let a = 0; a < 3; a++) for (let b = 0; b < 3; b++) if (a !== b) nb[id[ix[t + a]]].add(id[ix[t + b]]);
      let N1 = new Float32Array(key.size * 3); for (let i = 0; i < cnt; i++) for (let k = 0; k < 3; k++) N1[id[i] * 3 + k] += nn[i * 3 + k];
      for (let it = 0; it < (m.smooth ?? 3); it++) { const N2 = new Float32Array(N1.length); for (let v = 0; v < nb.length; v++) { for (let k = 0; k < 3; k++) N2[v * 3 + k] = N1[v * 3 + k] * 2; for (const w of nb[v]) for (let k = 0; k < 3; k++) N2[v * 3 + k] += N1[w * 3 + k]; } N1 = N2; }
      for (let i = 0; i < cnt; i++) { const v = id[i], l = Math.hypot(N1[v * 3], N1[v * 3 + 1], N1[v * 3 + 2]) || 1; for (let k = 0; k < 3; k++) nn[i * 3 + k] = N1[v * 3 + k] / l; }
    }
    const hm = { geometry: hg };
    const hmat = new THREE.MeshPhysicalMaterial({ map, emissiveMap: map, emissive: new THREE.Color(1, 1, 1), emissiveIntensity: 0.45, color: new THREE.Color(1, 1, 1), normalMap: nm, roughness: 0.7, side: THREE.DoubleSide, transparent: true });
    hmat.normalScale.set(0.6, 0.6);
    hmat.onBeforeCompile = (s) => {
      s.vertexShader = 'attribute float hy; varying float vHy;\n' + s.vertexShader.replace('#include <begin_vertex>', '#include <begin_vertex>\n vHy=hy;');
      s.fragmentShader = 'varying float vHy;\n' + s.fragmentShader.replace('#include <map_fragment>', '#include <map_fragment>\n if(vHy<-.71) discard; diffuseColor.rgb*=mix(.55,1.,1.-smoothstep(-.66,-.46,vHy)); diffuseColor.a*=smoothstep(-.71,-.63,vHy); float dk=1.-smoothstep(.02,.2,dot(diffuseColor.rgb,vec3(.33)));')
        .replace('#include <roughnessmap_fragment>', '#include <roughnessmap_fragment>\n roughnessFactor=mix(roughnessFactor,.78,dk);')
        .replace('#include <emissivemap_fragment>', '#include <emissivemap_fragment>\n totalEmissiveRadiance*=smoothstep(-.66,-.46,vHy);');
    };
    const skinPhoto = new THREE.MeshPhysicalMaterial({ map: skin, roughness: 0.58, sheen: 0.25, sheenRoughness: 0.5, sheenColor: new THREE.Color('#ff9c7a') });
    me = { hm, P0, hmat, skinPhoto };
  }
  // голова: розмір за зростом, шия сходиться з тілом
  function headGeo(P, N) {
    const { hm, P0 } = me, s = want.height / 192 * 0.172, e0 = B.sets['helper-l-eye'][0], e1 = B.sets['helper-r-eye'][0];
    let ey = 0, ez = 0; for (let i = 0; i < 72; i++) { ey += (P[(e0 + i) * 3 + 1] + P[(e1 + i) * 3 + 1]) / 144; ez += (P[(e0 + i) * 3 + 2] + P[(e1 + i) * 3 + 2]) / 144; }
    const O = new Float32Array(P0.length), oy = ey - 0.115 * s, yCut = oy - 0.8 * s;
    // кільця шиї тіла за кутом
    const ring = (y) => { const pts = []; for (let e = 0; e < B.edges.length; e += 2) { const i = B.edges[e], j = B.edges[e + 1]; if (B.part[i] !== 5 && B.part[j] !== 5 && Math.abs(P[i * 3]) > 0.12) continue; const a = P[i * 3 + 1] - y, b = P[j * 3 + 1] - y; if ((a > 0) === (b > 0)) continue; const t = a / (a - b); pts.push([P[i * 3] + (P[j * 3] - P[i * 3]) * t, P[i * 3 + 2] + (P[j * 3 + 2] - P[i * 3 + 2]) * t]); } return pts; };
    const R = ring(yCut + 0.13 * s), cz = (Math.min(...R.map((p) => p[1])) + Math.max(...R.map((p) => p[1]))) / 2;
    const nb = 72, bodyR = new Float32Array(nb), headR = new Float32Array(nb);
    const g0 = []; for (let i = 0; i < P0.length; i += 3) if (Math.abs(P0[i + 1] + 0.5) < 0.03 && P0[i + 2] < 0.06 && Math.abs(P0[i]) < 0.36) g0.push([P0[i], P0[i + 2]]);
    const gz = (Math.min(...g0.map((p) => p[1])) + Math.max(...g0.map((p) => p[1]))) / 2, oz = cz - gz * s;
    const bin = (a) => ((Math.round((a / (2 * Math.PI)) * nb) % nb) + nb) % nb;
    for (const [x, z] of R) { const k = bin(Math.atan2(x, z - cz)); bodyR[k] = Math.max(bodyR[k], Math.hypot(x, z - cz)); }
    for (const [x, z] of g0) { const k = bin(Math.atan2(x, z - gz)); headR[k] = Math.max(headR[k], Math.hypot(x, z - gz) * s); }
    const fill = (a) => { const b = a.slice(); for (let k = 0; k < nb; k++) { if (a[k]) continue; let i = 1; while (!a[(k + i) % nb] && i < nb) i++; let j = 1; while (!a[(k - j + nb) % nb] && j < nb) j++; b[k] = (a[(k + i) % nb] * j + a[(k - j + nb) % nb] * i) / (i + j); } return b.map((_, k) => (b[(k + nb - 1) % nb] + b[k] * 2 + b[(k + 1) % nb]) / 4); };
    const at = (T, a) => { let t = (a / (2 * Math.PI)) * nb; t = ((t % nb) + nb) % nb; const i = Math.floor(t), f = t - i; return T[i % nb] * (1 - f) + T[(i + 1) % nb] * f; };
    const hr = fill(headR), br = hr.map((r) => r * 1.02);
    for (let i = 0; i < P0.length; i += 3) {
      const y = P0[i + 1]; let x = P0[i] * s, z = (P0[i + 2] - gz) * s;
      const chin = P0[i + 2] > 0.2 ? THREE.MathUtils.smoothstep(-y, 0.62, 0.72) : THREE.MathUtils.smoothstep(-y, 0.35, 0.72);
      if (chin > 0) { const a = Math.atan2(x, z), t = at(br, a) * 1.008 + 0.0005, r0 = Math.hypot(x, z), f = y < -0.6 ? t / Math.max(r0, 1e-4) : t / at(hr, a); const q = 1 + (THREE.MathUtils.clamp(f, 0.25, 1.5) - 1) * chin; x *= q; z *= q; }
      if (y < -0.42 && P0[i + 2] < 0.14) { const r1 = Math.hypot(x, z), cap = at(br, Math.atan2(x, z)) * (1.006 + 0.12 * THREE.MathUtils.smoothstep(y, -0.56, -0.42)); if (r1 > cap) { x *= cap / r1; z *= cap / r1; } }
      O[i] = x; O[i + 1] = oy + y * s; O[i + 2] = z + cz;
    }
    const g = new THREE.BufferGeometry(); g.setAttribute('position', new THREE.BufferAttribute(O, 3)); g.setAttribute('normal', hm.geometry.attributes.normal); g.setAttribute('uv', hm.geometry.attributes.uv);
    const hy = new Float32Array(P0.length / 3); for (let i = 0; i < hy.length; i++) hy[i] = P0[i * 3 + 1]; g.setAttribute('hy', new THREE.BufferAttribute(hy, 1)); const ix = hm.geometry.index.array, keep = []; for (let i = 0; i < ix.length; i += 3) if (Math.max(hy[ix[i]], hy[ix[i + 1]], hy[ix[i + 2]]) > -0.715) keep.push(ix[i], ix[i + 1], ix[i + 2]); g.setIndex(keep);
    { const c = new THREE.BufferGeometry(); c.setAttribute('position', g.attributes.position); c.setIndex(hm.geometry.index); c.computeVertexNormals(); const a = hm.geometry.attributes.normal.array.slice(), b = c.attributes.normal.array; for (let i = 0; i < hy.length; i++) { const w = P0[i * 3 + 2] < 0.14 ? THREE.MathUtils.smoothstep(-hy[i], 0.5, 0.62) : 0; if (w) { const px = O[i * 3], pz = O[i * 3 + 2] - cz, l = Math.hypot(px, pz) || 1; a[i * 3] = a[i * 3] * (1 - w) + (px / l) * w; a[i * 3 + 1] *= 1 - w; a[i * 3 + 2] = a[i * 3 + 2] * (1 - w) + (pz / l) * w; } } g.setAttribute('normal', new THREE.BufferAttribute(a, 3)); }
    return { g, yCut, s, oy, rad: (x, z) => at(br, Math.atan2(x, z - cz)), cz };
  }
  let result;
  const meshes = [];
  // ---------- Одяг: оболонка поверх тіла ----------
  let cur = null, bodyMesh = null, bodyFull = null, shorts = null, wearing = [];
  const clothes = new THREE.Group(); man.add(clothes);
  const adj = (() => { const a = Array.from({ length: B.n }, () => new Set()); const q = B.q.body; for (let i = 0; i < q.length; i += 4) for (let j = 0; j < 4; j++) { const x = q[i + j], y = q[i + (j + 1) % 4]; a[x].add(y); a[y].add(x); } return a.map((s) => Uint16Array.from(s)); })();
  const FAB = {
    denim: { r: 0.88, c: `float tw=sin((vR.x*1.0+vR.y*1.0+vR.z)*140.)*.5+.5; diffuseColor.rgb*=mix(.96,1.03,tw); diffuseColor.rgb=mix(diffuseColor.rgb,diffuseColor.rgb*1.35+.05,smoothstep(.35,.9,n3(vR*vec3(3.,1.2,3.)))*.35*step(.0,vR.z));` },
    knit: { r: 0.95, sh: 0.8, c: `float rb=sin(vR.x*95.+vR.z*95.)*.5+.5; diffuseColor.rgb*=mix(.86,1.05,rb)*mix(.94,1.04,n3(vR*30.));` },
    cotton: { r: 0.9, sh: 0.4, c: `diffuseColor.rgb*=mix(.95,1.04,n3(vR*45.));` },
    leather: { r: 0.42, cc: 0.35, c: `diffuseColor.rgb*=mix(.9,1.05,n3(vR*20.));` },
    puffer: { r: 0.5, cc: 0.25, c: `float qb=abs(fract(vR.y*1.15)-.5)*2.; diffuseColor.rgb*=mix(.62,1.05,smoothstep(.0,.35,qb));` },
    nylon: { r: 0.55, cc: 0.15, c: `diffuseColor.rgb*=mix(.94,1.04,n3(vR*25.));` },
    shoe: { r: 0.6, cc: 0.2, c: `diffuseColor.rgb=mix(diffuseColor.rgb,sole,1.-smoothstep(.006,.011,vY)); diffuseColor.rgb*=mix(.95,1.03,n3(vR*30.));` },
  };
  function clothMat(c) {
    const f = FAB[c.fabric] || FAB.cotton, m = new THREE.MeshPhysicalMaterial({ color: c.color || '#777', roughness: f.r, sheen: f.sh || 0, sheenRoughness: 0.6, sheenColor: new THREE.Color(c.color || '#777').lerp(new THREE.Color('#fff'), 0.3), clearcoat: f.cc || 0, clearcoatRoughness: 0.5, side: THREE.DoubleSide });
    const U = { sole: { value: new THREE.Color(c.sole || '#f2f2ee') } };
    patch(m, f.c, U, '');
    const o = m.onBeforeCompile;
    m.onBeforeCompile = (s) => { o(s); s.vertexShader = 'attribute float gy; varying float vY;\n' + s.vertexShader.replace('vR=rp;', 'vR=rp; vY=gy;'); s.fragmentShader = 'varying float vY;\n' + s.fragmentShader; };
    m.customProgramCacheKey = () => 'cl' + c.fabric;
    return m;
  }
  function dress(list) {
    wearing = list || [];
    clothes.children.splice(0).forEach((o) => { o.geometry.dispose(); o.material.dispose(); });
    if (!cur) return {};
    const { P, N } = cur, J = P.joints, n = B.sets.body[1], Y = (i) => P[i * 3 + 1];
    const jy = (k) => J[k][1], hipY = jy('upperleg01.L'), kneeY = jy('lowerleg01.L'), ankY = jy('foot.L'), neckY = jy('neck01');
    let crY = 9; for (let i = 0; i < n; i++) if (Math.abs(P[i * 3]) < 0.006 && B.part[i] !== 5 && Y(i) > kneeY && Y(i) < hipY) crY = Math.min(crY, Y(i));
    // довжина по руці від плеча
    const armT = new Float32Array(n);
    for (const [pt, s] of [[1, '.L'], [2, '.R']]) {
      const a = new V3(...J['upperarm01' + s]), b = new V3(...J['lowerarm01' + s]), c = new V3(...J['wrist' + s]), ab = b.clone().sub(a), bc = c.clone().sub(b), lab = ab.length();
      for (let i = 0; i < n; i++) { if (B.part[i] !== pt) continue; const p = new V3(P[i * 3], P[i * 3 + 1], P[i * 3 + 2]), t1 = p.clone().sub(a).dot(ab) / lab; armT[i] = t1 < lab ? t1 : lab + p.clone().sub(b).dot(bc) / bc.length(); }
    }
    const wristT = (() => { const a = new V3(...J['upperarm01.L']), b = new V3(...J['lowerarm01.L']), c = new V3(...J['wrist.L']); return a.distanceTo(b) + b.distanceTo(c); })();
    const cover = new Uint8Array(n), info = {};
    const LAYER = { base: 0, mid: 0.007, outer: 0.014, bottom: 0, shoes: 0 };
    const order = ['bottom', 'shoes', 'base', 'mid', 'outer'];
    const sorted = [...wearing].sort((a, b) => order.indexOf(a.zone) - order.indexOf(b.zone));
    let lift = 0;
    for (const c of sorted) {
      const loose = c.fit === 'loose' ? 1 : 0, tight = c.fit === 'tight' ? 1 : c.fit === 'slim' ? 0.5 : 0;
      const inR = new Uint8Array(n), off = new Float32Array(n);
      let base = { tee: 0.006, long: 0.006, shirt: 0.008, thermal: 0.0025, hoodie: 0.013, sweater: 0.011, jacket: 0.02, coat: 0.022, pants: 0.007, shorts: 0.008, shoes: 0.008 }[c.kind] || 0.008;
      if (c.fabric === 'puffer') base += 0.016;
      base = tight ? Math.min(base, 0.0035 + base * 0.2 * (1 - tight)) : base + loose * (c.zone === 'bottom' ? 0.02 : 0.024);
      if (c.zone === 'shoes') {
        for (let i = 0; i < n; i++) if ((B.part[i] === 3 || B.part[i] === 4) && Y(i) < ankY + (c.high ? 0.09 : 0.03)) { inR[i] = 1; off[i] = base; }
        lift = 0.012;
      } else if (c.zone === 'bottom') {
        const top = c.waist || hipY + 0.075;
        let hem;
        if (c.kind === 'shorts') hem = kneeY + (c.len === 'short' ? 0.14 : c.len === 'long' ? -0.02 : 0.06);
        else if (c.inseam) { hem = crY - c.inseam / 100; info.pants = { hemCm: Math.round((hem - ankY) * 100), stack: hem < ankY - 0.02 }; }
        else { hem = ankY + (c.short ? 0.05 : 0.004); info.pants = { guess: true, hemCm: Math.round((hem - ankY) * 100) }; }
        hem = Math.max(hem, ankY - 0.035); c.hemY = hem; c.topY = top;
        for (let i = 0; i < n; i++) {
          const pt = B.part[i], y = Y(i);
          if ((pt === 0 && y <= top && y < hipY + 0.2) || ((pt === 3 || pt === 4) && y >= hem)) {
            inR[i] = 1; let o = base;
            if ((pt === 3 || pt === 4) && loose) o += 0.035 * THREE.MathUtils.smoothstep(kneeY + 0.15 - y, 0, 0.5); // широка штанина донизу
            off[i] = o;
          }
        }
      } else {
        let hem = { tee: hipY - 0.065, long: hipY - 0.065, shirt: hipY - 0.1, thermal: hipY - 0.08, hoodie: hipY - 0.055, sweater: hipY - 0.06, jacket: hipY - 0.085, coat: crY - 0.14 }[c.kind] - loose * 0.04 + (c.cropped ? 0.07 : 0);
        if (c.kind !== "coat") hem = Math.max(hem, crY + 0.06); c.hemY = hem;
        const sl = { tee: 0.16 + loose * 0.07, shirt: c.short ? 0.16 : wristT + 0.012, thermal: wristT, long: wristT + 0.01, hoodie: wristT + 0.015, sweater: wristT + 0.012, jacket: wristT + 0.025, coat: wristT + 0.025 }[c.kind] ?? wristT;
        const add = LAYER[c.zone] || 0;
        for (let i = 0; i < n; i++) {
          const pt = B.part[i], y = Y(i), z = P[i * 3 + 2], ax = Math.abs(P[i * 3]);
          const neck = neckY + (z < 0.0 ? 0.004 : -0.012 - 0.03 * Math.max(0, 1 - ax / 0.07) * (c.kind === 'shirt' ? 1.6 : 1)) + (c.kind === 'hoodie' || c.kind === 'jacket' || c.kind === 'coat' ? 0.02 : 0);
          if ((pt === 0 && y <= neck && y >= hem) || ((pt === 1 || pt === 2) && armT[i] <= sl) || ((pt === 3 || pt === 4) && y >= hem && hem < crY + 0.05) || (pt === 5 && y < neck && (c.kind === 'hoodie' || c.kind === 'jacket' || c.kind === 'coat') && Math.abs(P[i * 3]) < 0.09)) { inR[i] = 1; off[i] = base + add; }
        }
      }
      // обгортка по зрізах: тканина лягає на найвипукліші місця й спадає вниз, а не повторює кожен м'яз
      const env = (ids, tOf, uv, binW, hang, vs = 2, flat = false) => {
        if (!ids.length) return;
        const NA = 40, bins = new Map(), key = (i) => Math.round(tOf(i) / binW);
        for (const i of ids) { const k = key(i); if (!bins.has(k)) bins.set(k, []); bins.get(k).push(i); }
        const ks = [...bins.keys()].sort((a, b) => a - b), C = new Map(), R = new Map();
        for (const k of ks) { const L = bins.get(k); let cu = 0, cv = 0; for (const i of L) { const [u, w] = uv(i); cu += u; cv += w; } C.set(k, [cu / L.length, cv / L.length]); }
        // центр плавний по висоті
        const g0 = [0, 0]; for (const k of ks) { g0[0] += C.get(k)[0] / ks.length; g0[1] += C.get(k)[1] / ks.length; }
        const Cs = new Map(ks.map((k) => { if (flat) return [k, g0]; let su = 0, sv = 0, m = 0; for (let d = -2; d <= 2; d++) if (C.has(k + d)) { su += C.get(k + d)[0]; sv += C.get(k + d)[1]; m++; } return [k, [su / m, sv / m]]; }));
        for (const k of ks) { const r = new Float32Array(NA), [cu, cv] = Cs.get(k); for (const i of bins.get(k)) { const [u, w] = uv(i), a = Math.atan2(w - cv, u - cu), b = ((Math.round((a / (2 * Math.PI)) * NA) % NA) + NA) % NA; r[b] = Math.max(r[b], Math.hypot(u - cu, w - cv)); } R.set(k, r); }
        for (const k of ks) { const r = R.get(k), o = new Float32Array(NA); for (let b = 0; b < NA; b++) { let m = 0; for (let d = -2; d <= 2; d++) m = Math.max(m, r[(b + d + NA) % NA]); o[b] = m; } const s = new Float32Array(NA); for (let b = 0; b < NA; b++) s[b] = (o[(b + NA - 1) % NA] + 2 * o[b] + o[(b + 1) % NA]) / 4; R.set(k, s); }
        { const T = new Map(ks.map((k) => [k, R.get(k).slice()])); for (const k of ks) { const r = R.get(k); for (let d = -vs; d <= vs; d++) if (T.has(k + d)) { const q = T.get(k + d), w = 1 - Math.abs(d) / (vs + 1) * 0.35; for (let b = 0; b < NA; b++) r[b] = Math.max(r[b], q[b] * w); } } }
        if (hang) hang(ks, R);
        if (flat) for (let b = 0; b < NA; b++) { // тканина натягується між опуклостями (опукла обгортка по висоті)
          const pts = ks.map((k) => [k, R.get(k)[b]]), h = [];
          for (const p of pts) { while (h.length > 1) { const [a, c2] = [h[h.length - 2], h[h.length - 1]]; if ((c2[0] - a[0]) * (p[1] - a[1]) - (c2[1] - a[1]) * (p[0] - a[0]) >= 0) h.pop(); else break; } h.push(p); }
          let j = 0; for (const k of ks) { while (j < h.length - 2 && h[j + 1][0] < k) j++; const [a, c2] = [h[j], h[Math.min(j + 1, h.length - 1)]], t = c2[0] === a[0] ? 0 : (k - a[0]) / (c2[0] - a[0]); const r = R.get(k); r[b] = Math.max(r[b], a[1] + (c2[1] - a[1]) * t); }
        }
        for (const i of ids) {
          const k = key(i), [cu, cv] = Cs.get(k), [u, w] = uv(i), a = Math.atan2(w - cv, u - cu), r0 = Math.hypot(u - cu, w - cv) || 1e-4, b = ((Math.round((a / (2 * Math.PI)) * NA) % NA) + NA) % NA;
          const want = R.get(k)[b] + off[i] * 0.8, f = Math.max(0, want - r0);
          ENV[i * 2] = ((u - cu) / r0) * f; ENV[i * 2 + 1] = ((w - cv) / r0) * f;
        }
      };
      const ENV = new Float32Array(n * 2), envAx = new Uint8Array(n); // 0 — немає, 1 — у площині xz, 2 — у площині xy (взуття)
      const hangBy = (yTop, k) => (ks, R) => { const kk = Math.round(yTop / 0.012); let ref = null; for (const x of ks) if (Math.abs(x - kk) < 2) ref = R.get(x) || ref; if (!ref) return; for (const x of ks) if (x < kk) { const r = R.get(x); for (let b = 0; b < r.length; b++) r[b] = Math.max(r[b], ref[b] * k); } };
      if (!tight || c.zone === 'shoes') {
        const ids = [], legs = [[], []];
        for (let i = 0; i < n; i++) if (inR[i]) { const pt = B.part[i]; if (pt === 0) ids.push(i); else if (pt === 3 || pt === 4) legs[pt - 3].push(i); }
        const xz = (i) => [P[i * 3], P[i * 3 + 2]], tY = (i) => P[i * 3 + 1];
        if (c.zone === 'shoes') {
          for (const L of legs) { env(L, (i) => P[i * 3 + 2], (i) => [P[i * 3], P[i * 3 + 1]], 0.012); L.forEach((i) => (envAx[i] = 2)); }
        } else {
          const chestY = neckY - 0.2, top = c.zone !== 'bottom';
          env(ids, tY, xz, 0.012, top ? hangBy(chestY, { tee: 0.9, long: 0.9, shirt: 0.9, hoodie: 0.94, sweater: 0.92, jacket: 0.96, coat: 0.97 }[c.kind] + loose * 0.05) : null, 3, true);
          ids.forEach((i) => (envAx[i] = 1));
          for (const L of legs) { env(L, tY, xz, 0.012, c.zone === 'bottom' && c.kind === 'pants' ? hangBy(kneeY + (loose ? 0.22 : 0.08), loose ? 1.0 : 0.9) : null, 2, false); L.forEach((i) => (envAx[i] = 1)); }
        }
      }
      // оболонка: зсув по нормалі, згладжений
      const D = new Float32Array(n * 3);
      for (let i = 0; i < n; i++) if (inR[i]) {
        for (let k = 0; k < 3; k++) D[i * 3 + k] = N.array[i * 3 + k] * off[i] * (envAx[i] ? 0.35 : 1);
        if (envAx[i] === 1) { D[i * 3] += ENV[i * 2]; D[i * 3 + 2] += ENV[i * 2 + 1]; } else if (envAx[i] === 2) { D[i * 3] += ENV[i * 2]; D[i * 3 + 1] += ENV[i * 2 + 1]; }
      }
      for (let it = 0; it < (c.zone === "shoes" ? 4 : tight ? 3 : 14); it++) {
        const E = D.slice();
        for (let i = 0; i < n; i++) { if (!inR[i]) continue; let sx = 0, sy = 0, sz = 0, m = 0; for (const j of adj[i]) if (inR[j]) { sx += P[j * 3] + D[j * 3]; sy += P[j * 3 + 1] + D[j * 3 + 1]; sz += P[j * 3 + 2] + D[j * 3 + 2]; m++; } if (m) { const sm = envAx[i] ? 0.5 : 0.25; E[i * 3] = D[i * 3] + (sx / m - P[i * 3] - D[i * 3]) * sm; E[i * 3 + 1] = D[i * 3 + 1] + (sy / m - P[i * 3 + 1] - D[i * 3 + 1]) * sm * 0.5; E[i * 3 + 2] = D[i * 3 + 2] + (sz / m - P[i * 3 + 2] - D[i * 3 + 2]) * sm; } }
        for (let i = 0; i < n; i++) { if (!inR[i]) continue; const d = E[i * 3] * N.array[i * 3] + E[i * 3 + 1] * N.array[i * 3 + 1] + E[i * 3 + 2] * N.array[i * 3 + 2], need = off[i] * 0.7; if (d < need) for (let k = 0; k < 3; k++) E[i * 3 + k] += N.array[i * 3 + k] * (need - d); }
        D.set(E);
      }
      const G = new Float32Array(B.n * 3), gy = new Float32Array(B.n);
      const edge = new Uint8Array(n); for (let i = 0; i < n; i++) if (inR[i]) for (const j of adj[i]) if (!inR[j]) { edge[i] = 1; break; }
      for (let i = 0; i < n; i++) {
        const w = loose * 0.5 + 0.35, f = (Math.sin(r(i, 1) * 9 + Math.sin(r(i, 0) * 6) * 1.5) * 0.5 + 0.5) * off[i] * 0.1 * w * (c.zone === 'shoes' ? 0 : 1);
        for (let k = 0; k < 3; k++) G[i * 3 + k] = P[i * 3 + k] + D[i * 3 + k] + N.array[i * 3 + k] * f;
        gy[i] = P[i * 3 + 1];
        if (edge[i] && c.hemY != null && B.part[i] !== 1 && B.part[i] !== 2 && G[i * 3 + 1] < c.hemY + 0.03) G[i * 3 + 1] = c.hemY - 0.004;
        if (edge[i] && c.topY != null && B.part[i] === 0 && G[i * 3 + 1] > c.topY - 0.03) G[i * 3 + 1] = c.topY;
        if (c.zone === 'shoes' && G[i * 3 + 1] < 0.006 && inR[i]) G[i * 3 + 1] = -0.012;
      }
      const idx = tris(B.q.body, (...v) => v.every((a) => inR[a]));
      if (c.zone === 'shoes') for (let i = 0; i < n; i++) if (inR[i]) gy[i] = G[i * 3 + 1];
      const g = new THREE.BufferGeometry(); g.setAttribute('position', new THREE.BufferAttribute(G, 3)); g.setAttribute('rp', new THREE.BufferAttribute(rpV, 3)); g.setAttribute('gy', new THREE.BufferAttribute(gy, 1)); g.setIndex(idx); g.computeVertexNormals();
      const o = new THREE.Mesh(g, clothMat(c)); o.castShadow = o.receiveShadow = true; o.frustumCulled = false; clothes.add(o);
      // тіло під річчю ховаємо (крім краю), щоб не просвічувало
      for (let i = 0; i < n; i++) if (inR[i] && [...adj[i]].every((j) => inR[j])) cover[i] = 1;
    }
    man.position.y = lift;
    if (bodyMesh && bodyFull) {
      const map = me ? B.uvv : null, src = bodyFull, keep = [];
      for (let i = 0; i < src.length; i += 3) { const a = src[i], b = src[i + 1], c = src[i + 2], va = map ? map[a] : a, vb = map ? map[b] : b, vc = map ? map[c] : c; if (!(va < n && vb < n && vc < n && cover[va] && cover[vb] && cover[vc])) keep.push(a, b, c); }
      bodyMesh.geometry.setIndex(keep);
    }
    if (shorts) shorts.visible = !wearing.some((c) => c.zone === 'bottom');
    draw();
    return info;
  }
  function build(w, muscle = O.muscle) {
    meshes.splice(0).forEach((m) => { man.remove(m); m.geometry.dispose(); });
    result = opt.me?.shape ? shapeBody(B, opt.me.shape, w.height) : fitBody(B, w, muscle);
    const P = pose(B, result.pos), N = smooth(P, B.q.body);
    cur = { P, N };
    const addM = (g, m, sh = true) => { const o = new THREE.Mesh(g, m); o.castShadow = o.receiveShadow = sh; o.frustumCulled = false; man.add(o); meshes.push(o); return o; };
    if (me) {
      const h = headGeo(P, N), n = B.uvv.length, p = new Float32Array(n * 3), nn = new Float32Array(n * 3), u = new Float32Array(n * 2);
      for (let i = 0; i < n; i++) { const v = B.uvv[i]; for (let k = 0; k < 3; k++) { p[i * 3 + k] = P[v * 3 + k]; nn[i * 3 + k] = N.array[v * 3 + k]; } u[i * 2] = B.uv[i * 2]; u[i * 2 + 1] = B.uv[i * 2 + 1]; }
      const y0 = h.oy - 1.0 * h.s, y1 = h.oy - 0.68 * h.s, top = h.oy - 0.5 * h.s;
      for (let i = 0; i < n; i++) if (B.part[B.uvv[i]] === 5 || (Math.abs(p[i * 3]) < 0.16 && p[i * 3 + 1] > y0)) { const w = THREE.MathUtils.smoothstep(p[i * 3 + 1], y0, y1); if (!w) continue; const x = p[i * 3], z = p[i * 3 + 2] - h.cz, r0 = Math.hypot(x, z) || 1e-4, q = 1 + (h.rad(x, p[i * 3 + 2]) * (0.99 - 0.16 * THREE.MathUtils.smoothstep(p[i * 3 + 1], h.oy - 0.65 * h.s, h.oy - 0.56 * h.s)) / r0 - 1) * w; p[i * 3] = x * q; p[i * 3 + 2] = z * q + h.cz; }
      const bg = new THREE.BufferGeometry(); bg.setAttribute('position', new THREE.BufferAttribute(p, 3)); bg.setAttribute('normal', new THREE.BufferAttribute(nn, 3)); bg.setAttribute('uv', new THREE.BufferAttribute(u, 2));
      bodyFull = tris(B.uvq, (...v) => v.every((a) => p[a * 3 + 1] < top)); bg.setIndex(bodyFull); bodyMesh = addM(bg, me.skinPhoto); const hh = addM(h.g, me.hmat); hh.renderOrder = 2;
    } else { const g = geo(bodyIdx, P); g.setAttribute('normal', N); bodyFull = bodyIdx; bodyMesh = addM(g, skinMat);
    const e = geo(tris(B.q['helper-l-eye']).concat(tris(B.q['helper-r-eye'])), P); e.computeVertexNormals(); addM(e, eyeMat, false); }
    const S = Float32Array.from(P); for (let i = 0; i < S.length; i++) S[i] += (N.array[i] || 0) * 0.004;
    const sg = geo(tris(B.q.body, (...v) => v.every((a) => (B.part[a] === 0 || B.part[a] === 3 || B.part[a] === 4)) && v.some((a) => r(a, 1) > -10.2) && v.some((a) => r(a, 1) < -6.35)), S); sg.setAttribute('normal', N); shorts = addM(sg, shortsMat);
    // волосся
    for (let l = 0; l < LAY && hairIdx.length && !me; l++) {
      const t = (l + 1) / LAY, H = Float32Array.from(P);
      for (let i = 0; i < B.sets.body[1]; i++) {
        if (!hairM[i]) continue;
        const y = r(i, 1), z = r(i, 2), top = THREE.MathUtils.smoothstep(y, 0.55, 1.05), fr = THREE.MathUtils.smoothstep(z, -1, 0) * top;
        const len = (0.006 + 0.026 * top + 0.012 * fr) * THREE.MathUtils.smoothstep(hairM[i], 0.42, 0.8);
        const n = [0, 1, 2].map((k) => N.array[i * 3 + k]);
        H[i * 3] += n[0] * len * t; H[i * 3 + 1] += n[1] * len * t + 0.004 * t * t * fr; H[i * 3 + 2] += n[2] * len * t - 0.022 * t * t * top;
      }
      const hg = geo(hairIdx, H); hg.setAttribute('normal', N); hg.setAttribute('hm', new THREE.BufferAttribute(hairM, 1)); addM(hg, hairMats[l], l === LAY - 4);
    }
    if (wearing.length) dress(wearing); else draw();
    return result;
  }
  const ctl = new OrbitControls(cam, renderer.domElement); ctl.enableDamping = true; ctl.enablePan = false; ctl.minDistance = 0.8; ctl.maxDistance = 6; ctl.maxPolarAngle = 1.65; ctl.minPolarAngle = 0.7;
  const h = want.height / 100;
  let vn = 'full';
  function view(name = 'full') {
    vn = name;
    const head = name === 'head'; ctl.target.set(0, head ? h - 0.13 : h * 0.5, 0);
    const a = cam.aspect, fit = head ? 1.05 : Math.max((h * 1.12) / 2 / Math.tan(THREE.MathUtils.degToRad(13)), (0.95 / 2 / Math.tan(THREE.MathUtils.degToRad(13))) / a);
    const az = opt.angle || 0; cam.position.set(Math.sin(az) * fit, ctl.target.y + (head ? 0.02 : 0.12), Math.cos(az) * fit); ctl.update(); draw();
  }
  const YY = new V3(0, 1, 0), light = () => { const a = ctl.getAzimuthalAngle(); key.position.set(1.6, 3.2, 2.6).applyAxisAngle(YY, a); rim.position.set(-2.4, 2.4, -2.2).applyAxisAngle(YY, a); };
  const look = (name, a) => { opt.angle = a; view(name); };
  let raf = 0, dead = false, spin = !!opt.spin;
  function draw() { if (!raf && !dead) raf = requestAnimationFrame(frame); }
  function frame() { raf = 0; if (dead) return; if (spin) man.rotation.y += 0.006; const mv = ctl.update(); light(); renderer.render(scene, cam); if (mv || spin) draw(); }
  ctl.addEventListener('change', draw);
  renderer.domElement.addEventListener('pointerdown', () => { spin = false; });
  const size = () => { const w = box.clientWidth, hh = box.clientHeight; if (!w || !hh) return; renderer.setSize(w, hh, false); cam.aspect = w / hh; cam.updateProjectionMatrix(); view(vn); };
  const ro = new ResizeObserver(size); ro.observe(box); size(); build(want);
  return {
    get result() { return result; }, build, view, look, dress, turn: (a) => { spin = false; man.rotation.y = a; draw(); }, now: () => { cancelAnimationFrame(raf); raf = 0; ctl.update(); light(); renderer.render(scene, cam); },
    // портрет для головної
    photo: (w = 240, hh = 300) => {
      const pr = renderer.getPixelRatio(), sz = renderer.getSize(new THREE.Vector2()), k = new THREE.PerspectiveCamera(26, w / hh, 0.05, 30);
      k.position.set(0.3, h - 0.1, 1.06); k.lookAt(0, h - 0.17, 0); key.position.set(1.6, 3.2, 2.6); rim.position.set(-2.4, 2.4, -2.2);
      renderer.setPixelRatio(1); renderer.setSize(w, hh, false); renderer.render(scene, k); const u = renderer.domElement.toDataURL('image/png');
      renderer.setPixelRatio(pr); renderer.setSize(sz.x, sz.y, false); light(); renderer.render(scene, cam); return u;
    },
    colors: (c) => { if (c.skin) skinMat.color.set(c.skin); if (c.hair) hairMats.forEach((m) => m.color.set(c.hair)); draw(); },
    stop: () => { dead = true; cancelAnimationFrame(raf); ro.disconnect(); ctl.dispose(); scene.traverse((o) => { o.geometry?.dispose(); if (o.material) { for (const t of ['map', 'normalMap']) o.material[t]?.dispose(); o.material.dispose(); } }); scene.environment?.dispose(); pm.dispose(); renderer.dispose(); renderer.forceContextLoss(); renderer.domElement.remove(); },
  };
}
