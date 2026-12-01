// =====================================================================
//  TensioCare · cœur anatomique en 3D
//  Le maillage (coeur.bin) est produit par gen/gen_coeur.py : ventricules, oreillettes, aorte,
//  artères pulmonaires, veines caves, coronaires et graisse épicardique.
//  Le cœur bat au rythme du pouls du patient : les oreillettes se contractent, puis les ventricules
//  se resserrent et se tordent, comme un vrai cœur. Une ligne de rythme défile en dessous.
//
//  creerCoeur(element, { bpm })  ->  { regler({ bpm }) }
// =====================================================================
import * as THREE from './vendor/three/three.module.min.js';
import { RoomEnvironment } from './vendor/three/RoomEnvironment.js';

const calme = matchMedia('(prefers-reduced-motion: reduce)').matches;
const params = new URLSearchParams(location.search);
const FIGE = params.has('fige');                 // rendu figé (sert à fabriquer l'image d'attente)

// ---------- chargement du maillage ----------
let maillage;
function chargerMaillage() {
  return maillage ||= (async () => {
    const tampon = await (await fetch(new URL('./coeur.bin?v=3', import.meta.url))).arrayBuffer();
    const dv = new DataView(tampon);
    if (dv.getUint32(0, true) !== 0x31434354) throw new Error('coeur.bin illisible');
    const nS = dv.getUint32(4, true), nT = dv.getUint32(8, true), f = i => dv.getFloat32(12 + 4 * i, true);
    const meta = { base: new THREE.Vector3(f(6), f(7), f(8)), axe: new THREE.Vector3(f(9), f(10), f(11)), longueur: f(12),
      od: new THREE.Vector3(f(13), f(14), f(15)), og: new THREE.Vector3(f(16), f(17), f(18)) };
    let o = 88; const part = n => tampon.slice(o, o += n);
    const q = new Uint16Array(part(6 * nS)), nrm = new Int8Array(part(3 * nS)), col = new Uint8Array(part(4 * nS)), mat = new Uint8Array(part(4 * nS));
    const idx = nS > 65535 ? new Uint32Array(part(12 * nT)) : new Uint16Array(part(6 * nT));
    const pos = new Float32Array(3 * nS);
    for (let i = 0; i < nS; i++) for (let k = 0; k < 3; k++) pos[3 * i + k] = f(k) + f(3 + k) * q[3 * i + k] / 65535;
    const g = new THREE.BufferGeometry();
    g.setAttribute('position', new THREE.BufferAttribute(pos, 3));
    g.setAttribute('normal', new THREE.BufferAttribute(nrm, 3, true));
    g.setAttribute('aCol', new THREE.BufferAttribute(col, 4, true));     // couleur + occlusion
    g.setAttribute('aMat', new THREE.BufferAttribute(mat, 4, true));     // poids : ventricules, oreillettes, plan valvulaire, matière
    g.setIndex(new THREE.BufferAttribute(idx, 1));
    g.computeBoundingSphere();
    return { g, meta };
  })();
}

