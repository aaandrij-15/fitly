// 3D-тіло: поза, шкіра, волосся, показ. three.js вантажиться лише коли відкрито модель.
import * as THREE from 'https://esm.sh/three@0.169.0';
import { OrbitControls } from 'https://esm.sh/three@0.169.0/examples/jsm/controls/OrbitControls.js';
import { RoomEnvironment } from 'https://esm.sh/three@0.169.0/examples/jsm/environments/RoomEnvironment.js';
import { parseBody, fitBody, add, joint } from './body3d-fit.js';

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
    const d = el.clone().sub(ua).normalize(), want = new V3(g * Math.sin(0.2), -Math.cos(0.2), -0.02).normalize();
    const full = new THREE.Quaternion().setFromUnitVectors(d, want), part = (t) => new THREE.Quaternion().slerp(full, t);
    R['shoulder01' + s] = part(0.22); R['upperarm01' + s] = part(0.78);
    const fd = wr.clone().sub(el).normalize();
    const total = R['shoulder01' + s].clone().premultiply(new THREE.Quaternion()); total.copy(part(1));
    const fNow = fd.clone().applyQuaternion(total), fWant = new V3(g * 0.1, -1, 0.2).normalize();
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
    const hm = { geometry: hg };
    const hmat = new THREE.MeshPhysicalMaterial({ map, normalMap: nm, roughness: 0.62, side: THREE.DoubleSide, transparent: true });
    hmat.normalScale.set(0.6, 0.6);
    hmat.onBeforeCompile = (s) => {
      s.vertexShader = 'attribute float hy; varying float vHy;\n' + s.vertexShader.replace('#include <begin_vertex>', '#include <begin_vertex>\n vHy=hy;');
      s.fragmentShader = 'varying float vHy;\n' + s.fragmentShader.replace('#include <map_fragment>', '#include <map_fragment>\n if(vHy<-.71) discard; diffuseColor.a*=smoothstep(-.71,-.63,vHy); float dk=1.-smoothstep(.02,.2,dot(diffuseColor.rgb,vec3(.33)));')
        .replace('#include <roughnessmap_fragment>', '#include <roughnessmap_fragment>\n roughnessFactor=mix(roughnessFactor,.78,dk);');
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
  function build(w, muscle = O.muscle) {
    meshes.splice(0).forEach((m) => { man.remove(m); m.geometry.dispose(); });
    result = fitBody(B, w, muscle);
    const P = pose(B, result.pos), N = smooth(P, B.q.body);
    const addM = (g, m, sh = true) => { const o = new THREE.Mesh(g, m); o.castShadow = o.receiveShadow = sh; o.frustumCulled = false; man.add(o); meshes.push(o); return o; };
    if (me) {
      const h = headGeo(P, N), n = B.uvv.length, p = new Float32Array(n * 3), nn = new Float32Array(n * 3), u = new Float32Array(n * 2);
      for (let i = 0; i < n; i++) { const v = B.uvv[i]; for (let k = 0; k < 3; k++) { p[i * 3 + k] = P[v * 3 + k]; nn[i * 3 + k] = N.array[v * 3 + k]; } u[i * 2] = B.uv[i * 2]; u[i * 2 + 1] = B.uv[i * 2 + 1]; }
      const y0 = h.oy - 1.0 * h.s, y1 = h.oy - 0.68 * h.s, top = h.oy - 0.5 * h.s;
      for (let i = 0; i < n; i++) if (B.part[B.uvv[i]] === 5 || (Math.abs(p[i * 3]) < 0.16 && p[i * 3 + 1] > y0)) { const w = THREE.MathUtils.smoothstep(p[i * 3 + 1], y0, y1); if (!w) continue; const x = p[i * 3], z = p[i * 3 + 2] - h.cz, r0 = Math.hypot(x, z) || 1e-4, q = 1 + (h.rad(x, p[i * 3 + 2]) * (0.99 - 0.16 * THREE.MathUtils.smoothstep(p[i * 3 + 1], h.oy - 0.65 * h.s, h.oy - 0.56 * h.s)) / r0 - 1) * w; p[i * 3] = x * q; p[i * 3 + 2] = z * q + h.cz; }
      const bg = new THREE.BufferGeometry(); bg.setAttribute('position', new THREE.BufferAttribute(p, 3)); bg.setAttribute('normal', new THREE.BufferAttribute(nn, 3)); bg.setAttribute('uv', new THREE.BufferAttribute(u, 2));
      bg.setIndex(tris(B.uvq, (...v) => v.every((a) => p[a * 3 + 1] < top))); addM(bg, me.skinPhoto); const hh = addM(h.g, me.hmat); hh.renderOrder = 2;
    } else { const g = geo(bodyIdx, P); g.setAttribute('normal', N); addM(g, skinMat);
    const e = geo(tris(B.q['helper-l-eye']).concat(tris(B.q['helper-r-eye'])), P); e.computeVertexNormals(); addM(e, eyeMat, false); }
    const S = Float32Array.from(P); for (let i = 0; i < S.length; i++) S[i] += (N.array[i] || 0) * 0.004;
    const sg = geo(tris(B.q.body, (...v) => v.every((a) => (B.part[a] === 0 || B.part[a] === 3 || B.part[a] === 4)) && v.some((a) => r(a, 1) > -10.2) && v.some((a) => r(a, 1) < -6.35)), S); sg.setAttribute('normal', N); addM(sg, shortsMat);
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
    draw();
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
    get result() { return result; }, build, view, look, turn: (a) => { spin = false; man.rotation.y = a; draw(); }, now: () => { cancelAnimationFrame(raf); raf = 0; ctl.update(); light(); renderer.render(scene, cam); },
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