// ---------- matière : tissu humide, fibres, petits vaisseaux, graisse ----------
const BRUIT = /* glsl */`
  float h13(vec3 p) { p = fract(p * 0.1031); p += dot(p, p.zyx + 31.32); return fract((p.x + p.y) * p.z); }
  float bruit(vec3 p) {
    vec3 i = floor(p), f = fract(p); f = f * f * (3.0 - 2.0 * f);
    return mix(mix(mix(h13(i), h13(i + vec3(1, 0, 0)), f.x), mix(h13(i + vec3(0, 1, 0)), h13(i + vec3(1, 1, 0)), f.x), f.y),
               mix(mix(h13(i + vec3(0, 0, 1)), h13(i + vec3(1, 0, 1)), f.x), mix(h13(i + vec3(0, 1, 1)), h13(i + vec3(1, 1, 1)), f.x), f.y), f.z);
  }
  float fbm(vec3 p) { float a = 0.5, s = 0.0; for (int i = 0; i < 3; i++) { s += a * bruit(p); p = p * 2.03 + vec3(7.1, 3.3, 5.7); a *= 0.5; } return s / 0.875; }
`;
function creerMatiere(meta, uniformes) {
  const m = new THREE.MeshPhysicalMaterial({ color: 0xffffff, roughness: 0.5, metalness: 0, clearcoat: 0.85, clearcoatRoughness: 0.2, ior: 1.4 });
  m.onBeforeCompile = sh => {
    Object.assign(sh.uniforms, uniformes);
    sh.vertexShader = sh.vertexShader
      .replace('#include <common>', `#include <common>
        attribute vec4 aCol; attribute vec4 aMat;
        varying vec4 vCol; varying vec4 vMat; varying vec3 vObj;
        uniform vec3 uBase, uAxe, uOd, uOg; uniform float uLong, uSys, uOre;`)
      .replace('#include <begin_vertex>', `
        vCol = aCol; vMat = aMat; vObj = position;
        vec3 q = position - uBase; float t = dot(q, uAxe); vec3 ray = q - t * uAxe;
        float s01 = clamp(t / uLong, 0.0, 1.0);
        float c = uSys * aMat.x;                                   // contraction des ventricules
        float tors = -0.20 * c * s01;                              // torsion, plus forte vers la pointe
        ray = ray * cos(tors) + cross(uAxe, ray) * sin(tors);
        ray *= 1.0 - 0.10 * c * (0.6 + 0.4 * sin(3.14159 * s01));  // les parois se resserrent
        t += 0.065 * uLong * uSys * aMat.z * (1.0 - s01);          // le plan des valves descend vers la pointe
        vec3 transformed = uBase + t * uAxe + ray;
        vec3 centre = mix(uOg, uOd, smoothstep(-0.25, 0.25, dot(position - 0.5 * (uOd + uOg), normalize(uOd - uOg))));
        transformed = mix(transformed, centre, aMat.y * (0.055 * uOre - 0.03 * uSys));   // oreillettes : se vident, puis se remplissent
      `);
    sh.fragmentShader = sh.fragmentShader
      .replace('#include <common>', `#include <common>
        varying vec4 vCol; varying vec4 vMat; varying vec3 vObj;
        uniform vec3 uBase, uAxe; uniform float uRelief;
        ${BRUIT}`)
      .replace('#include <color_fragment>', `
        float wMuscle = clamp(1.0 - abs(vMat.w - 0.5) * 2.0, 0.0, 1.0);
        float wGras = clamp((vMat.w - 0.5) * 2.0, 0.0, 1.0);
        float pixel = length(fwidth(vObj)) + 1e-5;                 // taille d'un pixel sur le cœur : estompe les détails trop fins
        float fin = smoothstep(1.2, 4.5, 0.03 / pixel);
        vec3 qh = vObj - uBase; float th = dot(qh, uAxe); vec3 rh = qh - th * uAxe;
        float ah = -th * 0.85; rh = rh * cos(ah) + cross(uAxe, rh) * sin(ah);            // fibres en hélice autour des ventricules
        vec3 eh = normalize(cross(uAxe, vec3(0.0, 0.0, 1.0))); vec3 fh = cross(uAxe, eh);
        float fibres = fbm(vec3(dot(rh, eh) * 24.0, dot(rh, fh) * 24.0, th * 4.5));
        float n1 = fbm(vObj * 2.6), n2 = fbm(vObj * 12.0 + 11.0);
        vec3 teinte = pow(vCol.rgb, vec3(2.2));
        teinte *= 0.80 + 0.40 * n1;                                // marbrures du tissu
        teinte *= 1.0 + (fibres - 0.5) * 0.15 * wMuscle * fin;     // stries des fibres musculaires
        teinte = mix(teinte, teinte * (0.78 + 0.40 * n2), wGras);  // lobules de graisse
        diffuseColor.rgb *= teinte;`)
      .replace('#include <roughnessmap_fragment>', `
        float roughnessFactor = roughness + (n1 - 0.5) * 0.18;
        roughnessFactor = mix(roughnessFactor, 0.62, wGras);
        roughnessFactor = mix(roughnessFactor, 0.42, clamp(1.0 - wMuscle - wGras, 0.0, 1.0));`)
      .replace('#include <normal_fragment_maps>', `
        {
          float hauteur = wMuscle * (0.45 * fibres + 0.55 * n2) * 0.0026 + wGras * fbm(vObj * 20.0) * 0.011 + n1 * 0.004;
          hauteur *= uRelief;
          vec3 sx = dFdx(-vViewPosition), sy = dFdy(-vViewPosition);
          vec3 r1 = cross(sy, normal), r2 = cross(normal, sx);
          float det = dot(sx, r1);
          normal = normalize(abs(det) * normal - sign(det) * fin * (dFdx(hauteur) * r1 + dFdy(hauteur) * r2));
        }`)
      .replace('#include <clearcoat_normal_fragment_begin>', `
        vec3 clearcoatNormal = normalize(mix(nonPerturbedNormal, normal, 0.45));    // le film humide épouse un peu le relief`)
      .replace('#include <emissivemap_fragment>', `
        {                                                            // lumière qui traverse le bord du tissu
          float bord = pow(1.0 - saturate(dot(normal, normalize(vViewPosition))), 3.0);
          totalEmissiveRadiance += teinte * vec3(1.0, 0.32, 0.26) * bord * 0.85 * (0.35 + 0.65 * vCol.a);
        }`)
      .replace('#include <aomap_fragment>', `
        float occ = vCol.a;                                          // ombres de contact calculées à la génération
        reflectedLight.indirectDiffuse *= occ;
        reflectedLight.directDiffuse *= mix(1.0, occ, 0.55);
        reflectedLight.indirectSpecular *= occ * occ;
        reflectedLight.directSpecular *= mix(1.0, occ, 0.6);
        #ifdef USE_CLEARCOAT
          clearcoatSpecularIndirect *= occ * occ; clearcoatSpecularDirect *= mix(1.0, occ, 0.6);
        #endif`);
  };
  return m;
}

// ---------- rythme : contraction et tracé ----------
const cloche = (x, m, s) => Math.exp(-(((x - m) / s) ** 2));
const lisse = (a, b, x) => { const t = Math.min(1, Math.max(0, (x - a) / (b - a))); return t * t * (3 - 2 * t); };
function cycle(phase, bpm) {
  const T = 60 / bpm, k = Math.min(1, T / 0.8), tau = phase * T, avant = T - tau;
  return {
    ventricules: lisse(0, 0.10 * k, tau) * (1 - lisse(0.24 * k, 0.43 * k, tau)),
    oreillettes: cloche(avant, 0.11 * k, 0.055 * k),
    trace: (() => { const tp = tau > T / 2 ? tau - T : tau;      // onde P, complexe QRS, onde T
      return 0.13 * cloche(tp, -0.17 * k, 0.028 * k) - 0.12 * cloche(tp, -0.026, 0.009) + cloche(tp, 0, 0.011) - 0.24 * cloche(tp, 0.028, 0.011) + 0.30 * cloche(tp, 0.26 * k, 0.055 * k); })()
  };
}

export function creerCoeur(conteneur, options = {}) {
  let bpm = options.bpm || 72, cible = bpm, phase = 0;
  let rendu;
  try { rendu = new THREE.WebGLRenderer({ antialias: true, alpha: true, powerPreference: 'high-performance' }); }
  catch { conteneur.classList.add('sans-3d'); return { regler() {} }; }
  rendu.setPixelRatio(Math.min(devicePixelRatio, 2));
  rendu.toneMapping = THREE.ACESFilmicToneMapping; rendu.toneMappingExposure = 1.12;
  rendu.domElement.className = 'coeur-3d';
  conteneur.prepend(rendu.domElement);

  const scene = new THREE.Scene();
  const pmrem = new THREE.PMREMGenerator(rendu);
  scene.environment = pmrem.fromScene(new RoomEnvironment(), 0.035).texture; scene.environmentIntensity = 0.5;
  const camera = new THREE.PerspectiveCamera(24, 1, 0.5, 40);
  camera.position.set(0, 0, 9.7);
  const pivot = new THREE.Group(); scene.add(pivot);
  const principale = new THREE.DirectionalLight(0xfff4ea, 2.5); principale.position.set(-3.2, 4.2, 5); scene.add(principale);
  const appoint = new THREE.DirectionalLight(0xdfe8ff, 0.55); appoint.position.set(4.5, 0.5, 3.5); scene.add(appoint);
  const contre = new THREE.DirectionalLight(0xffe2d6, 2.0); contre.position.set(2.5, 3.5, -5.5); scene.add(contre);
  scene.add(new THREE.HemisphereLight(0xffffff, 0x4a1a1e, 0.35));

  const uniformes = { uSys: { value: 0 }, uOre: { value: 0 }, uRelief: { value: 1 }, uBase: { value: new THREE.Vector3() }, uAxe: { value: new THREE.Vector3(0, -1, 0) },
    uOd: { value: new THREE.Vector3() }, uOg: { value: new THREE.Vector3() }, uLong: { value: 1 } };
  let pret = false;
  chargerMaillage().then(({ g, meta }) => {
    uniformes.uBase.value.copy(meta.base); uniformes.uAxe.value.copy(meta.axe); uniformes.uLong.value = meta.longueur;
    uniformes.uOd.value.copy(meta.od); uniformes.uOg.value.copy(meta.og);
    const coeur = new THREE.Mesh(g, creerMatiere(meta, uniformes));
    coeur.position.set(-0.02, -0.56, 0.16);                         // centre le cœur sur l'axe de rotation
    pivot.add(coeur); pret = true;
  }).catch(() => conteneur.classList.add('sans-3d'));

  // ---------- rotation : léger balancement, ou au doigt ----------
  let lacet = +(params.get('angle') || 0), tangage = 0, vitesse = 0, prise = null, tBal = 0;
  conteneur.addEventListener('pointerdown', e => { prise = [e.clientX, e.clientY]; vitesse = 0; conteneur.setPointerCapture(e.pointerId); conteneur.classList.add('en-main'); });
  conteneur.addEventListener('pointermove', e => { if (!prise) return;
    const dx = e.clientX - prise[0], dy = e.clientY - prise[1]; prise = [e.clientX, e.clientY];
    lacet += dx * 0.011; vitesse = dx * 0.011; tangage = Math.max(-0.5, Math.min(0.5, tangage + dy * 0.006)); });
  const lacher = () => { prise = null; conteneur.classList.remove('en-main'); };
  conteneur.addEventListener('pointerup', lacher); conteneur.addEventListener('pointercancel', lacher);

  // ---------- ligne de rythme ----------
  const ligne = document.createElement('canvas'); ligne.className = 'rythme'; ligne.setAttribute('aria-hidden', 'true'); conteneur.appendChild(ligne);
  const ctx = ligne.getContext('2d'); let trace = [], xCur = 0, couleur = [194, 31, 58];
  function tailles() {
    const w = conteneur.clientWidth || 200, h = conteneur.clientHeight || w;
    rendu.setSize(w, h, false); camera.aspect = w / h; camera.updateProjectionMatrix();
    const dpr = Math.min(devicePixelRatio, 2); ligne.width = Math.max(40, Math.round(ligne.clientWidth * dpr)); ligne.height = Math.round(ligne.clientHeight * dpr);
    trace = new Array(ligne.width).fill(0); xCur = 0;
    const c = getComputedStyle(ligne).color.match(/[\d.]+/g); if (c) couleur = c.slice(0, 3).map(Number);
  }
  new ResizeObserver(tailles).observe(conteneur); tailles();
  function dessinerLigne() {
    const W = ligne.width, H = ligne.height; if (!W || !H) return;
    const y = v => H * 0.70 - v * H * 0.58, p = Math.min(1, Math.max(0, xCur / W)), trou = Math.min(0.06, 14 / W), [r, g, b] = couleur;
    const a0 = 1 - 0.88 * p, deg = ctx.createLinearGradient(0, 0, W, 0), rgba = a => `rgba(${r},${g},${b},${Math.max(0, a).toFixed(3)})`;
    deg.addColorStop(0, rgba(a0)); deg.addColorStop(Math.min(1, p), rgba(1));
    if (p + trou < 1) { deg.addColorStop(p + 0.001, rgba(0)); deg.addColorStop(p + trou, rgba(0.12)); }
    deg.addColorStop(1, rgba(a0));
    ctx.clearRect(0, 0, W, H); ctx.lineWidth = Math.max(1.5, H / 22); ctx.lineJoin = 'round'; ctx.strokeStyle = deg;
    ctx.beginPath(); let leve = true;
    for (let x = 0; x < W; x++) {
      if (x > xCur && x < xCur + trou * W) { leve = true; continue; }
      leve ? ctx.moveTo(x, y(trace[x])) : ctx.lineTo(x, y(trace[x])); leve = false;
    }
    ctx.stroke();
    ctx.fillStyle = rgba(1); ctx.beginPath(); ctx.arc(xCur, y(trace[Math.min(W - 1, Math.floor(xCur))]), ctx.lineWidth * 1.25, 0, 7); ctx.fill();
  }

  // ---------- boucle ----------
  let visible = true, dernier = performance.now(), premiere = true;
  new IntersectionObserver(e => visible = e[0].isIntersecting).observe(conteneur);
  function image(t) {
    requestAnimationFrame(image);
    const dt = Math.min(0.05, Math.max(0, (t - dernier) / 1000)); dernier = t;
    if (!visible || document.hidden) return;
    bpm += (cible - bpm) * Math.min(1, dt * 3);
    const W = ligne.width, pxParS = W / 3.4, anim = !calme && !FIGE;
    if (anim) {
      const avance = dt * pxParS, phase0 = phase; phase += dt * bpm / 60;
      for (let i = 1, n = Math.ceil(avance); i <= n; i++) {            // remplit le tracé pixel par pixel
        const x = Math.floor(xCur + i * avance / n) % W; trace[x] = cycle((phase0 + (phase - phase0) * i / n) % 1, bpm).trace;
      }
      xCur = (xCur + avance) % W; phase %= 1;
      if (!prise) { vitesse *= 0.94; lacet += vitesse; tBal += dt; }
    } else if (premiere) { for (let x = 0; x < W; x++) trace[x] = cycle((x / pxParS * bpm / 60) % 1, bpm).trace; xCur = W - 1; }
    const c = cycle(FIGE ? +(params.get('phase') || 0.6) : phase, bpm);
    uniformes.uSys.value = anim || FIGE ? c.ventricules : 0; uniformes.uOre.value = anim || FIGE ? c.oreillettes : 0;
    pivot.rotation.y = lacet + (anim ? 0.42 * Math.sin(tBal * 0.33) : 0); pivot.rotation.x = tangage;
    if (pret) { rendu.render(scene, camera); if (premiere) { premiere = false; conteneur.classList.add('vivant'); } }
    dessinerLigne();
  }
  requestAnimationFrame(image);

  return { regler(o = {}) { if (o.bpm) cible = Math.max(35, Math.min(190, o.bpm)); } };
}
