(() => {
'use strict';

// ═══════════════════════════════════════════════════════════════════════
//  THE OCEAN TERMINUS — a single-file realtime coastal railway vignette
//  Three.js r149 · procedural geometry, GLSL water, sky and post process
// ═══════════════════════════════════════════════════════════════════════

THREE.ColorManagement.legacyMode = false;

const canvas = document.getElementById('scene');
const ui = {
  intro: document.getElementById('intro'),
  loadingText: document.getElementById('loading-text'),
  now: document.getElementById('now-label'),
  clock: document.getElementById('scene-clock'),
  trainCard: document.getElementById('train-card'),
  trainState: document.getElementById('train-state'),
  toast: document.getElementById('toast'),
  hint: document.getElementById('dock-hint'),
  photoEnv: document.getElementById('photo-env')
};

const TAU = Math.PI * 2;
const PI = Math.PI;
const isCoarse = window.matchMedia('(pointer: coarse)').matches;
const quality = {
  mobile: isCoarse,
  maxPixelRatio: isCoarse ? 1.15 : 1.65,
  shadowSize: isCoarse ? 1024 : 2048,
  reflectionScale: isCoarse ? 0.34 : 0.5,
  petals: isCoarse ? 130 : 260,
  grass: isCoarse ? 340 : 780,
  bloom: !isCoarse
};

let renderer;
try {
  renderer = new THREE.WebGLRenderer({
    canvas,
    antialias: false,
    alpha: false,
    stencil: false,
    powerPreference: 'high-performance'
  });
} catch (err) {
  document.getElementById('unsupported').classList.add('show');
  return;
}
if (!renderer.capabilities.isWebGL2) {
  // WebGL1 still works, just with a lighter surface treatment.
  quality.mobile = true;
  quality.shadowSize = 1024;
}

let pixelRatio = Math.min(window.devicePixelRatio || 1, quality.maxPixelRatio);
renderer.setPixelRatio(pixelRatio);
renderer.setSize(window.innerWidth, window.innerHeight, false);
renderer.shadowMap.enabled = true;
renderer.shadowMap.type = THREE.PCFSoftShadowMap;
renderer.toneMapping = THREE.NoToneMapping;
renderer.outputEncoding = THREE.LinearEncoding;
renderer.physicallyCorrectLights = false;

const scene = new THREE.Scene();
const camera = new THREE.PerspectiveCamera(42, window.innerWidth / window.innerHeight, 0.12, 4200);
camera.position.set(31, 12, 72);
camera.lookAt(0, 3.2, -20);

const world = new THREE.Group();
world.name = 'OceanTerminus';
scene.add(world);

const clock = new THREE.Clock();
let elapsed = 0;
let sceneSeconds = 0;
const tmpV = new THREE.Vector3();
const tmpV2 = new THREE.Vector3();
const tmpQ = new THREE.Quaternion();
const tmpM = new THREE.Matrix4();
const UP = new THREE.Vector3(0, 1, 0);
const WATER_Y = 0;

// ── small helpers ──────────────────────────────────────────────────────
function clamp(v, a, b) { return Math.max(a, Math.min(b, v)); }
function lerp(a, b, t) { return a + (b - a) * t; }
function smoothstep(a, b, v) { const t = clamp((v - a) / (b - a), 0, 1); return t * t * (3 - 2 * t); }
function damp(a, b, lambda, dt) { return lerp(a, b, 1 - Math.exp(-lambda * dt)); }
function rand(a = 0, b = 1) { return a + Math.random() * (b - a); }
function randInt(a, b) { return Math.floor(rand(a, b + 1)); }
function pick(arr) { return arr[Math.floor(Math.random() * arr.length)]; }
function mulberry32(seed) {
  let a = seed >>> 0;
  return function () {
    a |= 0; a = (a + 0x6D2B79F5) | 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}
function rngRange(rng, a, b) { return a + rng() * (b - a); }
function v3(x, y, z) { return new THREE.Vector3(x, y, z); }
function col(hex) { return new THREE.Color(hex); }
function hexToLinear(hex) { return new THREE.Color(hex); }
function dampAngle(a, b, lambda, dt) {
  let d = (b - a + PI) % TAU - PI;
  if (d < -PI) d += TAU;
  return a + d * (1 - Math.exp(-lambda * dt));
}
function easeInOutCubic(t) { return t < 0.5 ? 4 * t * t * t : 1 - Math.pow(-2 * t + 2, 3) / 2; }
function easeOutCubic(t) { return 1 - Math.pow(1 - t, 3); }
function easeInOutQuint(t) { return t < 0.5 ? 16 * t * t * t * t * t : 1 - Math.pow(-2 * t + 2, 5) / 2; }

function mesh(geo, mat, x = 0, y = 0, z = 0, cast = true, receive = true) {
  const m = new THREE.Mesh(geo, mat);
  m.position.set(x, y, z);
  m.castShadow = cast;
  m.receiveShadow = receive;
  return m;
}

function makeCanvasTexture(w, h, draw, options = {}) {
  const c = document.createElement('canvas');
  c.width = w; c.height = h;
  const ctx = c.getContext('2d');
  draw(ctx, w, h);
  const tex = new THREE.CanvasTexture(c);
  tex.wrapS = tex.wrapT = options.repeat ? THREE.RepeatWrapping : THREE.ClampToEdgeWrapping;
  if (options.repeat) tex.repeat.set(options.repeat[0], options.repeat[1]);
  if (options.srgb !== false) tex.encoding = THREE.sRGBEncoding;
  tex.anisotropy = Math.min(8, renderer.capabilities.getMaxAnisotropy());
  tex.needsUpdate = true;
  return tex;
}

function roundedRectShape(w, h, r) {
  const s = new THREE.Shape();
  const x = -w / 2, y = -h / 2;
  const rr = Math.min(r, Math.min(w, h) / 2);
  s.moveTo(x + rr, y);
  s.lineTo(x + w - rr, y);
  s.quadraticCurveTo(x + w, y, x + w, y + rr);
  s.lineTo(x + w, y + h - rr);
  s.quadraticCurveTo(x + w, y + h, x + w - rr, y + h);
  s.lineTo(x + rr, y + h);
  s.quadraticCurveTo(x, y + h, x, y + h - rr);
  s.lineTo(x, y + rr);
  s.quadraticCurveTo(x, y, x + rr, y);
  return s;
}

function roundedBoxGeo(w, h, d, r = 0.12, bevel = 0.035) {
  const b = Math.max(0, Math.min(bevel, w * .22, h * .22, d * .22));
  const shape = roundedRectShape(Math.max(.01, w - b * 2), Math.max(.01, h - b * 2), Math.max(.005, r - b));
  const geo = new THREE.ExtrudeGeometry(shape, {
    depth: Math.max(0.01, d - b * 2),
    bevelEnabled: b > 0,
    bevelSegments: 3,
    steps: 1,
    bevelSize: b,
    bevelThickness: b,
    curveSegments: 8
  });
  geo.center();
  return geo;
}

function roundedBox(w, h, d, r, material, bevel = 0.035) {
  return new THREE.Mesh(roundedBoxGeo(w, h, d, r, bevel), material);
}

function canvasPlane(tex, w, h, matOptions = {}) {
  const material = new THREE.MeshBasicMaterial({
    map: tex,
    transparent: !!matOptions.transparent,
    side: matOptions.side || THREE.FrontSide,
    depthWrite: matOptions.depthWrite !== false,
    toneMapped: false,
    ...matOptions
  });
  return new THREE.Mesh(new THREE.PlaneGeometry(w, h), material);
}

function makeTube(points, radius, mat, tubularSegments = 32, radialSegments = 5) {
  const curve = new THREE.CatmullRomCurve3(points);
  return new THREE.Mesh(new THREE.TubeGeometry(curve, tubularSegments, radius, radialSegments, false), mat);
}

function addEdges(m, color = 0x2a3a38, opacity = 0.35) {
  const edges = new THREE.LineSegments(
    new THREE.EdgesGeometry(m.geometry, 32),
    new THREE.LineBasicMaterial({ color, transparent: true, opacity })
  );
  m.add(edges);
  return edges;
}

// ── procedural textures ────────────────────────────────────────────────
const TEX = {};

function buildTextures() {
  TEX.wood = makeCanvasTexture(512, 512, (ctx, w, h) => {
    ctx.fillStyle = '#8b6849'; ctx.fillRect(0, 0, w, h);
    const rng = mulberry32(117);
    for (let i = 0; i < 90; i++) {
      const y = rng() * h;
      ctx.strokeStyle = `rgba(${rng() > .5 ? '48,28,18' : '214,178,130'},${.03 + rng() * .1})`;
      ctx.lineWidth = .4 + rng() * 2.4;
      ctx.beginPath();
      for (let x = 0; x <= w; x += 12) {
        const yy = y + Math.sin(x * .02 + i * 1.7) * (2 + rng() * 3);
        if (x === 0) ctx.moveTo(x, yy); else ctx.lineTo(x, yy);
      }
      ctx.stroke();
    }
    for (let i = 0; i < 7; i++) {
      const x = rng() * w, y = rng() * h;
      const g = ctx.createRadialGradient(x, y, 0, x, y, 9 + rng() * 18);
      g.addColorStop(0, 'rgba(48,25,13,.28)'); g.addColorStop(1, 'rgba(48,25,13,0)');
      ctx.fillStyle = g; ctx.beginPath(); ctx.arc(x, y, 26, 0, TAU); ctx.fill();
    }
  }, { repeat: [2, 2] });

  TEX.plaster = makeCanvasTexture(512, 512, (ctx, w, h) => {
    ctx.fillStyle = '#ede2cd'; ctx.fillRect(0, 0, w, h);
    const rng = mulberry32(92);
    for (let i = 0; i < 4200; i++) {
      const v = rng();
      ctx.fillStyle = v > .5 ? `rgba(120,105,82,${.015 + rng() * .035})` : `rgba(255,252,240,${.02 + rng() * .05})`;
      ctx.fillRect(rng() * w, rng() * h, .6 + rng() * 2, .6 + rng() * 2);
    }
    for (let i = 0; i < 10; i++) {
      const x = rng() * w, y = rng() * h * .65;
      const g = ctx.createLinearGradient(x, y, x, y + 40 + rng() * 100);
      g.addColorStop(0, 'rgba(125,105,76,.055)'); g.addColorStop(1, 'rgba(125,105,76,0)');
      ctx.fillStyle = g; ctx.fillRect(x, y, 2 + rng() * 8, 40 + rng() * 100);
    }
  }, { repeat: [1.5, 1.5] });

  TEX.stone = makeCanvasTexture(512, 512, (ctx, w, h) => {
    ctx.fillStyle = '#8f8e83'; ctx.fillRect(0, 0, w, h);
    const rng = mulberry32(200);
    for (let i = 0; i < 1200; i++) {
      const v = rng();
      ctx.fillStyle = v > .5 ? `rgba(50,55,52,${.02 + rng() * .09})` : `rgba(220,217,198,${.02 + rng() * .09})`;
      const s = 1 + rng() * 7;
      ctx.beginPath(); ctx.ellipse(rng() * w, rng() * h, s, s * .5, rng() * PI, 0, TAU); ctx.fill();
    }
    ctx.strokeStyle = 'rgba(45,48,43,.22)'; ctx.lineWidth = 1;
    for (let i = 0; i < 9; i++) {
      let x = rng() * w, y = rng() * h;
      ctx.beginPath(); ctx.moveTo(x, y);
      for (let j = 0; j < 5; j++) { x += (rng() - .5) * 32; y += rng() * 18; ctx.lineTo(x, y); }
      ctx.stroke();
    }
  }, { repeat: [2, 2] });

  TEX.sand = makeCanvasTexture(512, 512, (ctx, w, h) => {
    ctx.fillStyle = '#ddc9a2'; ctx.fillRect(0, 0, w, h);
    const rng = mulberry32(31);
    for (let i = 0; i < 9000; i++) {
      const v = rng();
      ctx.fillStyle = v > .5 ? `rgba(255,245,219,${.025 + rng() * .1})` : `rgba(106,88,58,${.02 + rng() * .07})`;
      ctx.fillRect(rng() * w, rng() * h, .5 + rng() * 1.8, .5 + rng() * 1.8);
    }
    for (let i = 0; i < 26; i++) {
      ctx.strokeStyle = `rgba(110,90,58,${.03 + rng() * .05})`;
      ctx.lineWidth = .6 + rng() * 1.3;
      ctx.beginPath();
      const y = rng() * h;
      for (let x = 0; x <= w; x += 8) {
        const yy = y + Math.sin(x * .035 + i * 2.1) * (3 + rng() * 4);
        if (x === 0) ctx.moveTo(x, yy); else ctx.lineTo(x, yy);
      }
      ctx.stroke();
    }
  }, { repeat: [4, 4] });

  TEX.foam = makeCanvasTexture(512, 256, (ctx, w, h) => {
    ctx.clearRect(0, 0, w, h);
    const rng = mulberry32(77);
    for (let i = 0; i < 260; i++) {
      const x = rng() * w, y = rng() * h;
      const rx = 3 + rng() * 32, ry = .5 + rng() * 2.2;
      const g = ctx.createRadialGradient(x, y, 0, x, y, rx);
      g.addColorStop(0, `rgba(255,255,255,${.2 + rng() * .5})`);
      g.addColorStop(.5, `rgba(235,255,255,${.12 + rng() * .2})`);
      g.addColorStop(1, 'rgba(255,255,255,0)');
      ctx.fillStyle = g;
      ctx.save(); ctx.translate(x, y); ctx.scale(1, ry / rx); ctx.beginPath(); ctx.arc(0, 0, rx, 0, TAU); ctx.fill(); ctx.restore();
    }
  }, { repeat: [1, 1] });

  TEX.petal = makeCanvasTexture(256, 256, (ctx, w, h) => {
    ctx.clearRect(0, 0, w, h);
    ctx.translate(w / 2, h / 2);
    for (let i = 0; i < 5; i++) {
      ctx.save(); ctx.rotate(i / 5 * TAU);
      const g = ctx.createLinearGradient(0, -10, 0, -105);
      g.addColorStop(0, 'rgba(255,222,232,.98)');
      g.addColorStop(.65, 'rgba(255,241,244,.98)');
      g.addColorStop(1, 'rgba(255,255,255,.9)');
      ctx.fillStyle = g;
      ctx.beginPath();
      ctx.moveTo(0, -8);
      ctx.bezierCurveTo(-38, -34, -44, -86, 0, -108);
      ctx.bezierCurveTo(44, -86, 38, -34, 0, -8);
      ctx.fill();
      ctx.restore();
    }
    ctx.fillStyle = 'rgba(237,164,176,.8)';
    ctx.beginPath(); ctx.arc(0, 0, 10, 0, TAU); ctx.fill();
    for (let i = 0; i < 8; i++) {
      ctx.save(); ctx.rotate(i / 8 * TAU);
      ctx.strokeStyle = 'rgba(218,137,155,.5)'; ctx.lineWidth = 1.2;
      ctx.beginPath(); ctx.moveTo(0, 0); ctx.lineTo(0, -18); ctx.stroke();
      ctx.restore();
    }
  });

  TEX.singlePetal = makeCanvasTexture(128, 192, (ctx, w, h) => {
    ctx.clearRect(0, 0, w, h);
    const g = ctx.createLinearGradient(0, 20, 0, h - 20);
    g.addColorStop(0, 'rgba(255,250,250,.98)');
    g.addColorStop(.6, 'rgba(255,219,229,.98)');
    g.addColorStop(1, 'rgba(241,169,188,.92)');
    ctx.fillStyle = g;
    ctx.beginPath();
    ctx.moveTo(w * .5, h * .9);
    ctx.bezierCurveTo(w * .1, h * .62, w * .18, h * .2, w * .5, h * .06);
    ctx.bezierCurveTo(w * .82, h * .2, w * .9, h * .62, w * .5, h * .9);
    ctx.fill();
    ctx.strokeStyle = 'rgba(219,135,154,.35)'; ctx.lineWidth = 1.4;
    ctx.beginPath(); ctx.moveTo(w * .5, h * .82); ctx.quadraticCurveTo(w * .58, h * .48, w * .5, h * .15); ctx.stroke();
  });

  TEX.glow = makeCanvasTexture(128, 128, (ctx, w, h) => {
    const g = ctx.createRadialGradient(w / 2, h / 2, 0, w / 2, h / 2, w / 2);
    g.addColorStop(0, 'rgba(255,255,255,1)');
    g.addColorStop(.22, 'rgba(255,246,220,.78)');
    g.addColorStop(.6, 'rgba(255,225,180,.18)');
    g.addColorStop(1, 'rgba(255,220,180,0)');
    ctx.fillStyle = g; ctx.fillRect(0, 0, w, h);
  });

  TEX.cloud = [];
  for (let n = 0; n < 3; n++) {
    TEX.cloud.push(makeCloudTexture(440 + n * 29, n));
  }

  TEX.foamRibbon = makeCanvasTexture(1024, 256, (ctx, w, h) => {
    ctx.clearRect(0, 0, w, h);
    const rng = mulberry32(510);
    for (let i = 0; i < 700; i++) {
      const x = rng() * w;
      const y = h * (.2 + rng() * .65);
      const r = 3 + rng() * 28;
      const g = ctx.createRadialGradient(x, y, 0, x, y, r);
      g.addColorStop(0, `rgba(255,255,255,${.18 + rng() * .5})`);
      g.addColorStop(.55, `rgba(235,253,255,${.1 + rng() * .18})`);
      g.addColorStop(1, 'rgba(255,255,255,0)');
      ctx.fillStyle = g;
      ctx.save(); ctx.translate(x, y); ctx.scale(1.6 + rng() * 2.5, .3 + rng() * .5);
      ctx.beginPath(); ctx.arc(0, 0, r, 0, TAU); ctx.fill(); ctx.restore();
    }
  }, { repeat: [3, 1] });

  TEX.foamRibbon.wrapT = THREE.ClampToEdgeWrapping;
}

function makeCloudTexture(size, seed) {
  return makeCanvasTexture(size, Math.round(size * 0.68), (ctx, w, h) => {
    ctx.clearRect(0, 0, w, h);
    const rng = mulberry32(800 + seed * 77);
    const puffs = [];
    const count = 58;
    for (let i = 0; i < count; i++) {
      const a = rng() * TAU;
      const rr = Math.pow(rng(), .58);
      const x = w * .5 + Math.cos(a) * rr * w * .36;
      const y = h * .58 + Math.sin(a) * rr * h * .23 - Math.pow(rng(), 1.5) * h * .2;
      const r = w * (.06 + rng() * .12) * (1.1 - rr * .35);
      puffs.push({ x, y, r, shade: clamp((y / h - .2) / .6, 0, 1) + rng() * .1 });
    }
    puffs.sort((a, b) => b.y - a.y);
    for (const p of puffs) {
      const g = ctx.createRadialGradient(p.x, p.y - p.r * .22, p.r * .04, p.x, p.y, p.r);
      const shade = clamp(p.shade, 0, 1);
      const cr = Math.round(255 - shade * 54);
      const cg = Math.round(250 - shade * 54);
      const cb = Math.round(242 - shade * 42);
      g.addColorStop(0, `rgba(255,255,250,.92)`);
      g.addColorStop(.34, `rgba(${cr},${cg},${cb},.8)`);
      g.addColorStop(.72, `rgba(${cr - 20},${cg - 22},${cb - 14},.34)`);
      g.addColorStop(1, `rgba(${cr - 28},${cg - 30},${cb - 20},0)`);
      ctx.fillStyle = g;
      ctx.beginPath(); ctx.arc(p.x, p.y, p.r, 0, TAU); ctx.fill();
    }
    // a few high, crisp billows
    for (let i = 0; i < 16; i++) {
      const x = w * (.25 + rng() * .5), y = h * (.24 + rng() * .18), r = w * (.04 + rng() * .07);
      const g = ctx.createRadialGradient(x, y, 0, x, y, r);
      g.addColorStop(0, 'rgba(255,255,255,.9)');
      g.addColorStop(.55, 'rgba(255,251,244,.6)');
      g.addColorStop(1, 'rgba(255,248,240,0)');
      ctx.fillStyle = g; ctx.beginPath(); ctx.arc(x, y, r, 0, TAU); ctx.fill();
    }
    // feather the outer edge
    const feather = ctx.createRadialGradient(w / 2, h / 2, w * .18, w / 2, h / 2, w * .52);
    feather.addColorStop(0, 'rgba(0,0,0,0)');
    feather.addColorStop(1, 'rgba(0,0,0,.32)');
    ctx.globalCompositeOperation = 'destination-out';
    ctx.fillStyle = feather; ctx.fillRect(0, 0, w, h);
    ctx.globalCompositeOperation = 'source-over';
  });
}

// ── shared materials ───────────────────────────────────────────────────
const M = {};
function buildMaterials() {
  M.woodDark = new THREE.MeshStandardMaterial({ map: TEX.wood, color: 0x5c4330, roughness: .72, metalness: .02 });
  M.wood = new THREE.MeshStandardMaterial({ map: TEX.wood, color: 0xb48c61, roughness: .64, metalness: .02 });
  M.woodPale = new THREE.MeshStandardMaterial({ map: TEX.wood, color: 0xd6b98d, roughness: .66, metalness: .01 });
  M.plaster = new THREE.MeshStandardMaterial({ map: TEX.plaster, color: 0xf3e9d6, roughness: .92, metalness: 0 });
  M.stone = new THREE.MeshStandardMaterial({ map: TEX.stone, color: 0x9a9a8e, roughness: .92, metalness: .02 });
  M.stoneDark = new THREE.MeshStandardMaterial({ map: TEX.stone, color: 0x626c67, roughness: .95, metalness: .02 });
  M.concrete = new THREE.MeshStandardMaterial({ color: 0xc8c0ae, roughness: .88, metalness: .02 });
  M.concreteDark = new THREE.MeshStandardMaterial({ color: 0x8f938a, roughness: .9, metalness: .02 });
  M.copper = new THREE.MeshStandardMaterial({ color: 0x2d6661, roughness: .54, metalness: .42 });
  M.copperEdge = new THREE.MeshStandardMaterial({ color: 0x4c8378, roughness: .42, metalness: .5 });
  M.teal = new THREE.MeshStandardMaterial({ color: 0x1d5655, roughness: .44, metalness: .38 });
  M.tealDark = new THREE.MeshStandardMaterial({ color: 0x153d3e, roughness: .5, metalness: .3 });
  M.gold = new THREE.MeshStandardMaterial({ color: 0xc9a45c, roughness: .26, metalness: .88, envMapIntensity: 1.35 });
  M.brass = new THREE.MeshStandardMaterial({ color: 0xa57d3e, roughness: .33, metalness: .8, envMapIntensity: 1.2 });
  M.iron = new THREE.MeshStandardMaterial({ color: 0x3d4848, roughness: .5, metalness: .65 });
  M.rail = new THREE.MeshStandardMaterial({ color: 0x9ba6a4, roughness: .22, metalness: .95, envMapIntensity: 1.4 });
  M.railRust = new THREE.MeshStandardMaterial({ color: 0x54483c, roughness: .76, metalness: .45 });
  M.sleeper = new THREE.MeshStandardMaterial({ map: TEX.wood, color: 0x4a3c2d, roughness: .9, metalness: .02 });
  M.grass = new THREE.MeshStandardMaterial({ color: 0x678a57, roughness: .94, metalness: 0 });
  M.leaf = new THREE.MeshStandardMaterial({ color: 0x4f7752, roughness: .9, metalness: 0, side: THREE.DoubleSide });
  M.rock = new THREE.MeshStandardMaterial({ color: 0x74776f, roughness: .95, metalness: .02 });
  M.rockDark = new THREE.MeshStandardMaterial({ color: 0x4d5a58, roughness: .97, metalness: .01 });
  M.sand = new THREE.MeshStandardMaterial({ map: TEX.sand, color: 0xe4d1aa, roughness: .95, metalness: 0 });
  M.white = new THREE.MeshStandardMaterial({ color: 0xf2eee2, roughness: .62, metalness: .02 });
  M.black = new THREE.MeshStandardMaterial({ color: 0x162225, roughness: .55, metalness: .18 });
  M.red = new THREE.MeshStandardMaterial({ color: 0x9f3f36, roughness: .56, metalness: .1 });
  M.yellow = new THREE.MeshStandardMaterial({ color: 0xd7b85c, roughness: .6, metalness: .08 });
  M.glass = new THREE.MeshPhysicalMaterial({
    color: 0xbfe5e6, roughness: .055, metalness: 0, transparent: true, opacity: .24,
    transmission: 0, side: THREE.DoubleSide, depthWrite: false, envMapIntensity: 1.5,
    clearcoat: 1, clearcoatRoughness: .04
  });
  M.darkGlass = new THREE.MeshPhysicalMaterial({
    color: 0x143f4a, roughness: .1, metalness: .08, transparent: true, opacity: .58,
    side: THREE.DoubleSide, depthWrite: false, envMapIntensity: 1.35, clearcoat: 1
  });
  M.canopyGlass = new THREE.MeshPhysicalMaterial({
    color: 0xd7ece5, roughness: .14, metalness: 0, transparent: true, opacity: .26,
    side: THREE.DoubleSide, depthWrite: false, envMapIntensity: 1.1
  });
  M.trainGreen = new THREE.MeshPhysicalMaterial({
    color: 0x176b5d, roughness: .28, metalness: .36, clearcoat: 1, clearcoatRoughness: .16,
    envMapIntensity: 1.3
  });
  M.trainGreenDark = new THREE.MeshPhysicalMaterial({
    color: 0x0e4f48, roughness: .32, metalness: .3, clearcoat: .8, envMapIntensity: 1.1
  });
  M.ivory = new THREE.MeshPhysicalMaterial({
    color: 0xf0e6d2, roughness: .38, metalness: .04, clearcoat: .8, clearcoatRoughness: .2,
    envMapIntensity: .9
  });
  M.trainGlass = new THREE.MeshPhysicalMaterial({
    color: 0x8fcfd3, roughness: .04, metalness: .02, transparent: true, opacity: .22,
    side: THREE.DoubleSide, depthWrite: false, envMapIntensity: 1.6, clearcoat: 1
  });
  M.interiorWood = new THREE.MeshStandardMaterial({ map: TEX.wood, color: 0xbf9564, roughness: .6, metalness: .03 });
  M.interiorCream = new THREE.MeshStandardMaterial({ color: 0xe6dcc7, roughness: .78, metalness: 0 });
  M.seat = new THREE.MeshStandardMaterial({ color: 0x2f6a5f, roughness: .78, metalness: .02 });
  M.seatPale = new THREE.MeshStandardMaterial({ color: 0xb9a477, roughness: .78, metalness: .02 });
  M.skin = new THREE.MeshStandardMaterial({ color: 0xf0cfb4, roughness: .8, metalness: 0 });
  M.hair = new THREE.MeshStandardMaterial({ color: 0x3a2d2a, roughness: .75, metalness: .02 });
  M.clothBlue = new THREE.MeshStandardMaterial({ color: 0x6d8a9e, roughness: .9, metalness: 0 });
  M.clothCream = new THREE.MeshStandardMaterial({ color: 0xd4c2a3, roughness: .9, metalness: 0 });
  M.clothRose = new THREE.MeshStandardMaterial({ color: 0xa97572, roughness: .9, metalness: 0 });
  M.flowerPink = new THREE.MeshStandardMaterial({ color: 0xf4b8c5, roughness: .8, emissive: 0x3c0b15, emissiveIntensity: .08 });
  M.flowerWhite = new THREE.MeshStandardMaterial({ color: 0xfff4e2, roughness: .8, emissive: 0x322312, emissiveIntensity: .05 });
  M.flowerYellow = new THREE.MeshStandardMaterial({ color: 0xf2cf68, roughness: .8 });
  M.flowerBlue = new THREE.MeshStandardMaterial({ color: 0x809bc7, roughness: .8 });
  M.lampWarm = new THREE.MeshStandardMaterial({ color: 0xffe1a2, emissive: 0xffbd61, emissiveIntensity: 1.2, roughness: .4 });
  M.headlight = new THREE.MeshStandardMaterial({ color: 0xfff4d7, emissive: 0xffdf9c, emissiveIntensity: 1.4, roughness: .18, metalness: .1 });
  M.tailLight = new THREE.MeshStandardMaterial({ color: 0xff6d59, emissive: 0xa52218, emissiveIntensity: 1.1, roughness: .3 });
  M.petalMat = new THREE.MeshStandardMaterial({
    map: TEX.singlePetal, transparent: false, alphaTest: .32, side: THREE.DoubleSide,
    roughness: .9, metalness: 0, color: 0xffffff
  });
  M.flowerMat = new THREE.MeshStandardMaterial({
    map: TEX.petal, transparent: false, alphaTest: .25, side: THREE.DoubleSide,
    roughness: .85, metalness: 0, color: 0xffffff
  });
  M.bark = new THREE.MeshStandardMaterial({ color: 0x5a4038, roughness: .94, metalness: .01 });
  M.barkLight = new THREE.MeshStandardMaterial({ color: 0x73564a, roughness: .92, metalness: .01 });
  M.blossom = new THREE.MeshStandardMaterial({ color: 0xffd8e1, roughness: .82, metalness: 0, flatShading: true });
  M.paper = new THREE.MeshStandardMaterial({ color: 0xf5ead2, roughness: .92, side: THREE.DoubleSide });
  M.canvasCloth = new THREE.MeshStandardMaterial({ color: 0xefe4cf, roughness: .9, side: THREE.DoubleSide });
  M.darkCloth = new THREE.MeshStandardMaterial({ color: 0x243d43, roughness: .9, side: THREE.DoubleSide });
  M.metalLight = new THREE.MeshStandardMaterial({ color: 0xd2d8d5, roughness: .28, metalness: .8, envMapIntensity: 1.2 });
}

// ── environment presets ────────────────────────────────────────────────
const TIME_PRESETS = {
  afternoon: {
    name: '午后', en: 'AFTERNOON', clock: '15:24',
    skyTop: '#3b8fce', skyMid: '#82c2e6', horizon: '#eaf2e9',
    sunColor: '#fff0c8', sunGlow: '#ffdda0', sunDir: [.55, .64, -.54],
    fog: '#cfe5de', fogDensity: .00105,
    hemiSky: '#b7e1f4', hemiGround: '#d8c3a3', hemiIntensity: .82,
    sunIntensity: 2.15, fillColor: '#8bc5e7', fillIntensity: .34, ambient: .09,
    waterDeep: '#0e718b', waterShallow: '#4dc8ba', waterHorizon: '#cde7e4',
    cloudLight: '#fffaf0', cloudShadow: '#aab8c8', cloudOpacity: .9, cloudCover: .72,
    exposure: 1.02, bloom: .3, star: 0, rain: 0,
    lamp: .14, window: .18, headlight: .28, envMap: .9, saturation: 1.06
  },
  golden: {
    name: '黄昏', en: 'GOLDEN HOUR', clock: '17:46',
    skyTop: '#426f9f', skyMid: '#d8a17c', horizon: '#f8d8a1',
    sunColor: '#ffd08a', sunGlow: '#ffb46d', sunDir: [.32, .15, -.94],
    fog: '#e6c7ab', fogDensity: .00122,
    hemiSky: '#d9b5a4', hemiGround: '#c19a77', hemiIntensity: .7,
    sunIntensity: 2.05, fillColor: '#d89a8a', fillIntensity: .34, ambient: .1,
    waterDeep: '#175b76', waterShallow: '#6db8b3', waterHorizon: '#efcfb3',
    cloudLight: '#fff0d2', cloudShadow: '#9b8298', cloudOpacity: .96, cloudCover: .8,
    exposure: 1.04, bloom: .4, star: .03, rain: 0,
    lamp: .7, window: .7, headlight: .8, envMap: .8, saturation: 1.08
  },
  blue: {
    name: '蓝调', en: 'BLUE HOUR', clock: '18:38',
    skyTop: '#1a3f6c', skyMid: '#50749a', horizon: '#d5a79d',
    sunColor: '#ffc5a0', sunGlow: '#f09b86', sunDir: [.25, .035, -.97],
    fog: '#9eabb7', fogDensity: .00132,
    hemiSky: '#6d8cb5', hemiGround: '#665b63', hemiIntensity: .52,
    sunIntensity: .55, fillColor: '#7e9dc2', fillIntensity: .28, ambient: .11,
    waterDeep: '#0e344e', waterShallow: '#3e7f93', waterHorizon: '#aeb6c5',
    cloudLight: '#d6b8ba', cloudShadow: '#6a728c', cloudOpacity: .8, cloudCover: .75,
    exposure: 1.12, bloom: .48, star: .2, rain: 0,
    lamp: 1.0, window: 1.0, headlight: 1.2, envMap: .55, saturation: 1.03
  },
  night: {
    name: '星夜', en: 'STARRY NIGHT', clock: '21:08',
    skyTop: '#06152b', skyMid: '#102947', horizon: '#345066',
    sunColor: '#d5e7ff', sunGlow: '#86a6d8', sunDir: [-.32, .5, -.8],
    fog: '#0c1b29', fogDensity: .00128,
    hemiSky: '#244267', hemiGround: '#1b242c', hemiIntensity: .38,
    sunIntensity: .42, fillColor: '#6d8bb3', fillIntensity: .18, ambient: .06,
    waterDeep: '#061b2d', waterShallow: '#1f596d', waterHorizon: '#264257',
    cloudLight: '#8da5c5', cloudShadow: '#1b2a43', cloudOpacity: .52, cloudCover: .55,
    exposure: 1.26, bloom: .56, star: 1, rain: 0,
    lamp: 1.35, window: 1.35, headlight: 1.5, envMap: .38, saturation: 1.02
  }
};

const COLOR_KEYS = ['skyTop', 'skyMid', 'horizon', 'sunColor', 'sunGlow', 'fog', 'hemiSky', 'hemiGround', 'fillColor', 'waterDeep', 'waterShallow', 'waterHorizon', 'cloudLight', 'cloudShadow'];
const NUM_KEYS = ['fogDensity', 'hemiIntensity', 'sunIntensity', 'fillIntensity', 'ambient', 'cloudOpacity', 'cloudCover', 'exposure', 'bloom', 'star', 'rain', 'lamp', 'window', 'headlight', 'envMap', 'saturation'];

function cloneEnv(src) {
  const e = {};
  for (const k of NUM_KEYS) e[k] = src[k];
  for (const k of COLOR_KEYS) e[k] = new THREE.Color(src[k]);
  e.sunDir = new THREE.Vector3(...src.sunDir).normalize();
  return e;
}

function buildEnv(timeKey, rain) {
  const p = TIME_PRESETS[timeKey];
  const e = cloneEnv(p);
  if (rain) {
    // keep rain overcast but scale the grey toward dusk/night tones when the base preset is dark
    const tmpC = new THREE.Color();
    const lumaHex = hex => { tmpC.set(hex); return tmpC.r * .2126 + tmpC.g * .7152 + tmpC.b * .0722; };
    const dayK = smoothstep(.2, .62, (lumaHex(p.skyTop) + lumaHex(p.skyMid) + lumaHex(p.horizon)) / 3);
    const dim = (dayHex, nightHex) => new THREE.Color(dayHex).lerp(new THREE.Color(nightHex), 1 - dayK);
    const graySky = dim('#788a92', '#22313d');
    const grayHorizon = dim('#c4d0ce', '#4a5d68');
    const grayWater = dim('#416f78', '#14303c');
    e.skyTop.lerp(graySky, .62);
    e.skyMid.lerp(grayHorizon, .5);
    e.horizon.lerp(grayHorizon, .55);
    e.sunColor.lerp(dim('#dfe6df', '#93a7ba'), .55);
    e.sunGlow.lerp(dim('#c6d3ce', '#7288a0'), .6);
    e.fog.lerp(grayHorizon, .55);
    e.fogDensity *= 1.65;
    e.sunIntensity *= .38;
    e.hemiIntensity *= .68;
    e.fillIntensity *= .55;
    e.ambient += .03 * dayK;
    e.waterDeep.lerp(grayWater, .48);
    e.waterShallow.lerp(dim('#6b9699', '#2a525f'), .45);
    e.waterHorizon.lerp(grayHorizon, .7);
    e.cloudLight.lerp(dim('#aeb9bd', '#3a4c5e'), .55);
    e.cloudShadow.lerp(dim('#5e6c76', '#141f2c'), .5);
    e.cloudOpacity = Math.min(1, e.cloudOpacity + .12);
    e.cloudCover = Math.min(1, e.cloudCover + .18);
    e.exposure *= .92 + (1 - dayK) * .1;
    e.bloom *= .68;
    e.star *= .08;
    e.lamp *= 1.15;
    e.window *= 1.15;
    e.headlight *= 1.25;
    e.rain = 1;
  }
  return e;
}

const envState = {
  key: 'afternoon',
  rain: false,
  current: null,
  target: null,
  dirtyEnvMap: false
};

// ── renderer / lights ──────────────────────────────────────────────────
const sunLight = new THREE.DirectionalLight(0xfff0d0, 2.15);
sunLight.position.set(80, 80, -90);
sunLight.castShadow = true;
sunLight.shadow.mapSize.set(quality.shadowSize, quality.shadowSize);
sunLight.shadow.camera.near = 1;
sunLight.shadow.camera.far = 260;
sunLight.shadow.camera.left = -54;
sunLight.shadow.camera.right = 54;
sunLight.shadow.camera.top = 54;
sunLight.shadow.camera.bottom = -54;
sunLight.shadow.bias = -.0006;
sunLight.shadow.normalBias = .025;
sunLight.shadow.radius = 2.2;
scene.add(sunLight);
scene.add(sunLight.target);

const hemiLight = new THREE.HemisphereLight(0xb7e1f4, 0xd8c3a3, .82);
scene.add(hemiLight);
const fillLight = new THREE.DirectionalLight(0x8bc5e7, .34);
fillLight.position.set(-60, 38, 60);
scene.add(fillLight);
const ambientLight = new THREE.AmbientLight(0xbfd5db, .09);
scene.add(ambientLight);

// ── sky ────────────────────────────────────────────────────────────────
const skyUniforms = {
  uTopColor: { value: new THREE.Color('#3b8fce') },
  uMidColor: { value: new THREE.Color('#82c2e6') },
  uHorizonColor: { value: new THREE.Color('#eaf2e9') },
  uSunColor: { value: new THREE.Color('#fff0c8') },
  uSunGlow: { value: new THREE.Color('#ffdda0') },
  uSunDir: { value: new THREE.Vector3(.55, .64, -.54).normalize() },
  uTime: { value: 0 },
  uStar: { value: 0 },
  uRain: { value: 0 },
  uCloudCover: { value: .72 },
  uNight: { value: 0 }
};

const skyMat = new THREE.ShaderMaterial({
  uniforms: skyUniforms,
  side: THREE.BackSide,
  depthWrite: false,
  fog: false,
  vertexShader: `
    varying vec3 vWorldPos;
    void main() {
      vec4 wp = modelMatrix * vec4(position, 1.0);
      vWorldPos = wp.xyz;
      gl_Position = projectionMatrix * viewMatrix * wp;
    }
  `,
  fragmentShader: `
    uniform vec3 uTopColor;
    uniform vec3 uMidColor;
    uniform vec3 uHorizonColor;
    uniform vec3 uSunColor;
    uniform vec3 uSunGlow;
    uniform vec3 uSunDir;
    uniform float uTime;
    uniform float uStar;
    uniform float uRain;
    uniform float uCloudCover;
    uniform float uNight;
    varying vec3 vWorldPos;

    float hash21(vec2 p) {
      p = fract(p * vec2(123.34, 456.21));
      p += dot(p, p + 45.32);
      return fract(p.x * p.y);
    }
    float noise(vec2 p) {
      vec2 i = floor(p), f = fract(p);
      f = f * f * (3.0 - 2.0 * f);
      return mix(mix(hash21(i), hash21(i + vec2(1.0, 0.0)), f.x),
                 mix(hash21(i + vec2(0.0, 1.0)), hash21(i + vec2(1.0, 1.0)), f.x), f.y);
    }
    float fbm(vec2 p) {
      float v = 0.0, a = 0.5;
      for (int i = 0; i < 5; i++) {
        v += a * noise(p);
        p = p * 2.03 + vec2(11.7, 3.1);
        a *= 0.5;
      }
      return v;
    }

    void main() {
      vec3 dir = normalize(vWorldPos - cameraPosition);
      float h = clamp(dir.y, -0.12, 1.0);
      float hh = max(h, 0.0);

      vec3 sky = mix(uHorizonColor, uMidColor, smoothstep(0.0, 0.2, hh));
      sky = mix(sky, uTopColor, smoothstep(0.1, 0.68, hh));
      sky = mix(sky, uHorizonColor * 1.02, exp(-hh * 10.0) * 0.22);

      float sunDot = max(dot(dir, uSunDir), 0.0);
      float disc = smoothstep(0.99955, 0.99988, sunDot);
      float halo = pow(sunDot, 80.0) * 0.5 + pow(sunDot, 9.0) * 0.11 + pow(sunDot, 2.0) * 0.03;
      sky += uSunColor * disc * mix(4.8, 2.2, uNight);
      sky += uSunGlow * halo * mix(1.0, 0.38, uNight);

      // long, soft cirrus streaks
      vec2 sp = dir.xz / max(dir.y + 0.055, 0.045);
      vec2 cp = sp * vec2(0.33, 0.21) + vec2(uTime * 0.0045, uTime * 0.0018);
      float warp = fbm(cp * 1.4 + vec2(2.4, 5.2));
      float cir = fbm(cp * vec2(1.6, 1.1) + warp * 0.85);
      float cirMask = smoothstep(0.55, 0.78, cir) * smoothstep(0.015, 0.19, hh) * smoothstep(0.92, 0.2, hh);
      sky = mix(sky, mix(uHorizonColor, uSunColor, 0.2 + sunDot * 0.2), cirMask * (0.11 + uRain * 0.06) * uCloudCover);

      // stars
      if (uStar > 0.015) {
        vec2 sph = vec2(atan(dir.z, dir.x) / 6.2831853 + 0.5, asin(clamp(dir.y, -1.0, 1.0)) / 3.1415926 + 0.5);
        vec2 grid = sph * vec2(1450.0, 760.0);
        vec2 id = floor(grid);
        vec2 f = fract(grid) - 0.5;
        float rnd = hash21(id);
        float star = smoothstep(0.48, 0.02, length(f)) * step(0.992, rnd);
        star *= (0.55 + 0.45 * sin(uTime * 1.7 + rnd * 41.0));
        star *= smoothstep(0.01, 0.16, dir.y) * (1.0 - cirMask * 0.9);
        sky += vec3(0.8, 0.9, 1.0) * star * uStar * 2.8;
        vec2 grid2 = sph * vec2(430.0, 240.0);
        float rnd2 = hash21(floor(grid2));
        sky += vec3(0.65, 0.8, 1.0) * smoothstep(0.52, 0.0, length(fract(grid2) - 0.5)) * step(0.9975, rnd2) * uStar * 1.4;
      }

      // faint blue-hour / rainy horizon veil
      float veil = smoothstep(0.14, 0.0, abs(dir.y - 0.02)) * (0.08 + uRain * 0.15);
      sky = mix(sky, uHorizonColor, veil * 0.5);

      gl_FragColor = vec4(sky, 1.0);
    }
  `
});
const skyDome = new THREE.Mesh(new THREE.SphereGeometry(2800, 48, 32), skyMat);
skyDome.frustumCulled = false;
skyDome.renderOrder = -100;
skyDome.layers.enable(1);
scene.add(skyDome);

// ── cloud banks ────────────────────────────────────────────────────────
const cloudMats = [];
const cloudBanks = [];
function createCloudBanks() {
  const banks = [
    { x: 250, y: 156, z: -920, s: 1.3, n: 24, seed: 1 },
    { x: -380, y: 132, z: -1060, s: 1.1, n: 20, seed: 2 },
    { x: 660, y: 124, z: -640, s: .9, n: 14, seed: 3 },
    { x: -150, y: 238, z: -1380, s: 1.45, n: 16, seed: 4 },
    { x: 260, y: 138, z: 1020, s: 1.0, n: 12, seed: 5 },
    { x: -900, y: 170, z: 160, s: .95, n: 12, seed: 6 }
  ];
  const rng = mulberry32(184);
  for (const bank of banks) {
    const group = new THREE.Group();
    group.position.set(bank.x, bank.y, bank.z);
    group.layers.enable(1);
    for (let i = 0; i < bank.n; i++) {
      const tex = TEX.cloud[(i + bank.seed) % 3];
      const mat = new THREE.SpriteMaterial({
        map: tex,
        color: 0xffffff,
        transparent: true,
        opacity: .72,
        depthWrite: false,
        fog: false,
        toneMapped: false
      });
      const sprite = new THREE.Sprite(mat);
      const a = rng() * TAU;
      const rr = Math.pow(rng(), .62);
      sprite.position.set(
        Math.cos(a) * rr * 250 * bank.s + (rng() - .5) * 60,
        Math.sin(a) * rr * 42 * bank.s + (rng() - .5) * 18,
        Math.sin(a * 1.7) * 60 * bank.s + (rng() - .5) * 80
      );
      const sc = (48 + rng() * 86) * bank.s;
      sprite.scale.set(sc, sc * .66, 1);
      sprite.userData.baseOpacity = .3 + rng() * .3;
      sprite.userData.shade = clamp(.5 - sprite.position.y / (84 * bank.s) + rng() * .28, 0, 1);
      sprite.material.opacity = 0;
      sprite.layers.enable(1);
      group.add(sprite);
      cloudMats.push(mat);
      mat.userData = { sprite };
    }
    // a bright, high-shouldered crown for the largest bank
    if (bank.s > 1.25) {
      for (let i = 0; i < 6; i++) {
        const mat = new THREE.SpriteMaterial({
          map: TEX.cloud[i % 3], color: 0xffffff, transparent: true, opacity: .6,
          depthWrite: false, fog: false, toneMapped: false
        });
        const sprite = new THREE.Sprite(mat);
        sprite.position.set((rng() - .5) * 150 * bank.s, 34 + rng() * 46, (rng() - .5) * 70);
        const sc = (40 + rng() * 56) * bank.s;
        sprite.scale.set(sc, sc * .72, 1);
        sprite.userData.baseOpacity = .3 + rng() * .24;
        sprite.userData.shade = .15 + rng() * .3;
        sprite.material.opacity = 0;
        sprite.layers.enable(1);
        group.add(sprite);
        cloudMats.push(mat);
        mat.userData = { sprite };
      }
    }
    cloudBanks.push(group);
    scene.add(group);
  }
}

function applyCloudEnvironment(e) {
  for (const mat of cloudMats) {
    const sprite = mat.userData.sprite;
    if (!sprite) continue;
    mat.color.copy(e.cloudLight).lerp(e.cloudShadow, sprite.userData.shade * .74);
    mat.opacity = sprite.userData.baseOpacity * e.cloudOpacity;
  }
}

// ── water ──────────────────────────────────────────────────────────────
let water, waterUniforms, reflectionRT, reflectionCamera, reflectionMatrix;
const waterClip = new THREE.Plane(new THREE.Vector3(0, 1, 0), 0);

function supportsHDRTargets() {
  try {
    return !!(renderer.capabilities.isWebGL2 && (
      renderer.extensions.has('EXT_color_buffer_float') ||
      renderer.extensions.has('EXT_color_buffer_half_float')
    ));
  } catch (err) {
    return false;
  }
}

function createWater() {
  const geo = new THREE.PlaneGeometry(3600, 3600, 200, 200);
  geo.rotateX(-PI / 2);
  waterUniforms = {
    uTime: { value: 0 },
    uSunDir: { value: new THREE.Vector3(.55, .64, -.54).normalize() },
    uSunColor: { value: new THREE.Color('#fff0c8') },
    uHorizonColor: { value: new THREE.Color('#cde7e4') },
    uDeepColor: { value: new THREE.Color('#0e718b') },
    uShallowColor: { value: new THREE.Color('#4dc8ba') },
    uFoamColor: { value: new THREE.Color('#f4fbf7') },
    uReflection: { value: null },
    uReflectMatrix: { value: new THREE.Matrix4() },
    uRain: { value: 0 },
    uNight: { value: 0 },
    uCloudCover: { value: .7 }
  };
  const mat = new THREE.ShaderMaterial({
    uniforms: waterUniforms,
    transparent: true,
    depthWrite: false,
    side: THREE.DoubleSide,
    vertexShader: `
      uniform float uTime;
      varying vec3 vWorldPos;
      varying vec4 vReflectCoord;
      uniform mat4 uReflectMatrix;
      void main() {
        vec3 p = position;
        float w1 = sin(p.x * .075 + uTime * .8) * .10;
        float w2 = sin(p.z * .055 - uTime * .55 + p.x * .02) * .14;
        float w3 = sin((p.x + p.z) * .17 + uTime * 1.1) * .035;
        p.y += w1 + w2 + w3;
        vec4 wp = modelMatrix * vec4(p, 1.0);
        vWorldPos = wp.xyz;
        vReflectCoord = uReflectMatrix * wp;
        gl_Position = projectionMatrix * viewMatrix * wp;
      }
    `,
    fragmentShader: `
      uniform float uTime;
      uniform vec3 uSunDir;
      uniform vec3 uSunColor;
      uniform vec3 uHorizonColor;
      uniform vec3 uDeepColor;
      uniform vec3 uShallowColor;
      uniform vec3 uFoamColor;
      uniform sampler2D uReflection;
      uniform float uRain;
      uniform float uNight;
      uniform float uCloudCover;
      varying vec3 vWorldPos;
      varying vec4 vReflectCoord;

      float hash21(vec2 p) {
        p = fract(p * vec2(123.34, 456.21));
        p += dot(p, p + 45.32);
        return fract(p.x * p.y);
      }
      float noise(vec2 p) {
        vec2 i = floor(p), f = fract(p);
        f = f * f * (3.0 - 2.0 * f);
        return mix(mix(hash21(i), hash21(i + vec2(1.0, 0.0)), f.x),
                   mix(hash21(i + vec2(0.0, 1.0)), hash21(i + vec2(1.0, 1.0)), f.x), f.y);
      }
      float fbm(vec2 p) {
        float v = 0.0, a = .5;
        for (int i = 0; i < 3; i++) { v += a * noise(p); p = p * 2.04 + 8.1; a *= .5; }
        return v;
      }

      vec2 waveGradient(vec2 p, float t) {
        vec2 g = vec2(0.0);
        g += vec2(cos(p.x * .34 + t * .9), 0.0) * .34 * .11;
        g += vec2(0.0, cos(p.y * .28 - t * .7 + p.x * .03)) * .28 * .13;
        g += vec2(cos((p.x * .8 + p.y * .22) + t * 1.5), cos((p.y * .9 + p.x * .2) - t * 1.2)) * .07;
        g += vec2(cos(p.x * 2.1 + p.y * .9 + t * 2.1), cos(p.y * 2.0 - p.x * .7 - t * 1.8)) * .018;
        g += vec2(noise(p * 3.1 + t * .25) - .5, noise(p * 3.0 - t * .22 + 17.0) - .5) * .12;
        return g;
      }

      float rainRipples(vec2 p, float t) {
        vec2 cell = floor(p * 2.2);
        vec2 f = fract(p * 2.2) - .5;
        float h = hash21(cell);
        float ph = fract(t * .7 + h);
        float ring = smoothstep(.035, .0, abs(length(f) - ph * .36)) * (1.0 - ph);
        return ring;
      }

      void main() {
        vec2 p = vWorldPos.xz;
        float t = uTime;
        vec2 grad = waveGradient(p, t);
        vec3 n = normalize(vec3(-grad.x, 1.0, -grad.y));
        vec3 viewDir = normalize(cameraPosition - vWorldPos);
        float ndv = max(dot(n, viewDir), 0.0);
        float fresnel = pow(1.0 - ndv, 4.2);
        float F = 0.035 + 0.965 * pow(1.0 - ndv, 5.0);

        vec2 ruv = vReflectCoord.xy / max(vReflectCoord.w, .0001);
        ruv += n.xz * (.035 + fresnel * .025);
        ruv = clamp(ruv, vec2(.002), vec2(.998));
        vec3 refl = texture2D(uReflection, ruv).rgb;

        float islandD = length((p - vec2(-14.0, 8.0)) / vec2(12.5, 33.0));
        float deep = smoothstep(1.1, 6.5, islandD);
        float farFade = smoothstep(70.0, 460.0, length(p - vec2(-10.0, 10.0)));
        deep = clamp(deep + farFade * .7, 0.0, 1.0);

        vec3 base = mix(uShallowColor, uDeepColor, deep);
        float causticHint = fbm(p * .22 + t * .03) * .1;
        base += causticHint * uShallowColor;

        vec3 h = normalize(uSunDir + viewDir);
        float spec = pow(max(dot(n, h), 0.0), 420.0) * 5.5;
        float glitter = pow(max(dot(n, h), 0.0), 80.0) * (0.2 + noise(p * 7.0 + t * .3) * 1.2);
        vec3 color = mix(base, refl, clamp(F * 1.15 + .05, 0.0, 1.0));
        color += uSunColor * (spec + glitter * .45);

        float foamNoise = fbm(p * 1.5 + t * .12);
        float shore = smoothstep(.10, .0, abs(islandD - 1.0)) * smoothstep(.35, .7, foamNoise);
        color = mix(color, uFoamColor, shore * .36);

        float ripples = rainRipples(p, t) * uRain;
        color += ripples * .16 * uFoamColor;
        color += n.xz.y * 0.0;

        float alpha = mix(.42, .93, deep) + F * .22 + shore * .1;
        alpha = clamp(alpha, .32, .97);

        float fogDist = length(vWorldPos.xz - cameraPosition.xz);
        float fogF = 1.0 - exp(-pow(fogDist * .00135, 2.0));
        color = mix(color, uHorizonColor, fogF * .8);
        alpha = mix(alpha, .95, fogF);

        // fine sun shimmer
        float micro = noise(p * 9.0 + vec2(t * .35, -t * .21));
        color += uSunColor * pow(max(dot(n, h), 0.0), 240.0) * micro * 1.7;

        gl_FragColor = vec4(color, alpha);
      }
    `
  });
  water = new THREE.Mesh(geo, mat);
  water.position.set(0, WATER_Y, -260);
  water.rotation.x = 0;
  water.receiveShadow = false;
  water.renderOrder = 3;
  water.frustumCulled = false;
  world.add(water);

  reflectionRT = new THREE.WebGLRenderTarget(512, 512, {
    minFilter: THREE.LinearFilter,
    magFilter: THREE.LinearFilter,
    format: THREE.RGBAFormat,
    type: supportsHDRTargets() ? THREE.HalfFloatType : THREE.UnsignedByteType,
    depthBuffer: true
  });
  reflectionRT.texture.encoding = THREE.LinearEncoding;
  reflectionCamera = new THREE.PerspectiveCamera();
  reflectionCamera.matrixAutoUpdate = true;
  reflectionMatrix = new THREE.Matrix4();
  const bias = new THREE.Matrix4().set(
    .5, 0, 0, .5,
    0, .5, 0, .5,
    0, 0, .5, .5,
    0, 0, 0, 1
  );
  waterUniforms.uReflectMatrix.value.copy(bias);
  waterUniforms.uReflection.value = reflectionRT.texture;
}

function updateReflectionCamera() {
  const camPos = camera.position;
  reflectionCamera.position.set(camPos.x, -camPos.y, camPos.z);
  const forward = camera.getWorldDirection(tmpV);
  forward.y *= -1;
  const up = tmpV2.set(0, 1, 0).applyQuaternion(camera.quaternion);
  up.y *= -1;
  reflectionCamera.up.copy(up);
  reflectionCamera.lookAt(
    reflectionCamera.position.x + forward.x,
    reflectionCamera.position.y + forward.y,
    reflectionCamera.position.z + forward.z
  );
  reflectionCamera.fov = camera.fov;
  reflectionCamera.aspect = camera.aspect;
  reflectionCamera.near = camera.near;
  reflectionCamera.far = camera.far;
  reflectionCamera.projectionMatrix.copy(camera.projectionMatrix);
  reflectionCamera.projectionMatrixInverse.copy(camera.projectionMatrixInverse);
  reflectionCamera.updateMatrixWorld();
  const bias = new THREE.Matrix4().set(
    .5, 0, 0, .5,
    0, .5, 0, .5,
    0, 0, .5, .5,
    0, 0, 0, 1
  );
  reflectionMatrix.copy(bias)
    .multiply(reflectionCamera.projectionMatrix)
    .multiply(reflectionCamera.matrixWorldInverse);
  waterUniforms.uReflectMatrix.value.copy(reflectionMatrix);
}

// ── sea floor ──────────────────────────────────────────────────────────
let seabed;
function seabedHeight(x, z) {
  const d = Math.hypot((x + 14) / 16, (z - 8) / 40);
  const shelf = smoothstep(.55, 3.6, d);
  const dunes = Math.sin(x * .24 + z * .11) * .08 + Math.sin(z * .41 - x * .17) * .055;
  return -.72 - shelf * 2.35 + dunes;
}

function createSeabed() {
  const geo = new THREE.PlaneGeometry(430, 1160, 150, 260);
  geo.rotateX(-PI / 2);
  const pos = geo.attributes.position;
  for (let i = 0; i < pos.count; i++) {
    const x = pos.getX(i), z = pos.getZ(i) - 280;
    pos.setY(i, seabedHeight(x, z));
    pos.setZ(i, z);
  }
  geo.computeVertexNormals();
  const uniforms = {
    uTime: { value: 0 },
    uSunDir: { value: new THREE.Vector3(.55, .64, -.54).normalize() },
    uSunColor: { value: new THREE.Color('#fff0c8') },
    uSand: { value: new THREE.Color('#d8c59e') },
    uSandDark: { value: new THREE.Color('#a99772') },
    uWater: { value: new THREE.Color('#2c8f95') },
    uFog: { value: new THREE.Color('#cde7e4') },
    uRain: { value: 0 }
  };
  const mat = new THREE.ShaderMaterial({
    uniforms,
    vertexShader: `
      varying vec3 vWorldPos;
      varying vec3 vNormalW;
      varying vec2 vUv;
      void main() {
        vec4 wp = modelMatrix * vec4(position, 1.0);
        vWorldPos = wp.xyz;
        vNormalW = normalize(mat3(modelMatrix) * normal);
        vUv = uv;
        gl_Position = projectionMatrix * viewMatrix * wp;
      }
    `,
    fragmentShader: `
      uniform float uTime;
      uniform vec3 uSunDir;
      uniform vec3 uSunColor;
      uniform vec3 uSand;
      uniform vec3 uSandDark;
      uniform vec3 uWater;
      uniform vec3 uFog;
      uniform float uRain;
      varying vec3 vWorldPos;
      varying vec3 vNormalW;
      varying vec2 vUv;

      float hash21(vec2 p) {
        p = fract(p * vec2(123.34, 456.21));
        p += dot(p, p + 45.32);
        return fract(p.x * p.y);
      }
      float noise(vec2 p) {
        vec2 i = floor(p), f = fract(p);
        f = f * f * (3.0 - 2.0 * f);
        return mix(mix(hash21(i), hash21(i + vec2(1.0, 0.0)), f.x),
                   mix(hash21(i + vec2(0.0, 1.0)), hash21(i + vec2(1.0, 1.0)), f.x), f.y);
      }
      float fbm(vec2 p) {
        float v = 0.0, a = .5;
        for (int i = 0; i < 3; i++) { v += a * noise(p); p = p * 2.1 + 5.0; a *= .5; }
        return v;
      }
      float caustic(vec2 p, float t) {
        vec2 q = p * .62;
        float n1 = sin(q.x * 1.35 + sin(q.y * 1.1 + t * .45) * 1.55 + t * .32);
        float n2 = sin(q.y * 1.5 + sin(q.x * 1.2 - t * .38) * 1.45 - t * .27);
        float n3 = sin((q.x + q.y) * .95 + sin((q.x - q.y) * .8 + t * .3) * 1.2);
        float ridge = abs(n1 + n2 * .68 + n3 * .42) * .48;
        float lines = 1.0 - smoothstep(0.0, .44, ridge);
        return pow(lines, 2.6);
      }
      void main() {
        vec2 p = vWorldPos.xz;
        float grain = noise(p * 9.0) * .5 + noise(p * 37.0) * .3;
        float ripples = sin(p.x * 2.6 + p.y * .6) * .5 + .5;
        float wet = smoothstep(-1.9, -.55, vWorldPos.y);
        vec3 sand = mix(uSandDark, uSand, wet * .6 + .2);
        sand *= .82 + grain * .28 + ripples * .035;

        vec3 n = normalize(vNormalW + vec3(cos(p.x * 2.1 + p.y) * .055, 0.0, sin(p.y * 2.7 - p.x) * .055));
        float ndl = max(dot(n, uSunDir), 0.0);
        float c = caustic(p * .85, uTime * .34) * (0.5 + uRain * .2);
        float c2 = caustic(p * 1.35 + 5.0, uTime * .27) * .5;
        vec3 color = sand * (.42 + ndl * .62) + uSunColor * (c + c2) * .22 * wet;
        color += uWater * (1.0 - wet) * .32;

        float dist = length(vWorldPos.xz - cameraPosition.xz);
        float fogF = 1.0 - exp(-pow(dist * .0017, 2.0));
        color = mix(color, uFog, fogF * .9);
        gl_FragColor = vec4(color, 1.0);
      }
    `
  });
  seabed = new THREE.Mesh(geo, mat);
  seabed.position.z = 0;
  seabed.receiveShadow = false;
  seabed.frustumCulled = false;
  world.add(seabed);
  seabed.userData.uniforms = uniforms;
}

// ── island, shore and rocks ────────────────────────────────────────────
const islandCenter = new THREE.Vector2(-14, 8);
const islandRadii = new THREE.Vector2(12.5, 33);
let shoreFoam, shoreFoamTexture;

function islandOutline(inset = 0, segments = 96, seed = 1) {
  const pts = [];
  const rng = mulberry32(seed);
  const noiseA = rng() * 10;
  for (let i = 0; i < segments; i++) {
    const a = i / segments * TAU;
    const wobble = 1 + Math.sin(a * 3.0 + noiseA) * .035 + Math.sin(a * 7.0 + 1.4) * .018 + Math.sin(a * 13.0) * .009;
    let rx = islandRadii.x * wobble - inset;
    let rz = islandRadii.y * wobble - inset;
    // keep the rail corridor clear
    if (Math.cos(a) > .2) rx *= .92;
    pts.push(new THREE.Vector2(
      islandCenter.x + Math.cos(a) * rx,
      islandCenter.y + Math.sin(a) * rz
    ));
  }
  return pts;
}

function createIsland() {
  const outline = islandOutline(0, 96, 7);
  const shape = new THREE.Shape();
  outline.forEach((p, i) => { if (i === 0) shape.moveTo(p.x, p.y); else shape.lineTo(p.x, p.y); });
  shape.closePath();
  const geo = new THREE.ExtrudeGeometry(shape, {
    depth: 3.1, bevelEnabled: true, bevelSegments: 2, steps: 1,
    bevelSize: .25, bevelThickness: .2, curveSegments: 1
  });
  geo.rotateX(PI / 2);
  geo.computeVertexNormals();
  const groundMat = new THREE.MeshStandardMaterial({ map: TEX.sand, color: 0xaeb184, roughness: .94, metalness: 0 });
  const island = new THREE.Mesh(geo, [groundMat, M.stoneDark]);
  island.position.y = .92;
  island.castShadow = true;
  island.receiveShadow = true;
  world.add(island);

  // soft sandy rim and damp stone edge
  const inner = islandOutline(.7, 96, 7);
  const rimGeo = new THREE.BufferGeometry();
  const positions = [], uvs = [], indices = [];
  for (let i = 0; i < outline.length; i++) {
    const a = outline[i], b = inner[i];
    positions.push(a.x, .955, a.y, b.x, .952, b.y);
    uvs.push(i / outline.length * 4, 0, i / outline.length * 4, 1);
    const n = (i + 1) % outline.length;
    indices.push(i * 2, n * 2, i * 2 + 1, n * 2, n * 2 + 1, i * 2 + 1);
  }
  rimGeo.setAttribute('position', new THREE.Float32BufferAttribute(positions, 3));
  rimGeo.setAttribute('uv', new THREE.Float32BufferAttribute(uvs, 2));
  rimGeo.setIndex(indices);
  rimGeo.computeVertexNormals();
  const rim = new THREE.Mesh(rimGeo, new THREE.MeshStandardMaterial({
    map: TEX.sand, color: 0xd8c49b, roughness: .93, metalness: 0
  }));
  rim.receiveShadow = true;
  world.add(rim);

  // animated foam collar
  const outer = islandOutline(-1.3, 96, 7);
  const foamGeo = new THREE.BufferGeometry();
  const fp = [], fu = [], fi = [];
  for (let i = 0; i < outer.length; i++) {
    const a = outer[i], b = outline[i];
    fp.push(a.x, .045, a.y, b.x, .055, b.y);
    fu.push(i / outer.length * 6, 0, i / outer.length * 6, 1);
    const n = (i + 1) % outer.length;
    fi.push(i * 2, n * 2, i * 2 + 1, n * 2, n * 2 + 1, i * 2 + 1);
  }
  foamGeo.setAttribute('position', new THREE.Float32BufferAttribute(fp, 3));
  foamGeo.setAttribute('uv', new THREE.Float32BufferAttribute(fu, 2));
  foamGeo.setIndex(fi);
  foamGeo.computeVertexNormals();
  shoreFoamTexture = TEX.foamRibbon.clone();
  shoreFoamTexture.needsUpdate = true;
  const foamMat = new THREE.MeshBasicMaterial({
    map: shoreFoamTexture, transparent: true, opacity: .52, depthWrite: false,
    side: THREE.DoubleSide, toneMapped: false, color: 0xeaffff
  });
  shoreFoam = new THREE.Mesh(foamGeo, foamMat);
  shoreFoam.renderOrder = 4;
  world.add(shoreFoam);

  // rocks along the shore
  const rockGeo = makeRockGeometry(9);
  const rng = mulberry32(401);
  for (let i = 0; i < 22; i++) {
    const idx = Math.floor(rng() * outline.length);
    const p = outline[idx];
    const side = new THREE.Vector2(p.x - islandCenter.x, p.y - islandCenter.y).normalize();
    const r = .4 + rng() * 1.4;
    const rock = new THREE.Mesh(rockGeo, rng() > .5 ? M.rock : M.rockDark);
    rock.position.set(p.x + side.x * .4, .08 + rng() * .35, p.y + side.y * .4);
    rock.scale.set(r * (1.2 + rng()), r * (.55 + rng() * .55), r * (1.0 + rng() * .8));
    rock.rotation.set(rng() * .4, rng() * TAU, rng() * .3);
    rock.castShadow = true; rock.receiveShadow = true;
    world.add(rock);
  }

  // stepping stones and a sandy path through the garden
  const pathMat = new THREE.MeshStandardMaterial({ map: TEX.stone, color: 0xb9b29c, roughness: .94 });
  for (let i = 0; i < 9; i++) {
    const s = new THREE.Mesh(new THREE.CylinderGeometry(.38, .42, .07, 7), pathMat);
    s.position.set(-14.8 + Math.sin(i * .65) * 1.8, .97, -5.5 + i * 2.6);
    s.rotation.y = i * .7;
    s.receiveShadow = true;
    world.add(s);
  }

  return island;
}

function makeRockGeometry(seed) {
  const geo = new THREE.IcosahedronGeometry(1, 2);
  const pos = geo.attributes.position;
  const rng = mulberry32(seed);
  for (let i = 0; i < pos.count; i++) {
    const x = pos.getX(i), y = pos.getY(i), z = pos.getZ(i);
    const n = 1 + Math.sin(x * 5.1 + seed) * .1 + Math.sin(z * 7.3 + y * 3.1) * .08 + (rng() - .5) * .16;
    pos.setXYZ(i, x * n, y * n * .78, z * n);
  }
  geo.computeVertexNormals();
  return geo;
}

function createUnderwaterDetails() {
  const rng = mulberry32(765);
  const rockGeo = makeRockGeometry(23);
  for (let i = 0; i < 34; i++) {
    const x = rand(-55, 55);
    const z = rand(-120, 80);
    const y = seabedHeight(x, z);
    if (y < -3.5) continue;
    const rock = new THREE.Mesh(rockGeo, rng() > .55 ? M.rock : M.rockDark);
    const s = .2 + rng() * 1.2;
    rock.position.set(x, y + s * .25, z);
    rock.scale.set(s * (1 + rng()), s * (.35 + rng() * .55), s * (1 + rng() * .8));
    rock.rotation.y = rng() * TAU;
    rock.castShadow = false; rock.receiveShadow = true;
    world.add(rock);
  }

  // starfish
  const starShape = new THREE.Shape();
  for (let i = 0; i < 10; i++) {
    const a = i / 10 * TAU - PI / 2;
    const r = i % 2 === 0 ? 1 : .42;
    const x = Math.cos(a) * r, y = Math.sin(a) * r;
    if (i === 0) starShape.moveTo(x, y); else starShape.lineTo(x, y);
  }
  starShape.closePath();
  const starGeo = new THREE.ExtrudeGeometry(starShape, { depth: .11, bevelEnabled: true, bevelSegments: 2, bevelSize: .045, bevelThickness: .03, curveSegments: 1 });
  starGeo.rotateX(-PI / 2);
  const starMat = new THREE.MeshStandardMaterial({ color: 0xd67a62, roughness: .86 });
  for (let i = 0; i < 4; i++) {
    const x = -1 + rand(-3, 5), z = rand(14, 30);
    const star = new THREE.Mesh(starGeo, starMat);
    star.scale.setScalar(rand(.17, .32));
    star.position.set(x, seabedHeight(x, z) + .08, z);
    star.rotation.y = rand(0, TAU);
    world.add(star);
  }

  // shells
  const shellMat = new THREE.MeshStandardMaterial({ color: 0xf0dfc3, roughness: .7, metalness: .03 });
  for (let i = 0; i < 13; i++) {
    const x = rand(-8, 10), z = rand(2, 38);
    const shell = new THREE.Mesh(new THREE.SphereGeometry(rand(.04, .1), 8, 5, 0, TAU, 0, PI * .5), shellMat);
    shell.scale.set(1, .35, 1);
    shell.position.set(x, seabedHeight(x, z) + .04, z);
    shell.rotation.set(rand(-.2, .2), rand(0, TAU), rand(-.2, .2));
    world.add(shell);
  }

  // seaweed ribbons
  const weedGeo = new THREE.PlaneGeometry(.18, 1.4, 1, 5);
  weedGeo.translate(0, .7, 0);
  const weedMat = new THREE.MeshStandardMaterial({ color: 0x3f725f, roughness: .9, side: THREE.DoubleSide });
  const weedCount = quality.mobile ? 80 : 180;
  const weeds = new THREE.InstancedMesh(weedGeo, weedMat, weedCount);
  const dummy = new THREE.Object3D();
  for (let i = 0; i < weedCount; i++) {
    const x = rand(-36, 22), z = rand(-70, 62);
    dummy.position.set(x, seabedHeight(x, z), z);
    dummy.rotation.y = rand(0, TAU);
    dummy.scale.set(rand(.7, 1.5), rand(.5, 1.6), 1);
    dummy.updateMatrix();
    weeds.setMatrixAt(i, dummy.matrix);
  }
  weeds.receiveShadow = false;
  world.add(weeds);
  weeds.userData.sway = true;
}

// ── track, sleepers, catenary ──────────────────────────────────────────
const TRACK_START = 190;
const TRACK_END = -720;
const trackGroup = new THREE.Group();
let catenaryWires;

function createTrack() {
  world.add(trackGroup);

  // submerged ballast bed
  const ballastMat = new THREE.MeshStandardMaterial({ map: TEX.stone, color: 0x666b62, roughness: .98 });
  const ballast = new THREE.Mesh(new THREE.BoxGeometry(3.4, .32, TRACK_START - TRACK_END), ballastMat);
  ballast.position.set(0, -.19, (TRACK_START + TRACK_END) / 2);
  ballast.receiveShadow = true;
  trackGroup.add(ballast);

  // rails
  const railLen = TRACK_START - TRACK_END;
  const railGeo = new THREE.BoxGeometry(.09, .1, railLen);
  const footGeo = new THREE.BoxGeometry(.19, .035, railLen);
  for (const side of [-1, 1]) {
    const foot = new THREE.Mesh(footGeo, M.railRust);
    foot.position.set(side * 1.02, .13, (TRACK_START + TRACK_END) / 2);
    foot.receiveShadow = true;
    trackGroup.add(foot);
    const rail = new THREE.Mesh(railGeo, M.rail);
    rail.position.set(side * 1.02, .215, (TRACK_START + TRACK_END) / 2);
    rail.castShadow = true;
    trackGroup.add(rail);
  }

  // sleepers
  const sleeperCount = Math.floor(railLen / .82);
  const sleeperGeo = new THREE.BoxGeometry(2.75, .14, .34);
  const sleepers = new THREE.InstancedMesh(sleeperGeo, M.sleeper, sleeperCount);
  const dummy = new THREE.Object3D();
  for (let i = 0; i < sleeperCount; i++) {
    const z = TRACK_START - i * .82;
    dummy.position.set(0, .045, z);
    dummy.rotation.set(0, 0, 0);
    dummy.scale.set(1, 1, 1);
    dummy.updateMatrix();
    sleepers.setMatrixAt(i, dummy.matrix);
  }
  sleepers.castShadow = true;
  sleepers.receiveShadow = true;
  trackGroup.add(sleepers);

  // stone piers holding the line above the water
  const pierCount = 190;
  const pierGeo = new THREE.BoxGeometry(.58, 1, .58);
  const piers = new THREE.InstancedMesh(pierGeo, M.stoneDark, pierCount * 2);
  const crossGeo = new THREE.BoxGeometry(3.2, .22, .34);
  const crossCount = 95;
  const crosses = new THREE.InstancedMesh(crossGeo, M.stone, crossCount);
  let pi = 0, ci = 0;
  for (let i = 0; i < pierCount; i++) {
    const z = TRACK_START - i * 4.8;
    if (z > 46) continue;
    for (const side of [-1, 1]) {
      const h = Math.max(.3, -seabedHeight(side * 1.65, z) - .12);
      dummy.position.set(side * 1.65, -.12 - h * .5, z);
      dummy.scale.set(1, h, 1);
      dummy.rotation.set(0, rand(-.1, .1), 0);
      dummy.updateMatrix();
      piers.setMatrixAt(pi++, dummy.matrix);
    }
    if (i % 2 === 0) {
      dummy.position.set(0, -.28, z);
      dummy.scale.set(1, 1, 1);
      dummy.rotation.set(0, 0, 0);
      dummy.updateMatrix();
      crosses.setMatrixAt(ci++, dummy.matrix);
    }
  }
  piers.count = pi;
  crosses.count = ci;
  piers.receiveShadow = true; crosses.receiveShadow = true;
  trackGroup.add(piers, crosses);

  // seaward catenary masts, arms and overhead line
  const poleZs = [];
  for (let z = 120; z > TRACK_END + 20; z -= 28) poleZs.push(z);
  const poleGeo = new THREE.CylinderGeometry(.075, .12, 9.1, 8);
  const poles = new THREE.InstancedMesh(poleGeo, M.tealDark, poleZs.length);
  const armGeo = new THREE.BoxGeometry(2.85, .075, .075);
  const arms = new THREE.InstancedMesh(armGeo, M.tealDark, poleZs.length);
  const braceGeo = new THREE.BoxGeometry(2.15, .045, .045);
  const braces = new THREE.InstancedMesh(braceGeo, M.tealDark, poleZs.length);
  const insulGeo = new THREE.CylinderGeometry(.085, .11, .3, 8);
  const insuls = new THREE.InstancedMesh(insulGeo, M.white, poleZs.length * 2);
  let ii = 0;
  poleZs.forEach((z, idx) => {
    dummy.position.set(2.72, 4.2, z);
    dummy.rotation.set(0, 0, 0);
    dummy.scale.set(1, 1, 1);
    dummy.updateMatrix(); poles.setMatrixAt(idx, dummy.matrix);
    dummy.position.set(1.38, 7.72, z);
    dummy.updateMatrix(); arms.setMatrixAt(idx, dummy.matrix);
    dummy.position.set(1.65, 6.8, z);
    dummy.rotation.set(0, 0, -.55);
    dummy.updateMatrix(); braces.setMatrixAt(idx, dummy.matrix);
    dummy.rotation.set(0, 0, 0);
    for (const x of [.55, 2.1]) {
      dummy.position.set(x, 7.57, z);
      dummy.updateMatrix(); insuls.setMatrixAt(ii++, dummy.matrix);
    }
  });
  poles.castShadow = true; arms.castShadow = true;
  trackGroup.add(poles, arms, braces, insuls);

  // wire geometry: two continuous lines with gentle span sag, plus droppers
  const wireVerts = [];
  for (let i = 0; i < poleZs.length - 1; i++) {
    const z0 = poleZs[i], z1 = poleZs[i + 1];
    const steps = 12;
    for (let s = 0; s < steps; s++) {
      const t0 = s / steps, t1 = (s + 1) / steps;
      const za = lerp(z0, z1, t0), zb = lerp(z0, z1, t1);
      const sagA = Math.sin(t0 * PI) * .42, sagB = Math.sin(t1 * PI) * .42;
      wireVerts.push(0, 7.55 - sagA, za, 0, 7.55 - sagB, zb);
      wireVerts.push(0, 5.68 - Math.sin(t0 * PI) * .06, za, 0, 5.68 - Math.sin(t1 * PI) * .06, zb);
    }
    for (let s = 1; s < 6; s++) {
      const t = s / 6;
      const z = lerp(z0, z1, t);
      const y0 = 7.55 - Math.sin(t * PI) * .42;
      wireVerts.push(0, y0, z, 0, 5.68 - Math.sin(t * PI) * .06, z);
    }
  }
  const wireGeo = new THREE.BufferGeometry();
  wireGeo.setAttribute('position', new THREE.Float32BufferAttribute(wireVerts, 3));
  catenaryWires = new THREE.LineSegments(wireGeo, new THREE.LineBasicMaterial({
    color: 0x253535, transparent: true, opacity: .55, depthWrite: false
  }));
  catenaryWires.frustumCulled = false;
  trackGroup.add(catenaryWires);

  // line-side signal and marker posts
  const signal = new THREE.Group();
  const sp = new THREE.Mesh(new THREE.CylinderGeometry(.06, .08, 4.2, 8), M.iron);
  sp.position.y = 2.1; sp.castShadow = true;
  signal.add(sp);
  const box = roundedBox(.42, .9, .24, .06, M.black);
  box.position.set(0, 3.65, 0); signal.add(box);
  const sigRed = new THREE.Mesh(new THREE.CircleGeometry(.09, 12), new THREE.MeshBasicMaterial({ color: 0xff4536, toneMapped: false }));
  sigRed.position.set(0, 3.82, .13); signal.add(sigRed);
  const sigGreen = new THREE.Mesh(new THREE.CircleGeometry(.09, 12), new THREE.MeshBasicMaterial({ color: 0x7dff9e, toneMapped: false }));
  sigGreen.position.set(0, 3.52, .13); signal.add(sigGreen);
  signal.position.set(2.9, .05, -54);
  trackGroup.add(signal);

  // waterline foam along the rails
  const lineFoamMat = new THREE.MeshBasicMaterial({
    map: TEX.foam, color: 0xeaffff, transparent: true, opacity: .2, depthWrite: false,
    side: THREE.DoubleSide, toneMapped: false
  });
  for (const side of [-1, 1]) {
    const foam = new THREE.Mesh(new THREE.PlaneGeometry(.5, railLen), lineFoamMat);
    foam.rotation.x = -PI / 2;
    foam.position.set(side * 1.34, .035, (TRACK_START + TRACK_END) / 2);
    foam.renderOrder = 4;
    trackGroup.add(foam);
  }
}

// ── station graphics and lettering ─────────────────────────────────────
function buildStationTextures() {
  const serif = '"Yu Mincho","YuMincho","Hiragino Mincho ProN","Noto Serif CJK SC",serif';
  const sans = '"Segoe UI","Hiragino Sans","Noto Sans CJK SC",sans-serif';

  TEX.roofTiles = makeCanvasTexture(512, 512, (ctx, w, h) => {
    ctx.fillStyle = '#2e5e59'; ctx.fillRect(0, 0, w, h);
    const rng = mulberry32(44);
    for (let row = 0; row < 18; row++) {
      const y = row * 30;
      for (let x = -30; x < w + 30; x += 34) {
        const xx = x + (row % 2) * 17;
        const g = ctx.createLinearGradient(xx, y, xx, y + 34);
        g.addColorStop(0, `rgba(96,143,132,${.25 + rng() * .15})`);
        g.addColorStop(.5, 'rgba(44,92,86,.3)');
        g.addColorStop(1, 'rgba(16,48,45,.55)');
        ctx.fillStyle = g;
        ctx.beginPath();
        ctx.roundRect(xx, y, 30, 30, 12);
        ctx.fill();
        ctx.strokeStyle = 'rgba(8,32,30,.25)'; ctx.lineWidth = 1;
        ctx.beginPath(); ctx.arc(xx + 15, y + 28, 15, PI, TAU); ctx.stroke();
      }
    }
    for (let i = 0; i < 500; i++) {
      ctx.fillStyle = `rgba(${rng() > .5 ? '130,170,152' : '16,43,40'},${rng() * .07})`;
      ctx.fillRect(rng() * w, rng() * h, 1 + rng() * 3, 1 + rng() * 3);
    }
  }, { repeat: [3, 3] });
  TEX.roofTiles.rotation = 0;

  TEX.tactile = makeCanvasTexture(128, 128, (ctx, w, h) => {
    ctx.fillStyle = '#d7b54e'; ctx.fillRect(0, 0, w, h);
    for (let y = 16; y < h; y += 24) {
      for (let x = 16; x < w; x += 24) {
        ctx.fillStyle = 'rgba(255,225,128,.55)';
        ctx.beginPath(); ctx.arc(x, y, 5.2, 0, TAU); ctx.fill();
        ctx.fillStyle = 'rgba(132,94,27,.35)';
        ctx.beginPath(); ctx.arc(x + 1.5, y + 1.5, 5.2, 0, TAU); ctx.fill();
        ctx.fillStyle = '#e7c867';
        ctx.beginPath(); ctx.arc(x, y, 4.1, 0, TAU); ctx.fill();
      }
    }
  }, { repeat: [1, 12] });

  TEX.stationSign = makeCanvasTexture(1400, 720, (ctx, w, h) => {
    ctx.fillStyle = '#f6f0e0'; ctx.fillRect(0, 0, w, h);
    ctx.strokeStyle = '#193f41'; ctx.lineWidth = 18; ctx.strokeRect(14, 14, w - 28, h - 28);
    ctx.strokeStyle = 'rgba(25,63,65,.42)'; ctx.lineWidth = 3; ctx.strokeRect(35, 35, w - 70, h - 70);
    ctx.fillStyle = '#193f41'; ctx.textAlign = 'center';
    ctx.font = `600 31px ${sans}`; ctx.letterSpacing = '12px';
    ctx.fillText('U M I  N O  S H U T E N', w / 2, 118);
    ctx.font = `500 144px ${serif}`;
    ctx.fillText('海ノ終点', w / 2, 314);
    ctx.font = `500 48px ${serif}`;
    ctx.fillText('海ノ終点駅', w / 2, 395);
    ctx.strokeStyle = '#b69b63'; ctx.lineWidth = 2;
    ctx.beginPath(); ctx.moveTo(270, 438); ctx.lineTo(w - 270, 438); ctx.stroke();
    ctx.font = `500 38px ${serif}`; ctx.fillStyle = '#345a5c';
    ctx.textAlign = 'left'; ctx.fillText('←  潮見', 120, 535);
    ctx.textAlign = 'right'; ctx.fillText('灯台前  →', w - 120, 535);
    ctx.textAlign = 'center'; ctx.fillStyle = '#193f41';
    ctx.font = `600 25px ${sans}`;
    ctx.fillText('SEASIDE  LOCAL  LINE   ·   OCEAN  TERMINUS', w / 2, 615);
    // tiny wave crest
    ctx.strokeStyle = '#b69b63'; ctx.lineWidth = 3;
    ctx.beginPath();
    for (let x = -60; x <= 60; x += 6) {
      const y = 675 + Math.sin(x * .13) * 5;
      if (x === -60) ctx.moveTo(w / 2 + x, y); else ctx.lineTo(w / 2 + x, y);
    }
    ctx.stroke();
  });

  TEX.stationBoard = makeCanvasTexture(1500, 480, (ctx, w, h) => {
    ctx.fillStyle = '#f7f1e3'; ctx.fillRect(0, 0, w, h);
    ctx.strokeStyle = '#264b4c'; ctx.lineWidth = 12; ctx.strokeRect(10, 10, w - 20, h - 20);
    ctx.textAlign = 'center'; ctx.fillStyle = '#21494b';
    ctx.font = `500 154px ${serif}`; ctx.fillText('海ノ終点', w / 2, 218);
    ctx.font = `600 27px ${sans}`; ctx.fillText('U M I  N O  S H Ū T E N', w / 2, 283);
    ctx.strokeStyle = 'rgba(33,73,75,.32)'; ctx.lineWidth = 2;
    ctx.beginPath(); ctx.moveTo(150, 325); ctx.lineTo(w - 150, 325); ctx.stroke();
    ctx.font = `500 38px ${serif}`; ctx.fillStyle = '#4e6f6e';
    ctx.textAlign = 'left'; ctx.fillText('←  潮見', 90, 407);
    ctx.textAlign = 'right'; ctx.fillText('灯台前  →', w - 90, 407);
  });

  TEX.trainDest = makeCanvasTexture(900, 210, (ctx, w, h) => {
    ctx.fillStyle = '#071b1c'; ctx.fillRect(0, 0, w, h);
    ctx.strokeStyle = 'rgba(244,219,158,.55)'; ctx.lineWidth = 3; ctx.strokeRect(8, 8, w - 16, h - 16);
    ctx.textAlign = 'center'; ctx.fillStyle = '#f6dc9d';
    ctx.font = `500 92px ${serif}`; ctx.fillText('海ノ終点', w / 2 - 60, 124);
    ctx.font = `600 24px ${sans}`; ctx.fillText('OCEAN TERMINUS', w / 2 + 235, 115);
    ctx.fillStyle = '#9cc6c1'; ctx.font = `500 22px ${sans}`;
    ctx.fillText('潮 風 号', w / 2 - 60, 172);
  });

  TEX.noren = makeCanvasTexture(1024, 512, (ctx, w, h) => {
    ctx.clearRect(0, 0, w, h);
    ctx.fillStyle = '#1b4c55'; ctx.fillRect(0, 0, w, h * .82);
    ctx.fillStyle = '#f4ecda'; ctx.fillRect(0, h * .82, w, h * .18);
    ctx.strokeStyle = 'rgba(244,236,218,.32)'; ctx.lineWidth = 3;
    for (let i = 1; i < 4; i++) { ctx.beginPath(); ctx.moveTo(w / 4 * i, 0); ctx.lineTo(w / 4 * i, h * .82); ctx.stroke(); }
    ctx.textAlign = 'center'; ctx.fillStyle = '#f4ecda';
    ctx.font = `500 112px ${serif}`;
    const chars = ['海', 'ノ', '終', '点'];
    chars.forEach((ch, i) => ctx.fillText(ch, w / 8 + i * w / 4, h * .52));
    ctx.strokeStyle = '#e6cf9e'; ctx.lineWidth = 5;
    ctx.beginPath();
    for (let x = 60; x < w - 60; x += 10) {
      const y = h * .73 + Math.sin(x * .05) * 9;
      if (x === 60) ctx.moveTo(x, y); else ctx.lineTo(x, y);
    }
    ctx.stroke();
  });

  TEX.posterA = makeCanvasTexture(560, 780, (ctx, w, h) => {
    const g = ctx.createLinearGradient(0, 0, 0, h);
    g.addColorStop(0, '#e8eee1'); g.addColorStop(.52, '#9dc9d1'); g.addColorStop(1, '#3c7d86');
    ctx.fillStyle = g; ctx.fillRect(0, 0, w, h);
    ctx.fillStyle = '#f6e6b5'; ctx.beginPath(); ctx.arc(w * .72, h * .27, 58, 0, TAU); ctx.fill();
    ctx.fillStyle = '#f5f0e4'; ctx.beginPath();
    ctx.moveTo(0, h * .62);
    ctx.bezierCurveTo(w * .25, h * .52, w * .45, h * .67, w * .7, h * .58);
    ctx.bezierCurveTo(w * .83, h * .54, w * .94, h * .59, w, h * .56);
    ctx.lineTo(w, h); ctx.lineTo(0, h); ctx.closePath(); ctx.fill();
    ctx.fillStyle = '#1d5558';
    ctx.beginPath(); ctx.moveTo(80, h * .67); ctx.lineTo(w - 70, h * .6); ctx.lineTo(w - 70, h * .65); ctx.lineTo(80, h * .72); ctx.closePath(); ctx.fill();
    ctx.fillStyle = '#f6e6b5';
    for (let i = 0; i < 9; i++) { ctx.fillRect(110 + i * 42, h * .66 - i * .6, 19, 14); }
    ctx.fillStyle = '#183f44'; ctx.textAlign = 'center';
    ctx.font = `500 58px ${serif}`; ctx.fillText('潮風の休日', w / 2, 105);
    ctx.font = `600 19px ${sans}`; ctx.fillText('A  S E A S I D E  H O L I D A Y', w / 2, 145);
    ctx.font = `500 22px ${serif}`; ctx.fillText('海ノ終点駅から、どこまでも。', w / 2, h - 58);
    ctx.strokeStyle = '#183f44'; ctx.lineWidth = 2; ctx.strokeRect(14, 14, w - 28, h - 28);
  });

  TEX.posterB = makeCanvasTexture(560, 780, (ctx, w, h) => {
    const g = ctx.createLinearGradient(0, 0, 0, h);
    g.addColorStop(0, '#1e4764'); g.addColorStop(.42, '#e3a47d'); g.addColorStop(.72, '#f6d3a1'); g.addColorStop(1, '#34656e');
    ctx.fillStyle = g; ctx.fillRect(0, 0, w, h);
    ctx.fillStyle = '#fbe3ac'; ctx.beginPath(); ctx.arc(w * .3, h * .36, 46, 0, TAU); ctx.fill();
    ctx.fillStyle = '#f2efe4'; ctx.fillRect(w * .64, h * .35, 34, 190);
    ctx.fillStyle = '#a8493c'; ctx.fillRect(w * .64, h * .4, 34, 30);
    ctx.fillRect(w * .64, h * .49, 34, 26);
    ctx.fillStyle = '#f5c984'; ctx.fillRect(w * .61, h * .33, 40, 18);
    ctx.fillStyle = 'rgba(255,244,220,.9)';
    ctx.beginPath(); ctx.moveTo(w * .655, h * .34); ctx.lineTo(w * .49, h * .35); ctx.lineTo(w * .655, h * .29); ctx.closePath(); ctx.fill();
    ctx.fillStyle = '#1c4652';
    ctx.beginPath(); ctx.moveTo(0, h * .73);
    for (let x = 0; x <= w; x += 10) ctx.lineTo(x, h * .73 + Math.sin(x * .035) * 14);
    ctx.lineTo(w, h); ctx.lineTo(0, h); ctx.closePath(); ctx.fill();
    ctx.fillStyle = '#f3ead7'; ctx.textAlign = 'center';
    ctx.font = `500 54px ${serif}`; ctx.fillText('灯台まで', w / 2, 108);
    ctx.font = `600 18px ${sans}`; ctx.fillText('T O   T H E   L I G H T H O U S E', w / 2, 147);
    ctx.font = `500 21px ${serif}`; ctx.fillText('終点の、その先へ。', w / 2, h - 62);
    ctx.strokeStyle = 'rgba(243,234,215,.55)'; ctx.lineWidth = 2; ctx.strokeRect(14, 14, w - 28, h - 28);
  });

  TEX.coffeeSign = makeCanvasTexture(760, 560, (ctx, w, h) => {
    ctx.fillStyle = '#183735'; ctx.fillRect(0, 0, w, h);
    ctx.strokeStyle = '#c8aa70'; ctx.lineWidth = 6; ctx.strokeRect(14, 14, w - 28, h - 28);
    ctx.strokeStyle = 'rgba(200,170,112,.32)'; ctx.lineWidth = 2; ctx.strokeRect(30, 30, w - 60, h - 60);
    ctx.textAlign = 'center'; ctx.fillStyle = '#f1e6cd';
    ctx.font = `500 76px ${serif}`; ctx.fillText('海風珈琲', w / 2, 150);
    ctx.font = `600 22px ${sans}`; ctx.fillText('K I S S A   U M I K A Z E', w / 2, 195);
    ctx.strokeStyle = '#c8aa70'; ctx.lineWidth = 2;
    ctx.beginPath(); ctx.moveTo(150, 235); ctx.lineTo(w - 150, 235); ctx.stroke();
    ctx.font = `400 31px ${serif}`; ctx.fillStyle = '#d9cdb4';
    ctx.fillText('海をみながら、一杯。', w / 2, 300);
    ctx.font = `400 26px ${sans}`; ctx.fillStyle = '#b6a78e';
    ctx.fillText('COFFEE   ·   SODA   ·   MILK', w / 2, 355);
    ctx.fillText('OPEN   08 : 00  —  18 : 00', w / 2, 402);
    ctx.font = `500 24px ${serif}`; ctx.fillStyle = '#c8aa70';
    ctx.fillText('潮風号、到着しましたらどうぞ。', w / 2, 470);
  });

  TEX.menu = makeCanvasTexture(420, 620, (ctx, w, h) => {
    ctx.fillStyle = '#203b38'; ctx.fillRect(0, 0, w, h);
    ctx.strokeStyle = '#d7c197'; ctx.lineWidth = 4; ctx.strokeRect(12, 12, w - 24, h - 24);
    ctx.textAlign = 'center'; ctx.fillStyle = '#f2e6cd';
    ctx.font = `500 46px ${serif}`; ctx.fillText('今日のおすすめ', w / 2, 90);
    ctx.strokeStyle = 'rgba(215,193,151,.5)'; ctx.beginPath(); ctx.moveTo(50, 120); ctx.lineTo(w - 50, 120); ctx.stroke();
    ctx.textAlign = 'left'; ctx.font = `400 27px ${serif}`; ctx.fillStyle = '#d9cdb6';
    const items = [['潮風ブレンド', '450'], ['桜ソーダ', '500'], ['海塩キャラメル', '520'], ['灯台プリン', '480'], ['駅弁・潮騒', '900']];
    items.forEach((it, i) => {
      const y = 190 + i * 70;
      ctx.fillText(it[0], 50, y);
      ctx.textAlign = 'right'; ctx.fillStyle = '#c8aa70'; ctx.fillText('¥' + it[1], w - 50, y);
      ctx.textAlign = 'left'; ctx.fillStyle = '#d9cdb6';
    });
    ctx.textAlign = 'center'; ctx.font = `400 20px ${sans}`; ctx.fillStyle = '#a9a18e';
    ctx.fillText('海ノ終点駅  名物', w / 2, h - 45);
  });

  TEX.vending = makeCanvasTexture(512, 1024, (ctx, w, h) => {
    ctx.fillStyle = '#e9e4d8'; ctx.fillRect(0, 0, w, h);
    ctx.fillStyle = '#1e5b5b'; ctx.fillRect(0, 0, w, 120);
    ctx.fillStyle = '#f3e8ce'; ctx.textAlign = 'center';
    ctx.font = `600 26px ${sans}`; ctx.fillText('T S U K I M I', w / 2, 50);
    ctx.font = `500 32px ${serif}`; ctx.fillText('潮風ドリンク', w / 2, 94);
    ctx.fillStyle = '#cae5e1'; ctx.fillRect(28, 155, w - 56, 560);
    const colors = ['#d96c57', '#e3b758', '#6295a7', '#d5d5cb', '#6b9c6d', '#b86f86'];
    for (let row = 0; row < 4; row++) {
      for (let i = 0; i < 5; i++) {
        const x = 55 + i * 86, y = 188 + row * 128;
        ctx.fillStyle = colors[(row * 5 + i) % colors.length];
        ctx.beginPath(); ctx.roundRect(x, y, 54, 92, 10); ctx.fill();
        ctx.fillStyle = 'rgba(255,255,255,.35)'; ctx.fillRect(x + 8, y + 9, 8, 64);
        ctx.fillStyle = '#f1e9da'; ctx.fillRect(x + 5, y + 68, 44, 16);
        ctx.fillStyle = '#355251'; ctx.font = `600 10px ${sans}`; ctx.fillText('COLD', x + 27, y + 80);
        ctx.fillStyle = '#e7d7b6'; ctx.fillRect(x + 13, y + 106, 28, 10);
      }
    }
    ctx.fillStyle = '#1e5b5b'; ctx.fillRect(28, 750, w - 56, 90);
    ctx.fillStyle = '#f1e8d5'; ctx.font = `500 24px ${serif}`; ctx.fillText('つめたくて、しょっぱい。', w / 2, 804);
    ctx.fillStyle = '#253b3b'; ctx.fillRect(190, 878, 132, 22);
    ctx.fillStyle = '#d5c39a'; ctx.fillRect(210, 912, 92, 34);
    ctx.fillStyle = '#305453'; ctx.font = `600 18px ${sans}`; ctx.fillText('¥ 130', w / 2, 936);
    ctx.strokeStyle = '#b7ad98'; ctx.lineWidth = 4; ctx.strokeRect(14, 14, w - 28, h - 28);
  });

  TEX.clock = makeCanvasTexture(512, 512, (ctx, w, h) => {
    ctx.clearRect(0, 0, w, h);
    ctx.fillStyle = '#f4eddd'; ctx.beginPath(); ctx.arc(w / 2, h / 2, 238, 0, TAU); ctx.fill();
    ctx.strokeStyle = '#1c4447'; ctx.lineWidth = 12; ctx.beginPath(); ctx.arc(w / 2, h / 2, 232, 0, TAU); ctx.stroke();
    ctx.strokeStyle = 'rgba(28,68,71,.4)'; ctx.lineWidth = 2; ctx.beginPath(); ctx.arc(w / 2, h / 2, 198, 0, TAU); ctx.stroke();
    ctx.fillStyle = '#1c4447'; ctx.textAlign = 'center'; ctx.textBaseline = 'middle';
    ctx.font = `600 22px ${sans}`;
    for (let i = 0; i < 12; i++) {
      const a = i / 12 * TAU - PI / 2;
      const x = w / 2 + Math.cos(a) * 168, y = h / 2 + Math.sin(a) * 168;
      ctx.save(); ctx.translate(x, y); ctx.rotate(a + PI / 2); ctx.fillText(String(i === 0 ? 12 : i), 0, 0); ctx.restore();
    }
    ctx.font = `600 14px ${sans}`; ctx.fillStyle = '#6c7772';
    ctx.fillText('UMI NO SHŪTEN', w / 2, h * .72);
    // hands: 3:24
    ctx.strokeStyle = '#1c4447'; ctx.lineCap = 'round';
    ctx.lineWidth = 13; ctx.beginPath(); ctx.moveTo(w / 2, h / 2);
    ctx.lineTo(w / 2 + Math.cos(PI * .62) * 92, h / 2 + Math.sin(PI * .62) * 92); ctx.stroke();
    ctx.lineWidth = 8; ctx.beginPath(); ctx.moveTo(w / 2, h / 2);
    ctx.lineTo(w / 2 + Math.cos(-PI * .35) * 145, h / 2 + Math.sin(-PI * .35) * 145); ctx.stroke();
    ctx.fillStyle = '#b68f4d'; ctx.beginPath(); ctx.arc(w / 2, h / 2, 14, 0, TAU); ctx.fill();
  });

  TEX.interiorWarm = makeCanvasTexture(1024, 512, (ctx, w, h) => {
    const g = ctx.createLinearGradient(0, 0, 0, h);
    g.addColorStop(0, '#5b4434'); g.addColorStop(.45, '#a57c52'); g.addColorStop(1, '#3f3027');
    ctx.fillStyle = g; ctx.fillRect(0, 0, w, h);
    ctx.fillStyle = 'rgba(255,211,143,.18)';
    for (let i = 0; i < 6; i++) { ctx.fillRect(0, 80 + i * 62, w, 12); }
    ctx.fillStyle = 'rgba(41,29,22,.55)';
    for (let i = 0; i < 5; i++) { ctx.fillRect(80 + i * 190, 40, 12, h - 80); }
    const lamp = ctx.createRadialGradient(w * .5, h * .18, 0, w * .5, h * .18, 200);
    lamp.addColorStop(0, 'rgba(255,232,176,.95)'); lamp.addColorStop(.4, 'rgba(255,196,113,.3)'); lamp.addColorStop(1, 'rgba(255,180,90,0)');
    ctx.fillStyle = lamp; ctx.fillRect(0, 0, w, h);
    ctx.fillStyle = 'rgba(247,236,211,.25)';
    ctx.font = `500 50px ${serif}`; ctx.textAlign = 'center'; ctx.fillText('海ノ終点駅', w / 2, h * .55);
  });
}

// ── station architecture ───────────────────────────────────────────────
const stationGlowMats = [];
const stationLights = [];
const stationGroup = new THREE.Group();
const platformTop = .95;
let platformSign;
let clockMesh;

function createStation() {
  world.add(stationGroup);
  createPlatform();
  createStationBuilding();
  createCanopy();
  createStationDetails();
}

function createPlatform() {
  const g = new THREE.Group();
  g.name = 'Platform';
  stationGroup.add(g);

  // stone slab and sea wall
  const slab = mesh(new THREE.BoxGeometry(5.4, 1.15, 46), M.concrete, -5.1, .37, 7);
  slab.receiveShadow = true;
  g.add(slab);
  const seaWall = mesh(new THREE.BoxGeometry(.32, 2.5, 46), M.stoneDark, -2.28, -.45, 7);
  seaWall.receiveShadow = true;
  g.add(seaWall);
  const frontTrim = mesh(new THREE.BoxGeometry(.36, .16, 46), M.stone, -2.35, .9, 7);
  frontTrim.receiveShadow = true;
  g.add(frontTrim);

  // wood deck under the canopy
  const deck = mesh(new THREE.BoxGeometry(4.75, .06, 34.5), M.wood, -5.25, .98, 7.2);
  deck.receiveShadow = true;
  g.add(deck);

  // white edge line and tactile paving
  const edge = mesh(new THREE.BoxGeometry(.14, .018, 45.4), M.white, -2.58, 1.006, 7);
  edge.receiveShadow = true;
  g.add(edge);
  const tactileMat = new THREE.MeshStandardMaterial({ map: TEX.tactile, roughness: .75, metalness: .02 });
  const tactile = mesh(new THREE.PlaneGeometry(.34, 45.2), tactileMat, -2.86, 1.008, 7, false, true);
  tactile.rotation.x = -PI / 2;
  tactile.rotation.z = 0;
  g.add(tactile);

  // weathered stone supports, visible beneath the platform
  for (let i = 0; i < 8; i++) {
    const z = -15 + i * 6.2;
    for (const x of [-3.0, -6.8]) {
      const h = Math.max(1, -seabedHeight(x, z) + .5);
      const p = mesh(new THREE.CylinderGeometry(.24, .32, h, 8), M.stoneDark, x, -h / 2 + .45, z);
      p.receiveShadow = true;
      g.add(p);
    }
  }

  // drainage grates
  for (const z of [-7, 4, 15, 24]) {
    const grate = mesh(new THREE.BoxGeometry(.5, .025, .8), M.iron, -4.0, 1.012, z, false, true);
    g.add(grate);
    for (let i = 0; i < 4; i++) {
      const bar = mesh(new THREE.BoxGeometry(.4, .012, .04), M.black, -4.0, 1.03, z - .26 + i * .17, false, false);
      g.add(bar);
    }
  }

  // garden-side stone steps
  for (let i = 0; i < 3; i++) {
    const step = mesh(new THREE.BoxGeometry(2.0, .18, .55), M.stone, -7.7, .9 - i * .17, 2.3 + i * .52);
    step.receiveShadow = true;
    g.add(step);
  }
}

function createArchWindow(width, height, z, y, options = {}) {
  const group = new THREE.Group();
  const arch = width * .48;
  const outer = new THREE.Shape();
  const hw = width / 2;
  outer.moveTo(-hw, 0);
  outer.lineTo(-hw, height - arch);
  outer.quadraticCurveTo(-hw, height, 0, height);
  outer.quadraticCurveTo(hw, height, hw, height - arch);
  outer.lineTo(hw, 0);
  outer.closePath();
  const inner = new THREE.Shape();
  const pad = .085;
  const ih = hw - pad;
  inner.moveTo(-ih, pad);
  inner.lineTo(-ih, height - arch);
  inner.quadraticCurveTo(-ih, height - pad, 0, height - pad);
  inner.quadraticCurveTo(ih, height - pad, ih, height - arch);
  inner.lineTo(ih, pad);
  inner.closePath();
  outer.holes.push(inner);
  const frameGeo = new THREE.ExtrudeGeometry(outer, { depth: .09, bevelEnabled: true, bevelSegments: 2, bevelSize: .02, bevelThickness: .015, curveSegments: 12 });
  const frame = new THREE.Mesh(frameGeo, options.frameMat || M.woodDark);
  frame.castShadow = true;
  group.add(frame);

  const glassGeo = new THREE.ShapeGeometry(inner, 24);
  const warmTex = TEX.interiorWarm;
  const warmMat = new THREE.MeshBasicMaterial({ map: warmTex, transparent: false, toneMapped: true });
  const warm = new THREE.Mesh(glassGeo, warmMat);
  warm.position.z = -.055;
  group.add(warm);
  stationGlowMats.push({ mat: warmMat, type: 'window', base: .35 });

  const glass = new THREE.Mesh(glassGeo, M.trainGlass);
  glass.position.z = .01;
  group.add(glass);

  // mullions and sill
  const mv = new THREE.Mesh(new THREE.BoxGeometry(.045, height - arch * .65, .035), options.frameMat || M.woodDark);
  mv.position.set(0, (height - arch * .65) / 2 + pad, .11);
  group.add(mv);
  const mh = new THREE.Mesh(new THREE.BoxGeometry(width - .18, .045, .035), options.frameMat || M.woodDark);
  mh.position.set(0, height * .48, .11);
  group.add(mh);
  const sill = new THREE.Mesh(new THREE.BoxGeometry(width + .22, .1, .28), M.stone);
  sill.position.set(0, -.05, .06);
  sill.castShadow = true;
  group.add(sill);

  group.position.set(-7.7, y, z);
  group.rotation.y = PI / 2;
  return group;
}

function createStationBuilding() {
  const b = new THREE.Group();
  b.name = 'StationBuilding';
  stationGroup.add(b);

  // main plaster volume
  const wall = mesh(new THREE.BoxGeometry(5.5, 4.35, 20), M.plaster, -10.45, 3.05, 7);
  wall.castShadow = true; wall.receiveShadow = true;
  b.add(wall);

  // dark timber base
  const base = mesh(new THREE.BoxGeometry(5.62, 1.2, 20.15), M.woodDark, -10.45, 1.5, 7);
  base.castShadow = true; base.receiveShadow = true;
  b.add(base);

  // corner posts and horizontal bands
  const beamMat = M.woodDark;
  for (const z of [-2.9, 2.0, 5.7, 9.4, 12.8, 16.9]) {
    const post = mesh(new THREE.BoxGeometry(.14, 4.25, .17), beamMat, -7.68, 3.02, z);
    post.castShadow = true;
    b.add(post);
  }
  for (const y of [2.08, 3.8, 5.1]) {
    const band = mesh(new THREE.BoxGeometry(.12, .12, 20), beamMat, -7.66, y, 7);
    band.castShadow = true;
    b.add(band);
  }
  const sidePost = mesh(new THREE.BoxGeometry(5.4, .14, .16), beamMat, -10.45, 5.08, 17.02);
  sidePost.castShadow = true;
  b.add(sidePost);

  // large arched window
  const w1 = createArchWindow(2.65, 2.2, 1.1, 2.18);
  b.add(w1);
  // side window
  const sideWindow = createArchWindow(1.55, 1.65, 0, 0, { frameMat: M.woodDark });
  sideWindow.rotation.y = 0;
  sideWindow.position.set(-10.5, 2.65, 17.04);
  b.add(sideWindow);

  // warm light behind the facade (reads through glass at night)
  const interior = mesh(new THREE.BoxGeometry(.08, 3.8, 19.2), new THREE.MeshBasicMaterial({ color: 0xffcf90, transparent: true, opacity: .12, toneMapped: true }), -7.98, 3.0, 7);
  b.add(interior);
  stationGlowMats.push({ mat: interior.material, type: 'interior', base: .15 });

  // entrance door
  const doorGroup = new THREE.Group();
  doorGroup.position.set(-7.68, 1.1, 7.9);
  doorGroup.rotation.y = PI / 2;
  const doorFrame = new THREE.Mesh(new THREE.BoxGeometry(2.9, 2.9, .14), M.woodDark);
  doorFrame.position.y = 1.38;
  doorFrame.castShadow = true;
  doorGroup.add(doorFrame);
  const doorWarm = new THREE.Mesh(new THREE.PlaneGeometry(2.4, 2.4), new THREE.MeshBasicMaterial({ map: TEX.interiorWarm, color: 0xffe6b9, toneMapped: true }));
  doorWarm.position.set(0, 1.28, .085);
  doorGroup.add(doorWarm);
  stationGlowMats.push({ mat: doorWarm.material, type: 'window', base: .5 });
  for (const sx of [-.62, .62]) {
    const panel = new THREE.Mesh(new THREE.BoxGeometry(1.16, 2.38, .055), M.darkGlass);
    panel.position.set(sx, 1.3, .14);
    doorGroup.add(panel);
    const rail = new THREE.Mesh(new THREE.BoxGeometry(1.22, .055, .06), M.woodDark);
    rail.position.set(sx, 1.6, .17); doorGroup.add(rail);
    const handle = new THREE.Mesh(new THREE.CylinderGeometry(.025, .025, .32, 8), M.brass);
    handle.position.set(sx + (sx < 0 ? .38 : -.38), 1.15, .2); handle.rotation.x = PI / 2; doorGroup.add(handle);
  }
  const threshold = new THREE.Mesh(new THREE.BoxGeometry(3.2, .09, .8), M.stone);
  threshold.position.set(0, .02, .38); doorGroup.add(threshold);
  b.add(doorGroup);

  // noren curtain
  const norenMat = new THREE.MeshStandardMaterial({ map: TEX.noren, transparent: true, alphaTest: .15, side: THREE.DoubleSide, roughness: .92 });
  const noren = new THREE.Mesh(new THREE.PlaneGeometry(3.1, 1.4), norenMat);
  noren.position.set(-7.58, 3.88, 7.9);
  noren.rotation.y = PI / 2;
  noren.castShadow = false;
  b.add(noren);
  const rod = new THREE.Mesh(new THREE.CylinderGeometry(.035, .035, 3.4, 8), M.woodDark);
  rod.rotation.x = PI / 2; rod.rotation.z = PI / 2;
  rod.position.set(-7.56, 4.58, 7.9);
  b.add(rod);

  // coffee window and striped awning
  const cafe = new THREE.Group();
  cafe.position.set(-7.7, 1.0, 14.2);
  cafe.rotation.y = PI / 2;
  const darkOpen = new THREE.Mesh(new THREE.PlaneGeometry(2.6, 1.5), new THREE.MeshBasicMaterial({ color: 0x2d2118, toneMapped: true }));
  darkOpen.position.set(0, 2.1, .04); cafe.add(darkOpen);
  const counter = new THREE.Mesh(new THREE.BoxGeometry(2.9, .13, .5), M.wood);
  counter.position.set(0, 1.55, .25); counter.castShadow = true; cafe.add(counter);
  const counterFront = new THREE.Mesh(new THREE.BoxGeometry(2.9, .55, .08), M.woodDark);
  counterFront.position.set(0, 1.22, .5); cafe.add(counterFront);
  const warmShelf = new THREE.Mesh(new THREE.PlaneGeometry(2.2, .55), new THREE.MeshBasicMaterial({ map: TEX.interiorWarm, color: 0xffd9a1, toneMapped: true }));
  warmShelf.position.set(0, 2.18, .06); cafe.add(warmShelf);
  stationGlowMats.push({ mat: warmShelf.material, type: 'window', base: .4 });
  for (let i = 0; i < 4; i++) {
    const cup = new THREE.Mesh(new THREE.CylinderGeometry(.055, .04, .09, 10), M.white);
    cup.position.set(-.65 + i * .42, 1.67, .28); cafe.add(cup);
  }
  const awning = new THREE.Group();
  for (let i = 0; i < 8; i++) {
    const stripe = new THREE.Mesh(new THREE.BoxGeometry(.38, .035, 1.1), i % 2 ? M.canvasCloth : M.teal);
    stripe.position.set(-1.33 + i * .38, 0, 0);
    stripe.rotation.x = -.18;
    awning.add(stripe);
  }
  awning.position.set(0, 3.0, .6); cafe.add(awning);
  const cafeSign = canvasPlane(TEX.coffeeSign, 1.8, 1.33, { side: THREE.DoubleSide });
  cafeSign.position.set(0, 2.5, .13); cafe.add(cafeSign);
  b.add(cafe);
  const menu = canvasPlane(TEX.menu, .72, 1.06, { side: THREE.DoubleSide });
  menu.position.set(-7.56, 2.2, 12.8); menu.rotation.y = PI / 2;
  b.add(menu);

  // station name board over entrance
  const signGroup = new THREE.Group();
  signGroup.position.set(-7.53, 4.15, 7.9);
  signGroup.rotation.y = PI / 2;
  const signMat = new THREE.MeshStandardMaterial({ map: TEX.stationSign, roughness: .55, metalness: .04, emissive: 0xffffff, emissiveMap: TEX.stationSign, emissiveIntensity: .08 });
  const sign = new THREE.Mesh(new THREE.PlaneGeometry(4.0, 2.06), signMat);
  signGroup.add(sign);
  stationGlowMats.push({ mat: signMat, type: 'sign', base: .08 });
  const signBack = new THREE.Mesh(new THREE.BoxGeometry(4.18, 2.23, .09), M.woodDark);
  signBack.position.z = -.07; signGroup.add(signBack);
  const signRoof = new THREE.Mesh(new THREE.BoxGeometry(4.3, .12, .55), M.copper);
  signRoof.position.set(0, 1.15, .08); signRoof.rotation.x = .12; signGroup.add(signRoof);
  b.add(signGroup);

  // wall clock
  clockMesh = createClock(0.56);
  clockMesh.position.set(-7.55, 4.02, 4.2);
  clockMesh.rotation.y = PI / 2;
  b.add(clockMesh);

  // framed travel posters
  const posterA = makeFramedPoster(TEX.posterA, 1.05, 1.46);
  posterA.position.set(-7.56, 2.7, 3.3); posterA.rotation.y = PI / 2;
  b.add(posterA);
  const posterB = makeFramedPoster(TEX.posterB, .86, 1.2);
  posterB.position.set(-7.56, 2.65, 11.9); posterB.rotation.y = PI / 2;
  b.add(posterB);

  // small entrance canopy
  const ent = new THREE.Group();
  ent.position.set(-7.55, 4.28, 7.9);
  const entRoof = new THREE.Mesh(new THREE.BoxGeometry(3.5, .12, 1.3), M.copper);
  entRoof.rotation.z = -.18; entRoof.position.x = .2; entRoof.castShadow = true;
  ent.add(entRoof);
  for (const z of [-1.4, 1.4]) {
    const bracket = new THREE.Mesh(new THREE.BoxGeometry(.08, .65, .08), M.iron);
    bracket.position.set(-.7, -.3, z); ent.add(bracket);
  }
  b.add(ent);

  // side facade with round window, crates and ivy
  const side = new THREE.Group();
  side.position.set(-10.4, 0, 17.04);
  const roundFrame = new THREE.Mesh(new THREE.TorusGeometry(.54, .08, 8, 28), M.woodDark);
  roundFrame.position.set(0, 3.55, .02); side.add(roundFrame);
  const roundGlass = new THREE.Mesh(new THREE.CircleGeometry(.48, 28), M.darkGlass);
  roundGlass.position.set(0, 3.55, .04); side.add(roundGlass);
  const sideGlow = new THREE.Mesh(new THREE.CircleGeometry(.45, 28), new THREE.MeshBasicMaterial({ map: TEX.interiorWarm, color: 0xffe0ad, toneMapped: true }));
  sideGlow.position.set(0, 3.55, .035); side.add(sideGlow);
  stationGlowMats.push({ mat: sideGlow.material, type: 'window', base: .25 });
  for (let i = 0; i < 4; i++) {
    const crate = roundedBox(.45 + i * .05, .38, .42, .04, M.wood, .02);
    crate.position.set(-1.6 + i * .58, 1.1, .3);
    crate.castShadow = true;
    side.add(crate);
  }
  const vineMat = new THREE.MeshStandardMaterial({ color: 0x416b4a, roughness: .9, side: THREE.DoubleSide });
  const vineGeo = new THREE.PlaneGeometry(.12, .5);
  for (let i = 0; i < 18; i++) {
    const leaf = new THREE.Mesh(vineGeo, vineMat);
    leaf.position.set(-2.2 + rand(0, 4.4), 1.7 + rand(0, 3.2), .07);
    leaf.rotation.z = rand(-1, 1);
    leaf.scale.set(rand(.6, 1.4), rand(.8, 1.8), 1);
    side.add(leaf);
  }
  b.add(side);

  // roof
  const roofGroup = new THREE.Group();
  const roofMat = new THREE.MeshStandardMaterial({ map: TEX.roofTiles, color: 0x7c9e91, roughness: .52, metalness: .25 });
  const angle = Math.atan2(2.1, 3.65);
  const slopeW = Math.hypot(3.65, 2.1) + .5;
  const frontSlope = new THREE.Mesh(new THREE.BoxGeometry(slopeW, .17, 21.8), roofMat);
  frontSlope.position.set(-8.625, 6.17, 7);
  frontSlope.rotation.z = -angle;
  frontSlope.castShadow = true; frontSlope.receiveShadow = true;
  roofGroup.add(frontSlope);
  const backSlope = new THREE.Mesh(new THREE.BoxGeometry(slopeW, .17, 21.8), roofMat);
  backSlope.position.set(-12.275, 6.17, 7);
  backSlope.rotation.z = angle;
  backSlope.castShadow = true; backSlope.receiveShadow = true;
  roofGroup.add(backSlope);
  const ridge = new THREE.Mesh(new THREE.CylinderGeometry(.14, .14, 22.1, 10), M.copperEdge);
  ridge.rotation.x = PI / 2;
  ridge.position.set(-10.45, 7.25, 7);
  ridge.castShadow = true;
  roofGroup.add(ridge);
  for (const z of [-3.1, 17.1]) {
    const finial = new THREE.Mesh(new THREE.ConeGeometry(.18, .6, 8), M.copperEdge);
    finial.position.set(-10.45, 7.55, z);
    finial.rotation.z = 0;
    roofGroup.add(finial);
  }
  // eaves and rafters
  for (const sideX of [-6.78, -14.1]) {
    const fascia = new THREE.Mesh(new THREE.BoxGeometry(.16, .32, 22.2), M.woodDark);
    fascia.position.set(sideX, 5.08, 7);
    fascia.castShadow = true;
    roofGroup.add(fascia);
    for (let i = 0; i < 18; i++) {
      const rafter = new THREE.Mesh(new THREE.BoxGeometry(.62, .08, .1), M.woodDark);
      rafter.position.set(sideX + (sideX < -10 ? -.28 : .28), 4.98, -2.5 + i * 1.13);
      rafter.rotation.z = sideX < -10 ? -.25 : .25;
      roofGroup.add(rafter);
    }
  }
  // gable triangles
  for (const z of [-3.12, 17.12]) {
    const tri = new THREE.Shape();
    tri.moveTo(-7.05, 5.02);
    tri.lineTo(-10.45, 7.18);
    tri.lineTo(-13.85, 5.02);
    tri.closePath();
    const triMesh = new THREE.Mesh(new THREE.ShapeGeometry(tri), M.plaster);
    triMesh.position.z = z;
    triMesh.castShadow = true;
    roofGroup.add(triMesh);
    const beam1 = new THREE.Mesh(new THREE.BoxGeometry(.12, 2.55, .12), M.woodDark);
    beam1.position.set(-10.45, 6.05, z + .03); roofGroup.add(beam1);
    const beam2 = new THREE.Mesh(new THREE.BoxGeometry(6.9, .1, .1), M.woodDark);
    beam2.position.set(-10.45, 5.2, z + .04); roofGroup.add(beam2);
    const vent = new THREE.Mesh(new THREE.TorusGeometry(.36, .055, 8, 24), M.woodDark);
    vent.position.set(-10.45, 6.18, z + .06); roofGroup.add(vent);
    const ventGlass = new THREE.Mesh(new THREE.CircleGeometry(.32, 24), M.darkGlass);
    ventGlass.position.set(-10.45, 6.18, z + .05); roofGroup.add(ventGlass);
  }
  // chimney
  const chimney = new THREE.Mesh(new THREE.BoxGeometry(.65, 1.4, .65), M.stone);
  chimney.position.set(-11.8, 7.3, 14.2); chimney.castShadow = true; roofGroup.add(chimney);
  const chimneyCap = new THREE.Mesh(new THREE.BoxGeometry(.82, .12, .82), M.copperEdge);
  chimneyCap.position.set(-11.8, 8.02, 14.2); roofGroup.add(chimneyCap);
  b.add(roofGroup);

  // gutter and downspout
  const gutter = new THREE.Mesh(new THREE.CylinderGeometry(.07, .07, 21.8, 8, 1, true, 0, PI), M.iron);
  gutter.rotation.z = PI / 2; gutter.rotation.y = PI / 2;
  gutter.position.set(-6.66, 5.05, 7);
  b.add(gutter);
  const spout = new THREE.Mesh(new THREE.CylinderGeometry(.055, .055, 4.0, 8), M.iron);
  spout.position.set(-6.66, 3.02, 17.1);
  b.add(spout);
}

function makeFramedPoster(tex, w, h) {
  const g = new THREE.Group();
  const frame = new THREE.Mesh(new THREE.BoxGeometry(w + .12, h + .12, .06), M.woodDark);
  frame.position.z = -.03; g.add(frame);
  const paperMat = new THREE.MeshStandardMaterial({ map: tex, roughness: .7, metalness: 0, emissive: 0xffffff, emissiveMap: tex, emissiveIntensity: .025 });
  const paper = new THREE.Mesh(new THREE.PlaneGeometry(w, h), paperMat);
  paper.position.z = .012; g.add(paper);
  stationGlowMats.push({ mat: paperMat, type: 'poster', base: .025 });
  return g;
}

function createClock(scale = 1) {
  const g = new THREE.Group();
  const body = new THREE.Mesh(new THREE.CylinderGeometry(.34, .34, .1, 24), M.iron);
  body.rotation.x = PI / 2; body.position.z = -.04; g.add(body);
  const rim = new THREE.Mesh(new THREE.TorusGeometry(.335, .035, 8, 32), M.brass);
  rim.position.z = .015; g.add(rim);
  const faceMat = new THREE.MeshStandardMaterial({ map: TEX.clock, roughness: .55, metalness: .04, emissive: 0xffffff, emissiveMap: TEX.clock, emissiveIntensity: .04 });
  const face = new THREE.Mesh(new THREE.CircleGeometry(.315, 32), faceMat);
  face.position.z = .02; g.add(face);
  stationGlowMats.push({ mat: faceMat, type: 'clock', base: .04 });
  g.scale.setScalar(scale);
  return g;
}

function createCanopy() {
  const c = new THREE.Group();
  c.name = 'PlatformCanopy';
  stationGroup.add(c);
  const postZ = [-10, -3, 4, 11, 18, 25];
  const postX = -3.08;
  for (const z of postZ) {
    const base = mesh(new THREE.CylinderGeometry(.16, .2, .22, 10), M.stone, postX, 1.08, z);
    base.castShadow = true; c.add(base);
    const post = mesh(new THREE.CylinderGeometry(.075, .105, 3.3, 10), M.teal, postX, 2.75, z);
    post.castShadow = true; c.add(post);
    for (const y of [1.28, 4.28]) {
      const collar = mesh(new THREE.CylinderGeometry(.12, .12, .07, 10), M.gold, postX, y, z);
      c.add(collar);
    }
    const bracket = new THREE.Group();
    const curve = new THREE.QuadraticBezierCurve3(
      v3(postX, 4.24, z), v3(-4.9, 4.72, z), v3(-7.62, 4.62, z)
    );
    const arc = new THREE.Mesh(new THREE.TubeGeometry(curve, 20, .035, 5, false), M.teal);
    arc.castShadow = true;
    c.add(arc);
    const tie = new THREE.Mesh(new THREE.CylinderGeometry(.025, .025, 3.8, 6), M.iron);
    tie.position.set(-4.85, 3.62, z); tie.rotation.z = PI / 2; tie.scale.y = 1.0;
    c.add(tie);
  }

  // gently sloped glass canopy
  const roof = new THREE.Group();
  roof.position.set(-5.32, 4.46, 7.3);
  roof.rotation.z = -.045;
  const glass = new THREE.Mesh(new THREE.BoxGeometry(4.95, .055, 36.2), M.canopyGlass);
  glass.renderOrder = 6;
  roof.add(glass);
  for (const x of [-2.4, 0, 2.4]) {
    const beam = new THREE.Mesh(new THREE.BoxGeometry(.075, .11, 36.3), M.gold);
    beam.position.set(x, .055, 0); beam.castShadow = true; roof.add(beam);
  }
  for (let i = 0; i < 17; i++) {
    const z = -17 + i * 2.14;
    const rib = new THREE.Mesh(new THREE.BoxGeometry(4.98, .055, .055), M.teal);
    rib.position.set(0, .06, z); roof.add(rib);
  }
  for (const z of [-18.1, 18.1]) {
    const fascia = new THREE.Mesh(new THREE.BoxGeometry(5.1, .2, .1), M.tealDark);
    fascia.position.set(0, .06, z); roof.add(fascia);
  }
  c.add(roof);

  // hanging lamps
  const lampZ = [-8.2, -1.2, 5.8, 12.8, 20.0];
  lampZ.forEach((z, i) => {
    const cord = new THREE.Mesh(new THREE.CylinderGeometry(.012, .012, .55, 5), M.black);
    cord.position.set(-4.55, 4.12, z); c.add(cord);
    const shade = new THREE.Mesh(new THREE.ConeGeometry(.23, .22, 12, 1, true), M.brass);
    shade.position.set(-4.55, 3.83, z); shade.rotation.x = PI; c.add(shade);
    const bulb = new THREE.Mesh(new THREE.SphereGeometry(.11, 12, 8), M.lampWarm.clone());
    bulb.position.set(-4.55, 3.73, z); c.add(bulb);
    stationGlowMats.push({ mat: bulb.material, type: 'lamp', base: 1.0 });
    if (i % 2 === 0) {
      const light = new THREE.PointLight(0xffc57e, .0, 8, 2);
      light.position.set(-4.55, 3.7, z);
      stationLights.push({ light, base: .45 });
      scene.add(light);
    }
  });

  // small hanging wind chime
  const chime = new THREE.Group();
  chime.position.set(-4.0, 4.18, -.2);
  const wire = new THREE.Mesh(new THREE.CylinderGeometry(.008, .008, .55, 5), M.iron);
  wire.position.y = -.28; chime.add(wire);
  const bell = new THREE.Mesh(new THREE.SphereGeometry(.13, 12, 8, 0, TAU, 0, PI * .55), M.glass);
  bell.position.y = -.58; bell.rotation.x = PI; chime.add(bell);
  const clapper = new THREE.Mesh(new THREE.SphereGeometry(.035, 8, 6), M.gold);
  clapper.position.y = -.69; chime.add(clapper);
  const paper = new THREE.Mesh(new THREE.PlaneGeometry(.17, .4), M.paper);
  paper.position.set(0, -.92, .02); chime.add(paper);
  c.add(chime);
  c.userData.chime = chime;
}

function createStationDetails() {
  const g = new THREE.Group();
  g.name = 'StationDetails';
  stationGroup.add(g);

  // platform name board at the edge
  const signGroup = new THREE.Group();
  signGroup.position.set(-2.78, 1.0, -8.2);
  signGroup.rotation.y = PI / 2;
  const boardMat = new THREE.MeshStandardMaterial({ map: TEX.stationBoard, roughness: .62, metalness: .03, emissive: 0xffffff, emissiveMap: TEX.stationBoard, emissiveIntensity: .07 });
  const board = new THREE.Mesh(new THREE.PlaneGeometry(3.05, .98), boardMat);
  board.position.y = 1.55;
  signGroup.add(board);
  stationGlowMats.push({ mat: boardMat, type: 'sign', base: .07 });
  const boardBack = new THREE.Mesh(new THREE.BoxGeometry(3.2, 1.1, .08), M.woodDark);
  boardBack.position.set(0, 1.55, -.05); signGroup.add(boardBack);
  for (const x of [-1.25, 1.25]) {
    const post = new THREE.Mesh(new THREE.CylinderGeometry(.055, .07, 2.15, 8), M.teal);
    post.position.set(x, 1.02, 0); post.castShadow = true; signGroup.add(post);
    const cap = new THREE.Mesh(new THREE.SphereGeometry(.08, 8, 6), M.gold);
    cap.position.set(x, 2.13, 0); signGroup.add(cap);
  }
  const roof = new THREE.Mesh(new THREE.BoxGeometry(3.3, .08, .32), M.copper);
  roof.position.set(0, 2.14, 0); signGroup.add(roof);
  g.add(signGroup);
  platformSign = signGroup;

  // benches
  const bench1 = createBench();
  bench1.position.set(-6.75, 1.01, 1.4);
  bench1.rotation.y = PI / 2;
  g.add(bench1);
  const bench2 = createBench();
  bench2.position.set(-6.75, 1.01, 16.7);
  bench2.rotation.y = PI / 2;
  g.add(bench2);

  // sleeping cat on the first bench
  const cat = createCat();
  cat.position.set(-6.45, 1.58, 1.4);
  cat.rotation.y = PI / 2;
  g.add(cat);

  // luggage
  const case1 = createSuitcase(.72, .92, .42, M.woodDark);
  case1.position.set(-6.25, 1.48, -.2); case1.rotation.y = .22;
  g.add(case1);
  const case2 = createSuitcase(.55, .68, .34, M.red);
  case2.position.set(-6.15, 1.37, 17.7); case2.rotation.y = -.32;
  g.add(case2);

  // vending machine
  g.add(createVendingMachine());

  // flower planters along the platform edge
  for (const z of [-4.5, 4.2, 12.5, 21.5]) {
    const planter = createPlanter(.95, .42);
    planter.position.set(-2.82, 1.06, z);
    g.add(planter);
  }

  // potted plants at the entrance
  for (const z of [5.8, 9.9]) {
    const pot = createPottedPlant(rand(.7, 1.0));
    pot.position.set(-7.1, 1.02, z);
    g.add(pot);
  }

  // traditional platform lamp at the far end
  const lamp = createPlatformLamp();
  lamp.position.set(-2.95, 1.0, 27.6);
  g.add(lamp);

  // timetable board on the wall
  const timetableTex = makeCanvasTexture(700, 900, (ctx, w, h) => {
    ctx.fillStyle = '#f5efdf'; ctx.fillRect(0, 0, w, h);
    ctx.strokeStyle = '#244b4c'; ctx.lineWidth = 10; ctx.strokeRect(12, 12, w - 24, h - 24);
    ctx.fillStyle = '#244b4c'; ctx.textAlign = 'center';
    ctx.font = '600 42px "Yu Mincho","Noto Serif CJK SC",serif'; ctx.fillText('時刻表', w / 2, 82);
    ctx.font = '600 18px "Segoe UI",sans-serif'; ctx.fillText('T I M E T A B L E', w / 2, 116);
    ctx.strokeStyle = 'rgba(36,75,76,.35)'; ctx.lineWidth = 2;
    ctx.beginPath(); ctx.moveTo(50, 145); ctx.lineTo(w - 50, 145); ctx.stroke();
    ctx.textAlign = 'left'; ctx.font = '400 27px "Yu Mincho","Noto Serif CJK SC",serif';
    const rows = [['06:12', '潮見'], ['07:45', '灯台前'], ['09:20', '潮見'], ['11:04', '灯台前'], ['13:37', '潮見'], ['15:24', '灯台前'], ['17:46', '潮見'], ['19:15', '灯台前'], ['21:08', '潮見']];
    rows.forEach((r, i) => {
      const y = 205 + i * 67;
      ctx.fillStyle = i === 5 ? '#9e4f3f' : '#315554';
      ctx.fillText(r[0], 80, y);
      ctx.textAlign = 'right'; ctx.fillStyle = '#687a74'; ctx.fillText(r[1], w - 80, y);
      ctx.textAlign = 'left';
      ctx.strokeStyle = 'rgba(36,75,76,.15)'; ctx.beginPath(); ctx.moveTo(55, y + 22); ctx.lineTo(w - 55, y + 22); ctx.stroke();
    });
    ctx.textAlign = 'center'; ctx.font = '400 20px "Segoe UI",sans-serif'; ctx.fillStyle = '#9e4f3f';
    ctx.fillText('海ノ終点駅  →  灯台前', w / 2, h - 46);
  });
  const timetable = canvasPlane(timetableTex, .8, 1.05, { side: THREE.DoubleSide });
  timetable.position.set(-7.55, 2.4, 10.3);
  timetable.rotation.y = PI / 2;
  g.add(timetable);

  // flower baskets on canopy posts
  for (const z of [-3, 11, 25]) {
    const basket = createHangingBasket();
    basket.position.set(-3.18, 3.62, z);
    g.add(basket);
  }
}

function createBench() {
  const g = new THREE.Group();
  const seatMat = M.woodPale;
  for (let i = 0; i < 4; i++) {
    const slat = new THREE.Mesh(new THREE.BoxGeometry(1.75, .055, .13), seatMat);
    slat.position.set(0, .48, -.18 + i * .12);
    slat.castShadow = true; g.add(slat);
  }
  for (let i = 0; i < 3; i++) {
    const back = new THREE.Mesh(new THREE.BoxGeometry(1.75, .12, .055), seatMat);
    back.position.set(0, .74 + i * .15, -.3);
    back.castShadow = true; g.add(back);
  }
  for (const x of [-.72, .72]) {
    const leg = new THREE.Mesh(new THREE.BoxGeometry(.07, .48, .5), M.iron);
    leg.position.set(x, .24, -.06); leg.castShadow = true; g.add(leg);
    const backFrame = new THREE.Mesh(new THREE.BoxGeometry(.06, .68, .06), M.iron);
    backFrame.position.set(x, .7, -.32); backFrame.rotation.x = -.08; g.add(backFrame);
    const arm = new THREE.Mesh(new THREE.BoxGeometry(.06, .06, .55), M.iron);
    arm.position.set(x, .57, -.06); g.add(arm);
  }
  return g;
}

function createCat() {
  const g = new THREE.Group();
  const bodyMat = new THREE.MeshStandardMaterial({ color: 0xd9a56e, roughness: .9 });
  const cream = new THREE.MeshStandardMaterial({ color: 0xf3e5ca, roughness: .9 });
  const body = new THREE.Mesh(new THREE.SphereGeometry(.18, 12, 8), bodyMat);
  body.scale.set(1.55, .62, .8); body.position.y = .1; g.add(body);
  const head = new THREE.Mesh(new THREE.SphereGeometry(.12, 12, 8), bodyMat);
  head.position.set(.23, .15, 0); head.scale.set(1, .9, 1); g.add(head);
  for (const z of [-.05, .05]) {
    const ear = new THREE.Mesh(new THREE.ConeGeometry(.035, .08, 4), bodyMat);
    ear.position.set(.28, .25, z); g.add(ear);
  }
  const tail = new THREE.Mesh(new THREE.CylinderGeometry(.025, .04, .32, 6), bodyMat);
  tail.position.set(-.22, .06, .05); tail.rotation.z = -1.2; g.add(tail);
  const muzzle = new THREE.Mesh(new THREE.SphereGeometry(.06, 8, 6), cream);
  muzzle.position.set(.34, .12, 0); muzzle.scale.set(.7, .55, .8); g.add(muzzle);
  g.scale.setScalar(.75);
  return g;
}

function createSuitcase(w, h, d, mat) {
  const g = new THREE.Group();
  const body = roundedBox(w, h, d, .07, mat, .02);
  body.castShadow = true; g.add(body);
  for (const x of [-w * .28, w * .28]) {
    const strap = new THREE.Mesh(new THREE.BoxGeometry(.045, h + .01, d + .015), M.leather || M.woodDark);
    strap.position.x = x; g.add(strap);
  }
  const handle = new THREE.Mesh(new THREE.TorusGeometry(.13, .022, 6, 12, PI), M.brass);
  handle.position.y = h / 2 + .02; handle.rotation.x = 0; g.add(handle);
  return g;
}

function createVendingMachine() {
  const g = new THREE.Group();
  g.position.set(-6.9, 1.0, 20.7);
  g.rotation.y = PI / 2;
  const body = roundedBox(1.12, 2.1, .72, .06, new THREE.MeshStandardMaterial({ color: 0xdcd7c9, roughness: .5, metalness: .2 }), .02);
  body.position.y = 1.05; body.castShadow = true; g.add(body);
  const frontMat = new THREE.MeshStandardMaterial({ map: TEX.vending, roughness: .35, metalness: .1, emissive: 0xffffff, emissiveMap: TEX.vending, emissiveIntensity: .12 });
  const front = new THREE.Mesh(new THREE.PlaneGeometry(.98, 1.98), frontMat);
  front.position.set(0, 1.06, .37); g.add(front);
  stationGlowMats.push({ mat: frontMat, type: 'vending', base: .12 });
  const top = new THREE.Mesh(new THREE.BoxGeometry(1.18, .08, .78), M.teal);
  top.position.y = 2.12; g.add(top);
  return g;
}

function createPlanter(w, h) {
  const g = new THREE.Group();
  const box = new THREE.Mesh(new THREE.BoxGeometry(w, h, .35), M.wood);
  box.position.y = h / 2; box.castShadow = true; g.add(box);
  const soil = new THREE.Mesh(new THREE.BoxGeometry(w - .08, .04, .28), new THREE.MeshStandardMaterial({ color: 0x3d2e21, roughness: 1 }));
  soil.position.y = h + .02; g.add(soil);
  const flowerGeo = new THREE.IcosahedronGeometry(.06, 0);
  const colors = [M.flowerPink, M.flowerWhite, M.flowerYellow, M.flowerBlue];
  for (let i = 0; i < 18; i++) {
    const f = new THREE.Mesh(flowerGeo, pick(colors));
    f.position.set(rand(-w * .42, w * .42), h + .08 + rand(0, .2), rand(-.13, .13));
    f.scale.set(rand(.8, 1.8), rand(.8, 1.4), rand(.8, 1.8));
    g.add(f);
    const stem = new THREE.Mesh(new THREE.CylinderGeometry(.008, .008, rand(.1, .3), 4), M.leaf);
    stem.position.copy(f.position); stem.position.y -= .09;
    g.add(stem);
  }
  return g;
}

function createPottedPlant(scale = 1) {
  const g = new THREE.Group();
  const pot = new THREE.Mesh(new THREE.CylinderGeometry(.22, .16, .32, 10), M.terracotta || M.red);
  pot.position.y = .16; pot.castShadow = true; g.add(pot);
  const bush = new THREE.Mesh(new THREE.IcosahedronGeometry(.3, 1), M.leaf);
  bush.position.y = .55; bush.scale.set(1, .9, 1); bush.castShadow = true; g.add(bush);
  for (let i = 0; i < 7; i++) {
    const leaf = new THREE.Mesh(new THREE.PlaneGeometry(.12, .4), M.leaf);
    leaf.position.set(rand(-.2, .2), .55 + rand(0, .3), rand(-.2, .2));
    leaf.rotation.set(rand(-1, 1), rand(0, TAU), rand(-1, 1));
    g.add(leaf);
  }
  g.scale.setScalar(scale);
  return g;
}

function createPlatformLamp() {
  const g = new THREE.Group();
  const post = new THREE.Mesh(new THREE.CylinderGeometry(.06, .1, 3.2, 8), M.teal);
  post.position.y = 1.6; post.castShadow = true; g.add(post);
  const arm = new THREE.Mesh(new THREE.BoxGeometry(.7, .055, .055), M.teal);
  arm.position.set(.3, 3.15, 0); g.add(arm);
  const cage = new THREE.Mesh(new THREE.CylinderGeometry(.18, .14, .38, 6), M.glass);
  cage.position.set(.58, 2.95, 0); g.add(cage);
  const glow = new THREE.Mesh(new THREE.SphereGeometry(.1, 10, 8), M.lampWarm.clone());
  glow.position.copy(cage.position); g.add(glow);
  stationGlowMats.push({ mat: glow.material, type: 'lamp', base: 1.0 });
  const light = new THREE.PointLight(0xffc47b, 0, 7, 2);
  light.position.set(.58, 2.95, 0); g.add(light);
  stationLights.push({ light, base: .38 });
  const cap = new THREE.Mesh(new THREE.ConeGeometry(.24, .18, 6), M.copper);
  cap.position.set(.58, 3.22, 0); g.add(cap);
  return g;
}

function createHangingBasket() {
  const g = new THREE.Group();
  const chain = new THREE.Mesh(new THREE.CylinderGeometry(.008, .008, .55, 5), M.iron);
  chain.position.y = .27; g.add(chain);
  const basket = new THREE.Mesh(new THREE.CylinderGeometry(.23, .12, .24, 10, 1, true), M.woodDark);
  basket.position.y = -.03; g.add(basket);
  const foliage = new THREE.Mesh(new THREE.IcosahedronGeometry(.27, 1), M.leaf);
  foliage.position.y = .02; foliage.scale.set(1.3, .55, 1.3); g.add(foliage);
  const flowerGeo = new THREE.IcosahedronGeometry(.055, 0);
  for (let i = 0; i < 15; i++) {
    const f = new THREE.Mesh(flowerGeo, pick([M.flowerPink, M.flowerWhite, M.flowerBlue]));
    const a = rand(0, TAU), r = rand(.08, .32);
    f.position.set(Math.cos(a) * r, .05 + rand(-.08, .1), Math.sin(a) * r);
    g.add(f);
  }
  for (let i = 0; i < 4; i++) {
    const vine = new THREE.Mesh(new THREE.PlaneGeometry(.1, .5), M.leaf);
    vine.position.set(rand(-.24, .24), -.24, rand(-.2, .2));
    vine.rotation.set(rand(-.2, .2), rand(0, TAU), rand(-.2, .2));
    g.add(vine);
  }
  return g;
}

// ── cherry trees, wildflowers and the little sea garden ────────────────
const windUniforms = {
  uTime: { value: 0 },
  uWind: { value: .5 }
};
const cherryTrees = [];
const grassMaterials = [];
let flowerIslet;
let fireflyPoints;

function makeWindMaterial(baseMat, strength = 1) {
  const mat = baseMat.clone();
  mat.onBeforeCompile = (shader) => {
    shader.uniforms.uTime = windUniforms.uTime;
    shader.uniforms.uWind = windUniforms.uWind;
    shader.vertexShader = 'uniform float uTime;\nuniform float uWind;\n' + shader.vertexShader;
    shader.vertexShader = shader.vertexShader.replace('#include <begin_vertex>', `
      vec3 transformed = vec3(position);
      #ifdef USE_INSTANCING
        float wphase = instanceMatrix[3].x * .41 + instanceMatrix[3].z * .57;
        float bend = pow(max(position.y, 0.0), 1.4);
        float amp = ${strength.toFixed(2)} * uWind;
        transformed.x += sin(uTime * 1.25 + wphase) * .055 * bend * amp;
        transformed.z += cos(uTime * .93 + wphase * 1.3) * .035 * bend * amp;
      #endif
    `);
  };
  mat.customProgramCacheKey = () => 'wind' + strength;
  return mat;
}

function createCherryTree(x, z, baseY, scale, seed) {
  const rng = mulberry32(seed);
  const group = new THREE.Group();
  group.position.set(x, baseY, z);
  group.scale.setScalar(scale);
  const branchMatrices = [];
  const tips = [];
  const dummy = new THREE.Object3D();

  function addBranch(a, b, radius) {
    const dir = new THREE.Vector3().subVectors(b, a);
    const len = dir.length();
    if (len < .001) return;
    dir.normalize();
    dummy.position.copy(a).add(b).multiplyScalar(.5);
    dummy.quaternion.setFromUnitVectors(UP, dir);
    dummy.scale.set(radius, len, radius);
    dummy.updateMatrix();
    branchMatrices.push(dummy.matrix.clone());
  }

  function grow(start, dir, len, rad, depth) {
    const end = start.clone().addScaledVector(dir, len);
    addBranch(start, end, rad);
    if (depth <= 0) {
      tips.push({ p: end.clone(), r: .65 + rng() * .5 });
      return;
    }
    const branches = depth >= 3 ? 3 : 2;
    for (let i = 0; i < branches; i++) {
      const newDir = dir.clone();
      const side = new THREE.Vector3(rng() - .5, rng() * .35, rng() - .5).normalize();
      const axis = new THREE.Vector3().crossVectors(newDir, side).normalize();
      const angle = .35 + rng() * .52;
      newDir.applyAxisAngle(axis, angle * (i % 2 ? 1 : -1));
      newDir.y += .25 + rng() * .28;
      newDir.normalize();
      grow(end, newDir, len * (.67 + rng() * .08), rad * .62, depth - 1);
    }
    if (rng() > .45) tips.push({ p: end.clone().add(new THREE.Vector3((rng() - .5) * .8, .2, (rng() - .5) * .8)), r: .7 + rng() * .6 });
  }

  // roots
  for (let i = 0; i < 4; i++) {
    const a = i / 4 * TAU + rng() * .4;
    const start = v3(0, .35, 0);
    const end = v3(Math.cos(a) * (.8 + rng() * .5), -.03, Math.sin(a) * (.8 + rng() * .5));
    addBranch(start, end, .16);
  }
  // curved trunk
  const trunkSegs = 4;
  let start = v3(0, 0, 0);
  for (let i = 0; i < trunkSegs; i++) {
    const t = i / trunkSegs;
    const end = v3(
      Math.sin(t * 2.2 + seed) * .22 + (rng() - .5) * .14,
      .75 + i * .58,
      Math.cos(t * 1.8 + seed * .5) * .16 + (rng() - .5) * .12
    );
    addBranch(start, end, .34 * (1 - i * .14));
    start = end;
  }
  // main limbs
  const limbCount = 3;
  for (let i = 0; i < limbCount; i++) {
    const a = i / limbCount * TAU + .3;
    const dir = v3(Math.cos(a) * .62, .86, Math.sin(a) * .62).normalize();
    grow(start.clone(), dir, 2.0 + rng() * .45, .19, 4);
  }
  // a few inner twigs for density
  for (let i = 0; i < 5; i++) {
    const a = rng() * TAU;
    const dir = v3(Math.cos(a) * .7, .9, Math.sin(a) * .7).normalize();
    grow(start.clone().add(v3((rng() - .5) * .8, -.2, (rng() - .5) * .8)), dir, 1.2 + rng() * .4, .09, 3);
  }

  // branches
  const branchGeo = new THREE.CylinderGeometry(.62, 1, 1, 6, 1);
  const branches = new THREE.InstancedMesh(branchGeo, M.bark, branchMatrices.length);
  branchMatrices.forEach((m, i) => branches.setMatrixAt(i, m));
  branches.castShadow = true;
  branches.receiveShadow = true;
  group.add(branches);

  // blossom puffs
  const puffMatrices = [];
  const puffColors = [];
  const petalMatrices = [];
  const petalColors = [];
  const puffPalette = ['#f9d7df', '#ffe5ea', '#f6c6d3', '#fff0f2', '#f3c1cf'];
  const puffGeo = new THREE.IcosahedronGeometry(1, 1);
  for (const tip of tips) {
    const count = 2 + Math.floor(rng() * 2);
    for (let i = 0; i < count; i++) {
      dummy.position.copy(tip.p).add(v3((rng() - .5) * 1.4, (rng() - .3) * .9, (rng() - .5) * 1.4));
      dummy.rotation.set(rng() * TAU, rng() * TAU, rng() * TAU);
      const s = tip.r * (.72 + rng() * .65);
      dummy.scale.set(s, s * (.62 + rng() * .25), s);
      dummy.updateMatrix();
      puffMatrices.push(dummy.matrix.clone());
      puffColors.push(new THREE.Color(pick(puffPalette)));
      if (rng() > .22) {
        for (let j = 0; j < 3; j++) {
          dummy.position.copy(tip.p).add(v3((rng() - .5) * 2.1, (rng() - .4) * 1.2, (rng() - .5) * 2.1));
          dummy.rotation.set(rng() * TAU, rng() * TAU, rng() * TAU);
          const ps = .32 + rng() * .55;
          dummy.scale.set(ps, ps, ps);
          dummy.updateMatrix();
          petalMatrices.push(dummy.matrix.clone());
          petalColors.push(new THREE.Color(pick(['#fff4f5', '#ffd9e1', '#ffe9ec', '#f7c8d3'])));
        }
      }
    }
  }
  const puffs = new THREE.InstancedMesh(puffGeo, M.blossom.clone(), puffMatrices.length);
  puffMatrices.forEach((m, i) => {
    puffs.setMatrixAt(i, m);
    puffs.setColorAt(i, puffColors[i]);
  });
  puffs.castShadow = true;
  puffs.receiveShadow = true;
  puffs.instanceMatrix.needsUpdate = true;
  if (puffs.instanceColor) puffs.instanceColor.needsUpdate = true;

  const petals = new THREE.InstancedMesh(new THREE.PlaneGeometry(1, 1), M.flowerMat, petalMatrices.length);
  petalMatrices.forEach((m, i) => {
    petals.setMatrixAt(i, m);
    petals.setColorAt(i, petalColors[i]);
  });
  petals.castShadow = false;
  petals.instanceMatrix.needsUpdate = true;
  if (petals.instanceColor) petals.instanceColor.needsUpdate = true;

  const canopySway = new THREE.Group();
  canopySway.add(puffs, petals);
  group.add(canopySway);

  // mossy base
  const base = new THREE.Mesh(new THREE.CylinderGeometry(.95, 1.25, .2, 10), new THREE.MeshStandardMaterial({ color: 0x536b45, roughness: 1 }));
  base.position.y = .02; base.receiveShadow = true; group.add(base);

  world.add(group);
  cherryTrees.push({ group, canopySway, phase: rng() * TAU, puffs, petals });
  return group;
}

function createGroundCover() {
  const rng = mulberry32(1234);
  const bladeGeo = new THREE.PlaneGeometry(.07, .55, 1, 2);
  bladeGeo.translate(0, .275, 0);
  // bend the tip
  const bp = bladeGeo.attributes.position;
  for (let i = 0; i < bp.count; i++) {
    const y = bp.getY(i);
    bp.setX(i, bp.getX(i) + Math.pow(y / .55, 2) * .08);
  }
  bladeGeo.computeVertexNormals();
  const grassMat = makeWindMaterial(new THREE.MeshStandardMaterial({
    color: 0x66845b, roughness: .95, metalness: 0, side: THREE.DoubleSide
  }), .8);
  const flowerStemMat = makeWindMaterial(new THREE.MeshStandardMaterial({
    color: 0x54714d, roughness: .95, side: THREE.DoubleSide
  }), .45);
  const flowerHeadMat = new THREE.MeshStandardMaterial({ color: 0xffffff, roughness: .8, metalness: 0 });
  const grassCount = quality.grass;
  const flowerCount = quality.mobile ? 130 : 300;
  const grasses = new THREE.InstancedMesh(bladeGeo, grassMat, grassCount);
  const stems = new THREE.InstancedMesh(new THREE.CylinderGeometry(.008, .012, .3, 4), flowerStemMat, flowerCount);
  const heads = new THREE.InstancedMesh(new THREE.IcosahedronGeometry(.06, 0), flowerHeadMat, flowerCount);
  const dummy = new THREE.Object3D();
  const flowerPalette = ['#f6dfe5', '#f4d7a4', '#f0f0e4', '#c6b9e2', '#f2b8c7', '#e6e8bb'];
  let gi = 0, fi = 0;
  const accepted = [];
  let guard = 0;
  while (accepted.length < grassCount && guard++ < grassCount * 12) {
    const a = rng() * TAU;
    const rr = Math.sqrt(rng());
    const x = islandCenter.x + Math.cos(a) * rr * (islandRadii.x - .7);
    const z = islandCenter.y + Math.sin(a) * rr * (islandRadii.y - .7);
    if (x > -7.9 && z > -16 && z < 30) continue;
    if (x > -13.6 && x < -7.3 && z > -3.4 && z < 17.4) continue;
    accepted.push({ x, z, y: .95 });
  }
  // little islet grass is added after the islet is built
  for (; gi < accepted.length; gi++) {
    const p = accepted[gi];
    dummy.position.set(p.x, p.y, p.z);
    dummy.rotation.set(0, rng() * TAU, rand(-.08, .08));
    dummy.scale.set(rand(.65, 1.3), rand(.55, 1.35), 1);
    dummy.updateMatrix();
    grasses.setMatrixAt(gi, dummy.matrix);
  }
  grasses.count = accepted.length;
  grasses.instanceMatrix.needsUpdate = true;
  for (let i = 0; i < flowerCount; i++) {
    let x, z, y;
    if (i < flowerCount * .72) {
      const p = pick(accepted);
      x = p.x + rand(-.35, .35); z = p.z + rand(-.35, .35); y = .96;
    } else {
      const a = rng() * TAU, rr = .5 + rng() * 2.1;
      x = 16.5 + Math.cos(a) * rr; z = 9 + Math.sin(a) * rr; y = .58;
    }
    dummy.position.set(x, y + .15, z);
    dummy.rotation.set(rand(-.12, .12), rng() * TAU, rand(-.16, .16));
    dummy.scale.set(rand(.7, 1.4), rand(.7, 1.8), rand(.7, 1.4));
    dummy.updateMatrix();
    stems.setMatrixAt(fi, dummy.matrix);
    dummy.position.y += .17;
    dummy.rotation.set(0, rng() * TAU, 0);
    dummy.scale.set(rand(.75, 1.45), rand(.75, 1.45), rand(.75, 1.45));
    dummy.updateMatrix();
    heads.setMatrixAt(fi, dummy.matrix);
    heads.setColorAt(fi, new THREE.Color(pick(flowerPalette)));
    fi++;
  }
  stems.count = fi; heads.count = fi;
  stems.castShadow = false; heads.castShadow = false;
  heads.instanceMatrix.needsUpdate = true;
  if (heads.instanceColor) heads.instanceColor.needsUpdate = true;
  world.add(grasses, stems, heads);
  grassMaterials.push(grassMat, flowerStemMat);
}

function createHydrangea(x, z, scale, hue) {
  const g = new THREE.Group();
  g.position.set(x, .95, z);
  g.scale.setScalar(scale);
  const leafMat = new THREE.MeshStandardMaterial({ color: 0x3f694d, roughness: .9 });
  for (let i = 0; i < 9; i++) {
    const leaf = new THREE.Mesh(new THREE.PlaneGeometry(.5, .9), leafMat);
    leaf.position.set(rand(-.5, .5), rand(.15, .45), rand(-.5, .5));
    leaf.rotation.set(rand(-.6, .6), rand(0, TAU), rand(-.5, .5));
    leaf.castShadow = true;
    g.add(leaf);
  }
  const colors = hue === 'blue' ? ['#7f9fcc', '#96b2db', '#b3c6e4'] : ['#a38ac0', '#c2a5d0', '#d8b6d2'];
  const headMat = new THREE.MeshStandardMaterial({ color: 0xffffff, roughness: .78 });
  for (let i = 0; i < 7; i++) {
    const head = new THREE.Group();
    head.position.set(rand(-.7, .7), .55 + rand(0, .4), rand(-.6, .6));
    for (let j = 0; j < 12; j++) {
      const fl = new THREE.Mesh(new THREE.IcosahedronGeometry(.085, 0), headMat.clone());
      fl.material.color.copy(new THREE.Color(pick(colors)));
      fl.position.set(rand(-.17, .17), rand(-.12, .12), rand(-.17, .17));
      head.add(fl);
    }
    g.add(head);
  }
  world.add(g);
  return g;
}

function createStoneLantern(x, z, scale = 1, baseY = .95) {
  const g = new THREE.Group();
  g.position.set(x, baseY, z);
  g.scale.setScalar(scale);
  const stone = M.stone;
  const base = new THREE.Mesh(new THREE.CylinderGeometry(.34, .48, .22, 6), stone);
  base.position.y = .11; g.add(base);
  const shaft = new THREE.Mesh(new THREE.CylinderGeometry(.11, .15, .9, 6), stone);
  shaft.position.y = .68; g.add(shaft);
  const plate = new THREE.Mesh(new THREE.CylinderGeometry(.3, .26, .12, 6), stone);
  plate.position.y = 1.18; g.add(plate);
  const lightBox = new THREE.Mesh(new THREE.BoxGeometry(.4, .38, .4), M.paper);
  lightBox.position.y = 1.42; g.add(lightBox);
  const glow = new THREE.Mesh(new THREE.BoxGeometry(.26, .24, .26), M.lampWarm.clone());
  glow.position.y = 1.42; g.add(glow);
  stationGlowMats.push({ mat: glow.material, type: 'lamp', base: .8 });
  const roof = new THREE.Mesh(new THREE.ConeGeometry(.5, .28, 4), stone);
  roof.position.y = 1.74; roof.rotation.y = PI / 4; g.add(roof);
  const cap = new THREE.Mesh(new THREE.SphereGeometry(.09, 6, 4), stone);
  cap.position.y = 1.93; g.add(cap);
  g.traverse(o => { if (o.isMesh) { o.castShadow = true; o.receiveShadow = true; } });
  world.add(g);
  return g;
}

function createFlowerIslet() {
  const g = new THREE.Group();
  g.position.set(16.5, 0, 9);
  flowerIslet = g;
  const mound = new THREE.Mesh(new THREE.CylinderGeometry(2.7, 3.4, .7, 18), M.sand);
  mound.position.y = .18; mound.receiveShadow = true;
  g.add(mound);
  const top = new THREE.Mesh(new THREE.CylinderGeometry(2.6, 2.7, .14, 18), new THREE.MeshStandardMaterial({ map: TEX.sand, color: 0xb4b286, roughness: .95 }));
  top.position.y = .58; top.receiveShadow = true; g.add(top);
  const rockGeo = makeRockGeometry(51);
  const rng = mulberry32(44);
  for (let i = 0; i < 13; i++) {
    const a = rng() * TAU, rr = 1.9 + rng() * 1.1;
    const rock = new THREE.Mesh(rockGeo, rng() > .4 ? M.rock : M.rockDark);
    const s = .35 + rng() * .8;
    rock.position.set(Math.cos(a) * rr, .22 + rng() * .25, Math.sin(a) * rr);
    rock.scale.set(s, s * (.5 + rng() * .5), s);
    rock.rotation.set(rng() * .4, rng() * TAU, rng() * .3);
    rock.castShadow = true; rock.receiveShadow = true;
    g.add(rock);
  }
  // foam collar
  const foam = new THREE.Mesh(new THREE.RingGeometry(3.15, 4.05, 48), new THREE.MeshBasicMaterial({
    color: 0xeaffff, transparent: true, opacity: .32, depthWrite: false, side: THREE.DoubleSide, toneMapped: false
  }));
  foam.rotation.x = -PI / 2; foam.position.y = .045; foam.renderOrder = 4;
  g.add(foam);
  world.add(g);
  createCherryTree(16.5, 9, .64, .82, 93);
  createStoneLantern(18.4, 10.5, .6, .62);
  // wildflowers on the islet
  const rng2 = mulberry32(61);
  const stemGeo = new THREE.CylinderGeometry(.008, .012, .3, 4);
  const headGeo = new THREE.IcosahedronGeometry(.06, 0);
  const stems = new THREE.InstancedMesh(stemGeo, M.leaf, 58);
  const heads = new THREE.InstancedMesh(headGeo, new THREE.MeshStandardMaterial({ color: 0xffffff, roughness: .8 }), 58);
  const dummy = new THREE.Object3D();
  const palette = ['#f5dfe5', '#f5d59a', '#ecefe2', '#c3b9e2', '#f3b7c7'];
  for (let i = 0; i < 58; i++) {
    const a = rng2() * TAU, rr = Math.sqrt(rng2()) * 2.0;
    const x = 16.5 + Math.cos(a) * rr, z = 9 + Math.sin(a) * rr;
    dummy.position.set(x, .76, z);
    dummy.rotation.set(rand(-.1, .1), rng2() * TAU, rand(-.1, .1));
    dummy.scale.setScalar(rand(.7, 1.3));
    dummy.updateMatrix(); stems.setMatrixAt(i, dummy.matrix);
    dummy.position.y += .17;
    dummy.scale.setScalar(rand(.8, 1.4));
    dummy.updateMatrix(); heads.setMatrixAt(i, dummy.matrix);
    heads.setColorAt(i, new THREE.Color(pick(palette)));
  }
  heads.instanceColor.needsUpdate = true;
  g.add(stems, heads);
  return g;
}

function createGarden() {
  createCherryTree(-15.5, 13.5, .95, 1.25, 17);
  createCherryTree(-17.8, 1.8, .95, 1.0, 35);
  createCherryTree(-20.5, 23.5, .95, .92, 58);
  createHydrangea(-14.7, -1.3, .9, 'blue');
  createHydrangea(-18.2, 20.2, .8, 'purple');
  createHydrangea(-13.2, 21.5, .65, 'blue');
  createStoneLantern(-16.3, 5.6, .85);
  createStoneLantern(-20.2, 15.5, .7);
  createFlowerIslet();
  createGroundCover();

  // fireflies, visible after dusk
  const count = 55;
  const positions = new Float32Array(count * 3);
  const rng = mulberry32(202);
  for (let i = 0; i < count; i++) {
    const a = rng() * TAU, rr = 2 + rng() * 10;
    positions[i * 3] = -14 + Math.cos(a) * rr;
    positions[i * 3 + 1] = .9 + rng() * 4.5;
    positions[i * 3 + 2] = 8 + Math.sin(a) * rr;
  }
  const fg = new THREE.BufferGeometry();
  fg.setAttribute('position', new THREE.BufferAttribute(positions, 3));
  const fm = new THREE.PointsMaterial({
    map: TEX.glow, color: 0xffe7a0, size: .18, transparent: true, opacity: 0,
    depthWrite: false, blending: THREE.AdditiveBlending, toneMapped: false, sizeAttenuation: true
  });
  fireflyPoints = new THREE.Points(fg, fm);
  fireflyPoints.frustumCulled = false;
  world.add(fireflyPoints);
}

// ── the seaside local train, "Shiokaze" ────────────────────────────────
const CAR_L = 16.6;
const CAR_HALF = CAR_L / 2;
const CAR_SPACING = 17.0;
const train = {
  root: new THREE.Group(),
  cars: [],
  wheels: [],
  doorPanels: [],
  interiorLights: [],
  headlightSpot: null,
  pantograph: null,
  z: -8,
  prevZ: -8,
  speed: 0,
  doorOpen: 0,
  doorTarget: 0,
  phase: 0,
  state: '停車中 · 扉閉',
  cycle: 58,
  centers: [8.3, 25.3],
  bodyMats: []
};
let trainSideTexture;
let headlightMat;

function archRoofGeometry(len, width, height, segX = 22) {
  const positions = [], uvs = [], indices = [];
  for (let iz = 0; iz <= 1; iz++) {
    const z = iz === 0 ? -len / 2 : len / 2;
    for (let ix = 0; ix <= segX; ix++) {
      const u = ix / segX * 2 - 1;
      const x = u * width / 2;
      const y = height * Math.sqrt(Math.max(0, 1 - u * u * .86));
      positions.push(x, y, z);
      uvs.push(ix / segX, iz);
    }
  }
  for (let ix = 0; ix < segX; ix++) {
    const a = ix, b = ix + 1, c = segX + 1 + ix, d = c + 1;
    indices.push(a, c, b, b, c, d);
  }
  const geo = new THREE.BufferGeometry();
  geo.setAttribute('position', new THREE.Float32BufferAttribute(positions, 3));
  geo.setAttribute('uv', new THREE.Float32BufferAttribute(uvs, 2));
  geo.setIndex(indices);
  geo.computeVertexNormals();
  return geo;
}

function roofEndCapGeometry(width, height, segments = 20) {
  const shape = new THREE.Shape();
  shape.moveTo(-width / 2, 0);
  for (let i = 0; i <= segments; i++) {
    const u = i / segments * 2 - 1;
    shape.lineTo(u * width / 2, height * Math.sqrt(Math.max(0, 1 - u * u * .86)));
  }
  shape.lineTo(width / 2, 0);
  shape.closePath();
  return new THREE.ShapeGeometry(shape);
}

function createPassenger(kind) {
  const g = new THREE.Group();
  const cloth = kind === 'reader' ? M.clothBlue : kind === 'rose' ? M.clothRose : M.clothCream;
  const hairMat = kind === 'reader'
    ? new THREE.MeshStandardMaterial({ color: 0xa9a59d, roughness: .82 })
    : kind === 'rose'
      ? new THREE.MeshStandardMaterial({ color: 0x4b332d, roughness: .8 })
      : M.hair;

  const torso = new THREE.Mesh(new THREE.CapsuleGeometry(.16, .31, 4, 10), cloth);
  torso.position.set(0, .39, 0);
  torso.scale.set(1.04, 1, .82);
  g.add(torso);
  const collar = new THREE.Mesh(new THREE.TorusGeometry(.085, .032, 6, 14), kind === 'rose' ? M.clothCream : cloth);
  collar.position.set(0, .69, 0); collar.rotation.x = PI / 2; g.add(collar);
  const neck = new THREE.Mesh(new THREE.CylinderGeometry(.045, .055, .12, 8), M.skin);
  neck.position.set(0, .73, 0); g.add(neck);

  const head = new THREE.Mesh(new THREE.SphereGeometry(.13, 18, 14), M.skin);
  head.position.set(0, .86, -.01);
  head.scale.set(1, 1.07, .96);
  g.add(head);
  const hair = new THREE.Mesh(new THREE.SphereGeometry(.143, 18, 14), hairMat);
  hair.position.set(0, .89, .035);
  hair.scale.set(1.04, 1.0, .98);
  g.add(hair);
  for (const bx of [-.075, 0, .075]) {
    const bang = new THREE.Mesh(new THREE.SphereGeometry(.055, 10, 8), hairMat);
    bang.position.set(bx, .94 + (bx === 0 ? .01 : 0), -.085);
    bang.scale.set(1.0, .72, .55);
    g.add(bang);
  }
  if (kind === 'rose') {
    const bun = new THREE.Mesh(new THREE.SphereGeometry(.075, 12, 10), hairMat);
    bun.position.set(0, .92, .14); g.add(bun);
  }

  // arms resting toward the lap
  for (const sx of [-1, 1]) {
    const arm = new THREE.Mesh(new THREE.CapsuleGeometry(.05, .25, 4, 8), cloth);
    arm.position.set(sx * .205, .48, -.1);
    arm.rotation.x = -1.02;
    arm.rotation.z = sx * .16;
    g.add(arm);
    const hand = new THREE.Mesh(new THREE.SphereGeometry(.05, 10, 8), M.skin);
    hand.position.set(sx * .155, .37, -.26); hand.scale.set(1, .8, 1.15);
    g.add(hand);
    const thigh = new THREE.Mesh(new THREE.CapsuleGeometry(.068, .25, 4, 8), kind === 'rose' ? M.clothRose : M.clothBlue);
    thigh.position.set(sx * .1, .04, -.24);
    thigh.rotation.x = PI / 2;
    g.add(thigh);
  }

  if (kind === 'hat') {
    const straw = new THREE.MeshStandardMaterial({ color: 0xe7cf96, roughness: .84 });
    const brim = new THREE.Mesh(new THREE.CylinderGeometry(.31, .325, .026, 24), straw);
    brim.position.set(-.01, 1.035, 0); brim.rotation.x = -.07; brim.rotation.z = .06;
    g.add(brim);
    const crown = new THREE.Mesh(new THREE.CylinderGeometry(.155, .18, .155, 18), straw);
    crown.position.set(-.01, 1.11, .005); crown.rotation.x = -.07; crown.rotation.z = .06;
    g.add(crown);
    const ribbon = new THREE.Mesh(new THREE.TorusGeometry(.168, .02, 6, 20), M.teal);
    ribbon.position.set(-.01, 1.07, .004); ribbon.rotation.x = PI / 2; ribbon.rotation.y = .06;
    g.add(ribbon);
    const flower = new THREE.Mesh(new THREE.IcosahedronGeometry(.045, 0), M.flowerPink);
    flower.position.set(.15, 1.08, -.08); g.add(flower);
  }
  if (kind === 'reader') {
    const book = new THREE.Group();
    const cover = roundedBox(.4, .045, .28, .02, M.red, .015);
    book.add(cover);
    const pages = roundedBox(.36, .028, .25, .015, M.paper, .01);
    pages.position.y = .035; book.add(pages);
    book.position.set(0, .43, -.29);
    book.rotation.x = -.58;
    g.add(book);
  }
  return g;
}

function buildTrainSideTexture() {
  trainSideTexture = makeCanvasTexture(1200, 200, (ctx, w, h) => {
    ctx.clearRect(0, 0, w, h);
    ctx.textAlign = 'center'; ctx.fillStyle = '#f3dfae';
    ctx.font = '500 84px "Yu Mincho","YuMincho","Noto Serif CJK SC",serif';
    ctx.fillText('潮 風 号', w / 2, 104);
    ctx.font = '600 26px "Segoe UI","Hiragino Sans",sans-serif';
    ctx.fillStyle = 'rgba(243,223,174,.86)';
    ctx.fillText('O C E A N   T E R M I N U S   ·   S E A S I D E   L O C A L', w / 2, 154);
    ctx.strokeStyle = 'rgba(243,223,174,.6)'; ctx.lineWidth = 3;
    ctx.beginPath(); ctx.moveTo(110, 48); ctx.lineTo(260, 48); ctx.moveTo(w - 260, 48); ctx.lineTo(w - 110, 48); ctx.stroke();
  });
}

function createTrain() {
  train.root.name = 'ShiokazeTrain';
  world.add(train.root);
  buildTrainSideTexture();
  const roofMat = M.ivory.clone(); roofMat.side = THREE.DoubleSide;
  const openMat = new THREE.MeshStandardMaterial({ color: 0x122023, roughness: .68, metalness: .12, emissive: 0x4a2b12, emissiveIntensity: .2, side: THREE.DoubleSide });
  const stripMat = new THREE.MeshStandardMaterial({ color: 0xffefd0, emissive: 0xffc675, emissiveIntensity: 1.35, roughness: .4 });
  train.bodyMats.push(roofMat, openMat, stripMat);
  stationGlowMats.push({ mat: stripMat, type: 'strip', base: 1.0 });

  for (let ci = 0; ci < 2; ci++) {
    const car = new THREE.Group();
    car.position.z = train.centers[ci];
    train.root.add(car);
    train.cars.push(car);

    // main rounded lower shell
    const shell = new THREE.Mesh(roundedBoxGeo(2.95, 1.02, CAR_L, .38, .12), M.trainGreen);
    shell.position.y = 1.56;
    shell.castShadow = true; shell.receiveShadow = true;
    car.add(shell);
    const skirt = new THREE.Mesh(roundedBoxGeo(2.72, .2, 15.5, .12, .05), M.trainGreenDark);
    skirt.position.y = 1.03; skirt.castShadow = true; car.add(skirt);

    // gold waist lines and side lettering
    for (const side of [-1, 1]) {
      const stripe1 = new THREE.Mesh(new THREE.BoxGeometry(.025, .055, CAR_L - 1.7), M.gold);
      stripe1.position.set(side * 1.486, 1.94, 0); car.add(stripe1);
      const stripe2 = new THREE.Mesh(new THREE.BoxGeometry(.025, .035, CAR_L - 1.9), M.gold);
      stripe2.position.set(side * 1.486, 1.17, 0); car.add(stripe2);
      const letteringMat = new THREE.MeshBasicMaterial({ map: trainSideTexture, transparent: true, depthWrite: false, toneMapped: false, side: THREE.FrontSide });
      const lettering = new THREE.Mesh(new THREE.PlaneGeometry(4.6, .77), letteringMat);
      lettering.position.set(side * 1.494, 1.56, 0);
      lettering.rotation.y = side * PI / 2;
      car.add(lettering);
      // brass wave roundel near the front
      const badge = new THREE.Group();
      const disc = new THREE.Mesh(new THREE.CylinderGeometry(.19, .19, .022, 24), M.brass);
      disc.rotation.z = PI / 2; badge.add(disc);
      const ring = new THREE.Mesh(new THREE.TorusGeometry(.19, .022, 6, 24), M.gold);
      ring.rotation.y = PI / 2; badge.add(ring);
      const wave = new THREE.Mesh(new THREE.TorusGeometry(.085, .015, 5, 16, PI), M.gold);
      wave.rotation.z = PI; wave.position.y = -.03; badge.add(wave);
      badge.position.set(side * 1.505, 1.55, -4.5);
      car.add(badge);
    }

    // interior ceiling, walls, lights and racks
    const ceiling = new THREE.Mesh(new THREE.BoxGeometry(2.74, .055, 15.95), M.interiorCream);
    ceiling.position.y = 2.945; car.add(ceiling);
    for (const z of [-8.0, 8.0]) {
      const endWall = new THREE.Mesh(new THREE.BoxGeometry(2.74, .96, .07), M.interiorCream);
      endWall.position.set(0, 2.52, z); car.add(endWall);
    }
    for (const sx of [-.64, .64]) {
      const strip = new THREE.Mesh(new THREE.BoxGeometry(.12, .026, 12.6), stripMat);
      strip.position.set(sx, 2.91, 0);
      car.add(strip);
    }
    for (const side of [-1, 1]) {
      const rail = new THREE.Mesh(new THREE.CylinderGeometry(.022, .022, 12.4, 8), M.brass);
      rail.rotation.x = PI / 2;
      rail.position.set(side * 1.03, 2.78, 0);
      car.add(rail);
      for (const z of [-6.2, 0, 6.2]) {
        const hanger = new THREE.Mesh(new THREE.CylinderGeometry(.012, .012, .17, 5), M.brass);
        hanger.position.set(side * 1.03, 2.86, z); car.add(hanger);
      }
    }
    const strapGeo = new THREE.TorusGeometry(.075, .012, 5, 12);
    const strapBar = new THREE.BoxGeometry(.018, .18, .018);
    for (let i = 0; i < 11; i++) {
      const z = -4.2 + i * .84;
      const ring = new THREE.Mesh(strapGeo, M.gold);
      ring.position.set(0, 2.74, z); car.add(ring);
      const bar = new THREE.Mesh(strapBar, M.brass);
      bar.position.set(0, 2.86, z); car.add(bar);
    }
    const centerRail = new THREE.Mesh(new THREE.CylinderGeometry(.02, .02, 12.8, 8), M.brass);
    centerRail.rotation.x = PI / 2; centerRail.position.set(0, 2.9, 0); car.add(centerRail);

    // seats and passengers
    const rows = [-3.5, -1.0, 1.5, 4.0];
    for (const rz of rows) {
      for (const side of [-1, 1]) {
        const cushion = new THREE.Mesh(roundedBoxGeo(.82, .15, .55, .12, .045), M.seat);
        cushion.position.set(side * .92, 1.49, rz); cushion.castShadow = false; cushion.receiveShadow = true;
        car.add(cushion);
        const back = new THREE.Mesh(roundedBoxGeo(.82, .74, .13, .12, .04), M.seat);
        back.position.set(side * .92, 1.86, rz + .3); back.rotation.x = -.06;
        back.receiveShadow = true; car.add(back);
        const headrest = new THREE.Mesh(roundedBoxGeo(.38, .15, .15, .06, .025), M.white);
        headrest.position.set(side * .92, 2.25, rz + .34); car.add(headrest);
        const piping = new THREE.Mesh(new THREE.BoxGeometry(.7, .018, .018), M.gold);
        piping.position.set(side * .92, 2.16, rz + .235); car.add(piping);
        const base = new THREE.Mesh(new THREE.BoxGeometry(.74, .24, .42), M.trainGreenDark);
        base.position.set(side * .92, 1.3, rz); car.add(base);
      }
    }
    const makeSeated = (kind, x, rowZ, turn = 0) => {
      const p = createPassenger(kind);
      p.position.set(x, 1.57, rowZ + .02);
      p.rotation.y = turn;
      p.traverse(o => { if (o.isMesh) { o.castShadow = false; o.receiveShadow = false; } });
      car.add(p);
    };
    if (ci === 0) {
      makeSeated('hat', .92, -1.0, -.12);
      makeSeated('reader', -.92, 1.5, .14);
    } else {
      makeSeated('rose', .92, 1.5, -.1);
      makeSeated('reader', -.92, -3.5, .12);
    }

    // window band: green pillars, gold rails, transparent panes
    const pillars = [-7.76, -6.25, -4.9, -3.3, -1.7, -.1, 1.5, 3.1, 4.9, 6.25, 7.76];
    const glassMat = M.trainGlass;
    for (const side of [-1, 1]) {
      const sill = new THREE.Mesh(new THREE.BoxGeometry(.1, .1, CAR_L - .2), M.gold);
      sill.position.set(side * 1.48, 2.085, 0); car.add(sill);
      const topRail = new THREE.Mesh(new THREE.BoxGeometry(.11, .11, CAR_L - .2), M.gold);
      topRail.position.set(side * 1.48, 3.005, 0); car.add(topRail);
      for (const pz of pillars) {
        const p = new THREE.Mesh(new THREE.BoxGeometry(.09, .94, .14), M.ivory);
        p.position.set(side * 1.475, 2.545, pz);
        p.castShadow = true;
        car.add(p);
      }
      for (let i = 0; i < pillars.length - 1; i++) {
        const z0 = pillars[i], z1 = pillars[i + 1];
        const w = z1 - z0 - .12;
        if (w < .25) continue;
        const pane = new THREE.Mesh(new THREE.PlaneGeometry(w, .86), glassMat);
        pane.position.set(side * 1.46, 2.545, (z0 + z1) / 2);
        pane.rotation.y = side * PI / 2;
        pane.renderOrder = 8;
        car.add(pane);
      }
    }

    // sliding doors on both sides (platform side and sea side)
    for (const side of [-1, 1]) {
      for (const dz of [-5.6, 5.6]) {
        const opening = new THREE.Mesh(new THREE.PlaneGeometry(1.27, 1.84), openMat);
        opening.position.set(side * 1.494, 2.0, dz);
        opening.rotation.y = side * PI / 2;
        car.add(opening);
        const topGlow = new THREE.Mesh(new THREE.BoxGeometry(.025, .035, 1.04), stripMat);
        topGlow.position.set(side * 1.505, 2.84, dz); car.add(topGlow);
        const threshold = new THREE.Mesh(new THREE.BoxGeometry(.24, .045, 1.28), M.gold);
        threshold.position.set(side * 1.475, 1.1, dz); car.add(threshold);
        for (const dir of [-1, 1]) {
          const panel = new THREE.Group();
          panel.position.set(side * 1.545, 2.0, dz + dir * .315);
          const body = roundedBox(.075, 1.84, .61, .075, M.trainGreen, .02);
          body.castShadow = true;
          panel.add(body);
          const glass = new THREE.Mesh(new THREE.PlaneGeometry(.42, .56), glassMat);
          glass.position.set(side * .047, .33, 0);
          glass.rotation.y = side * PI / 2;
          glass.renderOrder = 8;
          panel.add(glass);
          const stripe = new THREE.Mesh(new THREE.BoxGeometry(.022, .04, .54), M.gold);
          stripe.position.set(side * .046, -.2, 0); panel.add(stripe);
          const handle = new THREE.Mesh(new THREE.BoxGeometry(.03, .22, .032), M.brass);
          handle.position.set(side * .052, -.02, -dir * .23); panel.add(handle);
          car.add(panel);
          train.doorPanels.push({ group: panel, baseZ: dz + dir * .315, dir, carIndex: ci });
        }
      }
    }

    // interior lights
    for (const lz of [-2.8, 2.8]) {
      const light = new THREE.PointLight(0xffd28a, 0, 6.5, 2);
      light.position.set(0, 2.72, lz);
      car.add(light);
      train.interiorLights.push(light);
    }

    // curved roof and equipment
    const roof = new THREE.Mesh(archRoofGeometry(CAR_L + .2, 3.08, .79, 24), roofMat);
    roof.position.y = 3.03;
    roof.castShadow = true; roof.receiveShadow = true;
    car.add(roof);
    for (const z of [-CAR_HALF - .06, CAR_HALF + .06]) {
      const cap = new THREE.Mesh(roofEndCapGeometry(3.08, .79), roofMat);
      cap.position.set(0, 3.03, z);
      if (z < 0) cap.rotation.y = PI;
      car.add(cap);
    }
    for (const side of [-1, 1]) {
      const roofTrim = new THREE.Mesh(new THREE.BoxGeometry(.06, .08, CAR_L + .12), M.gold);
      roofTrim.position.set(side * 1.5, 3.13, 0); car.add(roofTrim);
    }
    for (const ez of [-4.9, 4.9]) {
      const ac = roundedBox(1.25, .18, 2.3, .12, M.ivory, .035);
      ac.position.set(0, 3.86, ez); ac.castShadow = true; car.add(ac);
      for (let k = 0; k < 5; k++) {
        const slit = new THREE.Mesh(new THREE.BoxGeometry(.95, .014, .05), M.iron);
        slit.position.set(0, 3.955, ez - .8 + k * .4); car.add(slit);
      }
    }
    const vent1 = new THREE.Mesh(new THREE.CylinderGeometry(.14, .18, .22, 12), M.metalLight);
    vent1.position.set(0, 3.92, 0.3); car.add(vent1);
    const ventCap = new THREE.Mesh(new THREE.ConeGeometry(.22, .13, 12), M.metalLight);
    ventCap.position.set(0, 4.08, .3); car.add(ventCap);

    // end walls and nose details
    const addEndPanel = (zSign, detailed) => {
      const zBase = zSign * (CAR_HALF - .13);
      const panel = roundedBox(2.97, 2.9, .26, .5, M.trainGreen, .09);
      panel.position.set(0, 2.48, zBase);
      panel.castShadow = true; car.add(panel);
      const brow = roundedBox(2.9, .6, .2, .22, M.ivory, .08);
      brow.position.set(0, 3.55, zBase + zSign * .05); brow.castShadow = true; car.add(brow);
      const faceZ = zSign * (CAR_HALF + .02);
      if (detailed === 'front') {
        const frame = roundedBox(2.34, 1.08, .085, .24, M.gold, .025);
        frame.position.set(0, 2.64, faceZ); car.add(frame);
        const windshield = roundedBox(2.15, .9, .04, .19, M.darkGlass, .02);
        windshield.position.set(0, 2.64, faceZ + zSign * .05); car.add(windshield);
        const wiperMat = M.black;
        for (const wx of [-.55, .45]) {
          const wiper = new THREE.Mesh(new THREE.BoxGeometry(.035, .62, .025), wiperMat);
          wiper.position.set(wx, 2.55, faceZ + zSign * .085); wiper.rotation.z = .42; car.add(wiper);
        }
        const dest = canvasPlane(TEX.trainDest, 1.65, .38, { side: THREE.DoubleSide });
        dest.position.set(0, 3.48, faceZ + zSign * .09);
        if (zSign < 0) dest.rotation.y = PI;
        car.add(dest);
        const destFrame = new THREE.Mesh(new THREE.BoxGeometry(1.77, .48, .07), M.black);
        destFrame.position.set(0, 3.48, faceZ + zSign * .03); car.add(destFrame);
        // headlamps
        headlightMat = new THREE.MeshBasicMaterial({ color: new THREE.Color(3.0, 2.45, 1.62), toneMapped: false });
        for (const lx of [-.95, .95]) {
          const bezel = new THREE.Mesh(new THREE.TorusGeometry(.175, .045, 8, 24), M.gold);
          bezel.position.set(lx, 1.72, faceZ + zSign * .1);
          if (zSign < 0) bezel.rotation.y = PI;
          car.add(bezel);
          const lens = new THREE.Mesh(new THREE.CircleGeometry(.15, 24), headlightMat);
          lens.position.set(lx, 1.72, faceZ + zSign * .105);
          if (zSign < 0) lens.rotation.y = PI;
          car.add(lens);
        }
        const emblem = new THREE.Mesh(new THREE.TorusGeometry(.15, .028, 8, 24), M.gold);
        emblem.position.set(0, 1.95, faceZ + zSign * .11);
        if (zSign < 0) emblem.rotation.y = PI;
        car.add(emblem);
        const emblemMid = new THREE.Mesh(new THREE.BoxGeometry(.16, .035, .03), M.gold);
        emblemMid.position.set(0, 1.95, faceZ + zSign * .12); car.add(emblemMid);
        const bumper = roundedBox(2.76, .25, .3, .13, M.black, .045);
        bumper.position.set(0, 1.18, faceZ + zSign * .03); car.add(bumper);
        const bumperTrim = new THREE.Mesh(new THREE.BoxGeometry(2.3, .035, .04), M.gold);
        bumperTrim.position.set(0, 1.26, faceZ + zSign * .19); car.add(bumperTrim);
        // mirrors
        for (const side of [-1, 1]) {
          const arm = new THREE.Mesh(new THREE.CylinderGeometry(.02, .02, .38, 6), M.iron);
          arm.position.set(side * 1.58, 2.76, -7.75); arm.rotation.z = side * .7; car.add(arm);
          const mirror = roundedBox(.08, .28, .18, .04, M.black, .02);
          mirror.position.set(side * 1.77, 2.84, -7.75); car.add(mirror);
        }
      } else if (detailed === 'rear') {
        const rearGlass = roundedBox(2.15, .88, .04, .19, M.darkGlass, .02);
        rearGlass.position.set(0, 2.64, faceZ + zSign * .05); car.add(rearGlass);
        const tailMat = new THREE.MeshBasicMaterial({ color: new THREE.Color(2.6, .24, .16), toneMapped: false });
        for (const lx of [-.95, .95]) {
          const lens = new THREE.Mesh(new THREE.CircleGeometry(.13, 20), tailMat);
          lens.position.set(lx, 1.72, faceZ + zSign * .1);
          lens.rotation.y = zSign > 0 ? 0 : PI;
          car.add(lens);
          const bezel = new THREE.Mesh(new THREE.TorusGeometry(.155, .038, 8, 22), M.gold);
          bezel.position.set(lx, 1.72, faceZ + zSign * .095);
          if (zSign < 0) bezel.rotation.y = PI;
          car.add(bezel);
        }
        const bumper = roundedBox(2.76, .25, .3, .13, M.black, .045);
        bumper.position.set(0, 1.18, faceZ + zSign * .03); car.add(bumper);
      } else {
        const gang = roundedBox(1.55, 1.98, .08, .18, M.trainGreenDark, .03);
        gang.position.set(0, 2.22, faceZ + zSign * .02); car.add(gang);
        const gw = roundedBox(1.1, .66, .04, .12, M.darkGlass, .02);
        gw.position.set(0, 2.62, faceZ + zSign * .07); car.add(gw);
      }
    };
    if (ci === 0) {
      addEndPanel(-1, 'front');
      addEndPanel(1, 'mid');
    } else {
      addEndPanel(-1, 'mid');
      addEndPanel(1, 'rear');
    }

    // undercarriage, bogies and wheels
    const chassis = roundedBox(2.52, .26, 15.1, .1, M.trainGreenDark, .035);
    chassis.position.y = .97; chassis.castShadow = true; car.add(chassis);
    for (const ez of [-2.8, 3.1]) {
      const equip = roundedBox(1.25, .34, 2.1, .08, M.iron, .03);
      equip.position.set(0, .82, ez); equip.castShadow = true; car.add(equip);
    }
    const wheelGeo = new THREE.CylinderGeometry(.42, .42, .14, 22);
    wheelGeo.rotateZ(PI / 2);
    const hubGeo = new THREE.CylinderGeometry(.17, .17, .165, 14);
    hubGeo.rotateZ(PI / 2);
    const spokeGeo = new THREE.BoxGeometry(.18, .07, .28);
    for (const bz of [-5.25, 5.25]) {
      const frame = roundedBox(2.28, .18, 1.72, .07, M.iron, .03);
      frame.position.set(0, .93, bz); frame.castShadow = true; car.add(frame);
      const sideBeamMat = M.railRust;
      for (const sz of [-.63, .63]) {
        for (const side of [-1, 1]) {
          const wheel = new THREE.Group();
          wheel.position.set(side * 1.02, .685, bz + sz);
          const disc = new THREE.Mesh(wheelGeo, new THREE.MeshStandardMaterial({ color: 0x4c5556, roughness: .42, metalness: .82 }));
          disc.castShadow = true; wheel.add(disc);
          const hub = new THREE.Mesh(hubGeo, M.metalLight); wheel.add(hub);
          const spoke = new THREE.Mesh(spokeGeo, M.iron); spoke.position.x = side * .085; wheel.add(spoke);
          car.add(wheel);
          train.wheels.push({ mesh: wheel, carIndex: ci });
        }
      }
    }

    // details: grab rails, steps, side lamps
    for (const side of [-1, 1]) {
      for (const rz of [-6.55, 6.55]) {
        const grab = new THREE.Mesh(new THREE.CylinderGeometry(.025, .025, .9, 8), M.brass);
        grab.position.set(side * 1.51, 2.02, rz); car.add(grab);
      }
    }
  }

  // gangway bellows between the two cars
  const bellows = roundedBox(2.2, 2.42, .56, .22, new THREE.MeshStandardMaterial({ color: 0x1b2a2c, roughness: .86 }), .05);
  bellows.position.set(0, 2.3, 16.8); train.root.add(bellows);
  for (let i = 0; i < 5; i++) {
    const rib = new THREE.Mesh(new THREE.BoxGeometry(2.24, .05, .06), M.black);
    rib.position.set(0, 1.3 + i * .45, 16.52); train.root.add(rib);
  }

  // roof pantograph on the rear car
  const panto = new THREE.Group();
  panto.position.set(0, 3.84, train.centers[1] - 2.0);
  for (const sx of [-.48, .48]) for (const sz of [-.42, .42]) {
    const ins = new THREE.Mesh(new THREE.CylinderGeometry(.075, .085, .18, 8), M.white);
    ins.position.set(sx, .09, sz); panto.add(ins);
  }
  const armMat = M.iron;
  const lowerL = makeTube([v3(-.42, .2, -.35), v3(-.2, .85, -.05), v3(0, 1.03, 0)], .026, armMat, 12, 5);
  const lowerR = makeTube([v3(.42, .2, -.35), v3(.2, .85, -.05), v3(0, 1.03, 0)], .026, armMat, 12, 5);
  const upperL = makeTube([v3(0, 1.03, 0), v3(-.25, 1.4, .1), v3(-.62, 1.73, .2)], .022, armMat, 12, 5);
  const upperR = makeTube([v3(0, 1.03, 0), v3(.25, 1.4, .1), v3(.62, 1.73, .2)], .022, armMat, 12, 5);
  const shoe = new THREE.Mesh(new THREE.BoxGeometry(1.6, .055, .11), M.brass);
  shoe.position.set(0, 1.76, .2);
  panto.add(lowerL, lowerR, upperL, upperR, shoe);
  panto.traverse(o => { if (o.isMesh) o.castShadow = true; });
  train.root.add(panto);
  train.pantograph = panto;

  // headlight and warm interior lights
  const spot = new THREE.SpotLight(0xffe3ad, 0, 48, .32, .8, 1.0);
  spot.position.set(0, 1.78, -.15);
  spot.target.position.set(0, 1.5, -30);
  train.cars[0].add(spot);
  train.cars[0].add(spot.target);
  train.headlightSpot = spot;

  // soft contact shadow on the water surface
  const shadowTex = makeCanvasTexture(256, 512, (ctx, w, h) => {
    ctx.clearRect(0, 0, w, h);
    const g = ctx.createRadialGradient(w / 2, h / 2, 10, w / 2, h / 2, w * .52);
    g.addColorStop(0, 'rgba(0,18,24,.72)');
    g.addColorStop(.45, 'rgba(0,18,24,.38)');
    g.addColorStop(1, 'rgba(0,18,24,0)');
    ctx.save(); ctx.translate(w / 2, h / 2); ctx.scale(.52, 1.72); ctx.translate(-w / 2, -h / 2);
    ctx.fillStyle = g; ctx.fillRect(0, 0, w, h); ctx.restore();
  });
  const shadowMat = new THREE.MeshBasicMaterial({ map: shadowTex, color: 0x001218, transparent: true, opacity: .42, depthWrite: false, toneMapped: true });
  const shadowPlane = new THREE.Mesh(new THREE.PlaneGeometry(9.5, 39), shadowMat);
  shadowPlane.rotation.x = -PI / 2;
  shadowPlane.position.set(.3, .066, 16.7);
  shadowPlane.renderOrder = 5;
  train.root.add(shadowPlane);
  train.shadowPlane = shadowPlane;

  train.root.position.set(0, 0, train.z);
}

function updateTrainTimeline(phase) {
  // returns { z, doorTarget, state }
  let z = -8, doorTarget = 0, state = '停車中 · 扉閉';
  if (phase < 2) {
    z = -8; doorTarget = 0; state = '停車中 · 扉閉';
  } else if (phase < 6.8) {
    z = -8; doorTarget = 1; state = '停車中 · 扉開';
  } else if (phase < 9.4) {
    z = -8; doorTarget = 0; state = '発車準備';
  } else if (phase < 27) {
    const t = (phase - 9.4) / 17.6;
    z = -8 - 196 * easeInOutQuint(t);
    state = '海へ発車';
  } else if (phase < 31) {
    z = 112; doorTarget = 0; state = '回送中';
  } else if (phase < 46.5) {
    const t = (phase - 31) / 15.5;
    z = 112 - 120 * easeInOutQuint(t);
    state = '入線中';
  } else if (phase < 51.8) {
    z = -8; doorTarget = 1; state = '停車中 · 扉開';
  } else if (phase < 55) {
    z = -8; doorTarget = 0; state = '発車準備';
  } else {
    z = -8; doorTarget = 0; state = '停車中 · 扉閉';
  }
  return { z, doorTarget, state };
}

function updateTrain(dt, t) {
  train.phase = (t % train.cycle);
  const tr = updateTrainTimeline(train.phase);
  train.prevZ = train.z;
  train.z = tr.z;
  train.doorTarget = tr.doorTarget;
  if (tr.state !== train.state) {
    train.state = tr.state;
    if (ui.trainState) ui.trainState.textContent = train.state;
    if (ui.trainCard) ui.trainCard.classList.toggle('moving', /入線|発車|回送/.test(train.state));
  }
  let dz = train.z - train.prevZ;
  if (Math.abs(dz) > 8) dz = 0;
  train.speed = dt > 0 ? dz / dt : 0;
  train.doorOpen = damp(train.doorOpen, train.doorTarget, 2.6, dt);
  train.root.position.z = train.z;

  // wheels
  const dist = dz;
  for (const w of train.wheels) {
    w.mesh.rotation.x += dist / .42;
  }
  // sliding doors
  for (const d of train.doorPanels) {
    d.group.position.z = d.baseZ + d.dir * train.doorOpen * .6;
  }
  // gentle sway
  const motion = clamp(Math.abs(train.speed) / 8, 0, 1);
  train.cars.forEach((car, i) => {
    car.rotation.z = Math.sin(t * 1.7 + i * 1.3) * (.0012 + motion * .0018);
    car.rotation.x = Math.sin(t * 2.1 + i) * .0007 * (.4 + motion);
    car.position.y = Math.sin(t * 2.6 + i * .9) * .007 * (.2 + motion);
  });
  if (train.pantograph) {
    train.pantograph.rotation.z = Math.sin(t * 2.3) * .003;
  }
  // train interior lights and headlight respond to the environment
  const e = envState.current;
  if (e) {
    for (const l of train.interiorLights) l.intensity = .16 + e.window * .82;
    if (train.headlightSpot) train.headlightSpot.intensity = e.headlight * 1.4;
    if (train.shadowPlane) train.shadowPlane.material.opacity = .28 + .12 * e.sunIntensity / 2.15;
  }
}

// ═══════════════════════════════════════════════════════════════════════
//  RUNTIME — interior liners, environment, particles, camera, post, audio
// ═══════════════════════════════════════════════════════════════════════
const v3a = new THREE.Vector3();
const v3b = new THREE.Vector3();
const v3c = new THREE.Vector3();
const colTmp = new THREE.Color();

function dampVec(v, target, lambda, dt) {
  const k = 1 - Math.exp(-lambda * dt);
  v.x += (target.x - v.x) * k;
  v.y += (target.y - v.y) * k;
  v.z += (target.z - v.z) * k;
}

// inner wall liners so the cabin reads as enclosed from the interior view
function addTrainInteriorLiners() {
  const upperMat = new THREE.MeshStandardMaterial({ map: TEX.plaster, color: 0xe6dcc7, roughness: .82, metalness: 0 });
  const lowerMat = new THREE.MeshStandardMaterial({ map: TEX.wood, color: 0xa37d55, roughness: .68, metalness: .02 });
  const segments = [[-7.9, -6.3], [-4.92, 4.92], [6.3, 7.9]];
  for (const car of train.cars) {
    for (const side of [-1, 1]) {
      for (const [z0, z1] of segments) {
        const len = z1 - z0, zc = (z0 + z1) / 2;
        const upper = new THREE.Mesh(new THREE.BoxGeometry(.045, .62, len), upperMat);
        upper.position.set(side * 1.432, 1.75, zc);
        upper.receiveShadow = true;
        car.add(upper);
        const lower = new THREE.Mesh(new THREE.BoxGeometry(.05, .5, len), lowerMat);
        lower.position.set(side * 1.43, 1.19, zc);
        lower.receiveShadow = true;
        car.add(lower);
        const trim = new THREE.Mesh(new THREE.BoxGeometry(.03, .035, len), M.gold);
        trim.position.set(side * 1.405, 1.44, zc);
        car.add(trim);
      }
    }
  }
}

// ── environment: PMREM reflection map and full state application ────────
let envRT = null;
let pmrem = null;
const baseEnvIntensity = new Map();
const baseSand = new THREE.Color('#d8c59e');
const baseSandDark = new THREE.Color('#a99772');

function envColorCss(c, mul = 1) {
  colTmp.copy(c).multiplyScalar(mul).convertLinearToSRGB();
  return `rgb(${Math.round(clamp(colTmp.r, 0, 1) * 255)},${Math.round(clamp(colTmp.g, 0, 1) * 255)},${Math.round(clamp(colTmp.b, 0, 1) * 255)})`;
}

function buildEquirectTexture(e) {
  const w = 512, h = 256;
  const c = document.createElement('canvas');
  c.width = w; c.height = h;
  const ctx = c.getContext('2d');

  // upper hemisphere: horizon → mid → top
  let g = ctx.createLinearGradient(0, 0, 0, h * .5);
  g.addColorStop(0, envColorCss(e.skyTop));
  g.addColorStop(.55, envColorCss(e.skyMid));
  g.addColorStop(1, envColorCss(e.horizon));
  ctx.fillStyle = g;
  ctx.fillRect(0, 0, w, h * .5);

  // lower hemisphere: horizon → shallow → deep water
  g = ctx.createLinearGradient(0, h * .5, 0, h);
  g.addColorStop(0, envColorCss(e.waterHorizon));
  g.addColorStop(.25, envColorCss(e.waterShallow, .85));
  g.addColorStop(1, envColorCss(e.waterDeep, .7));
  ctx.fillStyle = g;
  ctx.fillRect(0, h * .5, w, h * .5);

  // sun / moon glow
  const sx = (Math.atan2(e.sunDir.z, e.sunDir.x) / TAU + .5) * w;
  const sy = (1 - (Math.asin(clamp(e.sunDir.y, -1, 1)) / PI + .5)) * h;
  const sg = ctx.createRadialGradient(sx, sy, 0, sx, sy, 62);
  sg.addColorStop(0, `rgba(255,252,240,${.95 - e.star * .25})`);
  sg.addColorStop(.16, envColorCss(e.sunColor, 1.1));
  sg.addColorStop(.48, envColorCss(e.sunGlow, .9));
  sg.addColorStop(1, 'rgba(0,0,0,0)');
  ctx.fillStyle = sg;
  ctx.fillRect(sx - 64, Math.max(0, sy - 64), 128, 128);

  // horizon haze band
  const hg = ctx.createLinearGradient(0, h * .38, 0, h * .62);
  hg.addColorStop(0, 'rgba(0,0,0,0)');
  hg.addColorStop(.5, envColorCss(e.horizon, 1));
  hg.addColorStop(1, 'rgba(0,0,0,0)');
  ctx.globalAlpha = .55;
  ctx.fillStyle = hg;
  ctx.fillRect(0, h * .38, w, h * .24);
  ctx.globalAlpha = 1;

  // grey out for rain
  if (e.rain > .5) {
    ctx.fillStyle = 'rgba(120,138,146,.28)';
    ctx.fillRect(0, 0, w, h);
  }

  const tex = new THREE.CanvasTexture(c);
  tex.mapping = THREE.EquirectangularReflectionMapping;
  tex.encoding = THREE.sRGBEncoding;
  tex.needsUpdate = true;
  return tex;
}

function refreshEnvMap(e) {
  try {
    if (!pmrem) pmrem = new THREE.PMREMGenerator(renderer);
    const src = buildEquirectTexture(e);
    const rt = pmrem.fromEquirectangular(src);
    src.dispose();
    if (envRT) envRT.dispose();
    envRT = rt;
    scene.environment = envRT.texture;
  } catch (err) {
    // IBL is a nicety — the scene works without it
    scene.environment = null;
  }
}

function applyEnv(e) {
  const night = clamp(e.star, 0, 1);
  if (!scene.fog) scene.fog = new THREE.FogExp2(e.fog.getHex(), e.fogDensity);
  scene.fog.color.copy(e.fog);
  scene.fog.density = e.fogDensity;

  // sun / moon light
  sunLight.color.copy(e.sunColor);
  sunLight.intensity = e.sunIntensity;
  sunLight.position.copy(e.sunDir).multiplyScalar(170);
  sunLight.target.position.set(0, 1.5, 2);
  sunLight.target.updateMatrixWorld();
  hemiLight.color.copy(e.hemiSky);
  hemiLight.groundColor.copy(e.hemiGround);
  hemiLight.intensity = e.hemiIntensity;
  fillLight.color.copy(e.fillColor);
  fillLight.intensity = e.fillIntensity;
  fillLight.position.set(-e.sunDir.x * 60 - 20, 38, -e.sunDir.z * 60 + 10);
  ambientLight.intensity = e.ambient;

  // sky
  skyUniforms.uTopColor.value.copy(e.skyTop);
  skyUniforms.uMidColor.value.copy(e.skyMid);
  skyUniforms.uHorizonColor.value.copy(e.horizon);
  skyUniforms.uSunColor.value.copy(e.sunColor);
  skyUniforms.uSunGlow.value.copy(e.sunGlow);
  skyUniforms.uSunDir.value.copy(e.sunDir);
  skyUniforms.uStar.value = e.star;
  skyUniforms.uRain.value = e.rain;
  skyUniforms.uCloudCover.value = e.cloudCover;
  skyUniforms.uNight.value = night;

  // water
  waterUniforms.uSunDir.value.copy(e.sunDir);
  waterUniforms.uSunColor.value.copy(e.sunColor);
  waterUniforms.uHorizonColor.value.copy(e.waterHorizon);
  waterUniforms.uDeepColor.value.copy(e.waterDeep);
  waterUniforms.uShallowColor.value.copy(e.waterShallow);
  waterUniforms.uRain.value = e.rain;
  waterUniforms.uNight.value = night;
  waterUniforms.uCloudCover.value = e.cloudCover;

  // sea floor
  if (seabed && seabed.userData.uniforms) {
    const u = seabed.userData.uniforms;
    u.uSunDir.value.copy(e.sunDir);
    u.uSunColor.value.copy(e.sunColor);
    u.uFog.value.copy(e.fog);
    u.uRain.value = e.rain;
    u.uWater.value.copy(e.waterShallow).lerp(e.waterDeep, .45);
    u.uSand.value.copy(baseSand).lerp(colTmp.set('#8d8c84'), e.rain * .35).multiplyScalar(1 - night * .55);
    u.uSandDark.value.copy(baseSandDark).lerp(colTmp.set('#5e6466'), e.rain * .4).multiplyScalar(1 - night * .5);
  }

  applyCloudEnvironment(e);

  // windows, lamps, signs and other emissive surfaces
  const lampK = e.lamp;
  const winK = e.window;
  for (const g of stationGlowMats) {
    const m = g.mat;
    if (!g._init) {
      g._init = true;
      g._col = m.color.clone();
      g._op = m.opacity;
      g._ei = m.emissiveIntensity !== undefined ? m.emissiveIntensity : 1;
    }
    switch (g.type) {
      case 'window':
        if (m.isMeshBasicMaterial) m.color.copy(g._col).multiplyScalar(.38 + winK * .95);
        else m.emissiveIntensity = .08 + winK * 1.1;
        break;
      case 'interior':
        m.color.copy(g._col).multiplyScalar(.34 + winK * .9);
        m.opacity = g._op * (.45 + winK * 1.25);
        break;
      case 'lamp':
        if (m.emissiveIntensity !== undefined) m.emissiveIntensity = .22 + lampK * 1.95;
        m.color.copy(g._col).multiplyScalar(.75 + lampK * .35);
        break;
      case 'strip':
        m.emissiveIntensity = .35 + winK * 1.35;
        break;
      case 'sign':
        m.emissiveIntensity = g._ei + lampK * .38 + winK * .22;
        break;
      case 'poster':
        m.emissiveIntensity = g._ei + lampK * .18 + winK * .06;
        break;
      case 'clock':
        m.emissiveIntensity = g._ei + lampK * .15;
        break;
      case 'vending':
        m.emissiveIntensity = g._ei + winK * .55 + lampK * .15;
        break;
    }
  }
  for (const s of stationLights) {
    s.light.intensity = s.base * (.05 + lampK * 1.65);
  }

  // IBL strength
  for (const [mat, base] of baseEnvIntensity) {
    mat.envMapIntensity = base * e.envMap;
  }

  // train window openings & headlight lens
  if (train.bodyMats[1]) train.bodyMats[1].emissiveIntensity = .05 + winK * .62;
  if (headlightMat) {
    const k = .55 + e.headlight * .34;
    headlightMat.color.setRGB(3.0 * k, 2.45 * k, 1.62 * k);
  }
  // fireflies visibility is handled per frame, but set opacity baseline here
  if (fireflyPoints) {
    const nf = smoothstep(.12, .72, e.star);
    fireflyPoints.visible = nf > .02;
  }
}

function copyEnv(dst, src) {
  for (const k of NUM_KEYS) dst[k] = src[k];
  for (const k of COLOR_KEYS) dst[k].copy(src[k]);
  dst.sunDir.copy(src.sunDir);
}

// ── drifting petals and rain ────────────────────────────────────────────
let petalSystem = null;
function petalGroundY(x, z) {
  const ex = (x + 14) / 12.5, ez = (z - 8) / 33;
  if (x < -1.6 && ex * ex + ez * ez < .92) return .97;
  if (Math.hypot(x - 16.5, z - 9) < 2.55) return .67;
  return .04;
}

function createPetalSystem() {
  const count = quality.petals;
  const geo = new THREE.PlaneGeometry(1, 1);
  const mat = M.petalMat;
  const mesh = new THREE.InstancedMesh(geo, mat, count);
  mesh.instanceMatrix.setUsage(THREE.DynamicDrawUsage);
  mesh.frustumCulled = false;
  mesh.castShadow = false;
  mesh.renderOrder = 2;
  const palette = ['#fff4f5', '#ffd9e1', '#ffe9ec', '#f7c8d3', '#fff0f2'];
  const rng = mulberry32(909);
  const trees = [
    { x: -15.5, z: 13.5, y: 7.4, r: 3.3 },
    { x: -17.8, z: 1.8, y: 6.3, r: 2.7 },
    { x: -20.5, z: 23.5, y: 5.9, r: 2.5 },
    { x: 16.5, z: 9.0, y: 5.1, r: 2.2 }
  ];
  const parts = [];
  const dummy = new THREE.Object3D();
  for (let i = 0; i < count; i++) {
    const p = {};
    spawnPetal(p, rng, trees);
    p.age = rng() * 20;
    p.y -= p.age * .25;
    if (p.y < petalGroundY(p.x, p.z)) p.y = petalGroundY(p.x, p.z) + .3 + rng() * 2;
    parts.push(p);
    mesh.setColorAt(i, new THREE.Color(palette[i % palette.length]));
    dummy.position.set(p.x, p.y, p.z);
    dummy.rotation.set(p.rx, p.ry, p.rz);
    dummy.scale.set(p.size, p.size * 1.45, 1);
    dummy.updateMatrix();
    mesh.setMatrixAt(i, dummy.matrix);
  }
  if (mesh.instanceColor) mesh.instanceColor.needsUpdate = true;
  mesh.instanceMatrix.needsUpdate = true;
  world.add(mesh);
  petalSystem = { mesh, parts, dummy, rng, trees, count };
}

function spawnPetal(p, rng, trees) {
  const ti = rng() < .8 ? (rng() * 3) | 0 : 3;
  const tr = trees[ti];
  const a = rng() * TAU, rr = Math.pow(rng(), .6) * tr.r;
  p.x = tr.x + Math.cos(a) * rr;
  p.y = tr.y + (rng() - .35) * 1.7;
  p.z = tr.z + Math.sin(a) * rr;
  p.vx = .15 + rng() * .25; p.vy = -.06 - rng() * .12; p.vz = -.1 + rng() * .18;
  p.phase = rng() * TAU; p.spin = (rng() - .5) * 2.2;
  p.rx = rng() * TAU; p.ry = rng() * TAU; p.rz = rng() * TAU;
  p.size = .075 + rng() * .075;
  p.age = 0; p.landed = false; p.landT = 0; p.water = false;
}

function updatePetals(dt, t, e) {
  if (!petalSystem) return;
  const { mesh, parts, dummy, rng, trees } = petalSystem;
  const windK = .55 + e.rain * .5 + clamp(e.wind || 0, 0, 1) * .2;
  const windX = (.46 + Math.sin(t * .23) * .16) * windK;
  const windZ = (-.22 + Math.cos(t * .19) * .12) * windK;
  for (let i = 0; i < parts.length; i++) {
    const p = parts[i];
    if (p.landed) {
      p.landT -= dt;
      if (p.water) {
        p.x += windX * .32 * dt; p.z += windZ * .32 * dt;
        p.y = .045 + Math.sin(t * 1.9 + p.phase) * .012;
      }
      if (p.landT <= 0) spawnPetal(p, rng, trees);
    } else {
      p.age += dt;
      p.vx = damp(p.vx, windX * .9, 1.1, dt);
      p.vz = damp(p.vz, windZ * .9, 1.1, dt);
      p.vy = damp(p.vy, -.30 - e.rain * .42, 1.8, dt);
      p.x += (p.vx + Math.sin(t * 1.9 + p.phase) * .22) * dt;
      p.z += (p.vz + Math.cos(t * 1.5 + p.phase * 1.4) * .18) * dt;
      p.y += (p.vy + Math.cos(t * 2.3 + p.phase * 2.1) * .09) * dt;
      const gy = petalGroundY(p.x, p.z);
      if (p.y <= gy) {
        p.y = gy;
        p.landed = true;
        p.water = gy < .2;
        p.landT = p.water ? 3.5 + rng() * 4 : 2 + rng() * 4;
      } else if (p.age > 26 || p.x > 30 || p.x < -44 || p.z > 60 || p.z < -36) {
        spawnPetal(p, rng, trees);
      }
    }
    dummy.position.set(p.x, p.y, p.z);
    if (p.landed) {
      dummy.rotation.set(-PI / 2 + (p.water ? Math.sin(t * 1.2 + p.phase) * .14 : 0), p.ry * .4 + Math.sin(p.phase) * .3, 0);
    } else {
      dummy.rotation.set(p.rx + Math.sin(t * 1.4 + p.phase) * .85, p.ry + t * p.spin, p.rz + Math.cos(t * 1.1 + p.phase) * .7);
    }
    dummy.scale.set(p.size, p.size * 1.45, 1);
    dummy.updateMatrix();
    mesh.setMatrixAt(i, dummy.matrix);
  }
  mesh.instanceMatrix.needsUpdate = true;
}

let rainSystem = null;
function createRainSystem() {
  const count = quality.mobile ? 420 : 1100;
  const positions = new Float32Array(count * 6);
  const drops = [];
  const rng = mulberry32(1313);
  for (let i = 0; i < count; i++) {
    const d = {
      x: rng() * 32 - 16, y: rng() * 22 - 2, z: rng() * 32 - 16,
      len: .5 + rng() * .65, speed: 15 + rng() * 9
    };
    drops.push(d);
    const o = i * 6;
    positions[o] = d.x; positions[o + 1] = d.y; positions[o + 2] = d.z;
    positions[o + 3] = d.x + .05; positions[o + 4] = d.y - d.len; positions[o + 5] = d.z + .02;
  }
  const geo = new THREE.BufferGeometry();
  geo.setAttribute('position', new THREE.BufferAttribute(positions, 3));
  const mat = new THREE.LineBasicMaterial({
    color: 0xd4ecf2, transparent: true, opacity: 0, depthWrite: false, toneMapped: false, fog: false
  });
  const lines = new THREE.LineSegments(geo, mat);
  lines.frustumCulled = false;
  lines.visible = false;
  lines.renderOrder = 9;
  scene.add(lines);
  rainSystem = { lines, drops, positions, count };
}

function updateRain(dt, t, e) {
  if (!rainSystem) return;
  const r = clamp(e.rain, 0, 1);
  rainSystem.lines.visible = r > .02;
  if (!rainSystem.lines.visible) return;
  rainSystem.lines.material.opacity = r * .44;
  const camY = camera.position.y;
  const baseY = Math.max(0, camY - 8);
  const minY = -Math.min(camY, 8);
  rainSystem.lines.position.set(camera.position.x, baseY, camera.position.z);
  const arr = rainSystem.positions;
  const drops = rainSystem.drops;
  const slant = .10 + Math.sin(t * .45) * .04;
  for (let i = 0; i < drops.length; i++) {
    const d = drops[i];
    d.y -= d.speed * dt;
    d.x += slant * 4.5 * dt;
    if (d.y < minY) {
      d.y += 22;
      d.x = Math.random() * 32 - 16;
      d.z = Math.random() * 32 - 16;
    }
    if (d.x > 17) d.x -= 34;
    const o = i * 6;
    arr[o] = d.x; arr[o + 1] = d.y; arr[o + 2] = d.z;
    arr[o + 3] = d.x + slant * .22; arr[o + 4] = d.y - d.len; arr[o + 5] = d.z + .03;
  }
  rainSystem.lines.geometry.attributes.position.needsUpdate = true;
}

let fireflyData = null;
function initFireflies() {
  if (!fireflyPoints) return;
  const arr = fireflyPoints.geometry.attributes.position.array;
  fireflyData = { base: new Float32Array(arr), count: arr.length / 3 };
}
function updateFireflies(t, e) {
  if (!fireflyPoints || !fireflyData) return;
  const nf = smoothstep(.12, .72, e.star);
  fireflyPoints.visible = nf > .02;
  if (!fireflyPoints.visible) return;
  const flick = .55 + .3 * Math.sin(t * 1.7) + .15 * Math.sin(t * 3.1 + 1.3);
  fireflyPoints.material.opacity = nf * flick;
  const arr = fireflyPoints.geometry.attributes.position.array;
  const base = fireflyData.base;
  for (let i = 0; i < fireflyData.count; i++) {
    const ph = i * 1.37;
    arr[i * 3] = base[i * 3] + Math.sin(t * .31 + ph) * .85;
    arr[i * 3 + 1] = base[i * 3 + 1] + Math.sin(t * .63 + ph * 1.7) * .38;
    arr[i * 3 + 2] = base[i * 3 + 2] + Math.cos(t * .27 + ph * .7) * .85;
  }
  fireflyPoints.geometry.attributes.position.needsUpdate = true;
}

let chimeRef = null;

// ── camera rig ──────────────────────────────────────────────────────────
const CAMERA_ORDER = ['hero', 'platform', 'follow', 'interior', 'aerial'];
const TIME_ORDER = ['afternoon', 'golden', 'blue', 'night'];
const WEATHER_LABEL = { afternoon: '晴', golden: '晴', blue: '薄暮', night: '晴' };

const SHOTS = {
  hero: {
    label: '海岸站景',
    fov: 42,
    pitch: [-.055, .55],
    zoom: [.55, 1.7],
    compute(pos, target, t) {
      pos.set(29.5 + Math.sin(t * .052) * 2.6, 10.6 + Math.sin(t * .071) * .55, 62 + Math.cos(t * .041) * 3.2);
      target.set(-3.5 + Math.sin(t * .033) * 1.1, 3.15, -10);
    }
  },
  platform: {
    label: '站台漫步',
    fov: 50,
    pitch: [-.01, .5],
    zoom: [.6, 1.55],
    compute(pos, target, t) {
      const z = 25.2 - (0.5 + 0.5 * Math.sin(t * .105 - 1.2)) * 4.4;
      pos.set(-4.9 + Math.sin(t * .08) * .25, 2.63, z);
      target.set(-3.5 + Math.sin(t * .07) * .9, 2.42, -7);
    }
  },
  follow: {
    label: '列车追焦',
    fov: 46,
    pitch: [-.03, .55],
    zoom: [.6, 1.85],
    compute(pos, target, t) {
      const tz = camRig.trainZ;
      pos.set(11.8 + Math.sin(t * .13) * 1.4, 4.5 + Math.sin(t * .17) * .4, tz - 12 + Math.sin(t * .09) * 2.2);
      target.set(0, 2.45, tz + 12.5);
    }
  },
  interior: {
    label: '车厢观景',
    fov: 60,
    pitch: [-.42, .38],
    zoom: [1, 1],
    compute(pos, target, t) {
      const tz = train.z;
      pos.set(-0.42, 2.46, tz + 13.72);
      const look = Math.sin(t * .11) * .42;
      target.set(0.55 + look, 2.33 + Math.sin(t * .09) * .05, tz + 5.0);
    }
  },
  aerial: {
    label: '空中鸟瞰',
    fov: 44,
    pitch: [-.18, .5],
    zoom: [.6, 1.65],
    compute(pos, target, t) {
      const ang = .82 + Math.sin(t * .045) * .11;
      const r = 68;
      pos.set(-6 + Math.cos(ang) * r, 35 + Math.sin(t * .07) * 2.2, 4 + Math.sin(ang) * r);
      target.set(-6, 1.4, 3);
    }
  }
};

const camRig = {
  mode: 'hero',
  auto: true,
  autoTimer: 0,
  autoDwell: 13,
  interactTimer: 0,
  dragging: false,
  dragPan: false,
  userYaw: 0, userPitch: 0, userZoom: 1,
  userPan: new THREE.Vector3(),
  curPos: new THREE.Vector3(31, 12, 72),
  curTarget: new THREE.Vector3(0, 3.2, -20),
  curFov: 42,
  shotPos: new THREE.Vector3(),
  shotTarget: new THREE.Vector3(),
  goalPos: new THREE.Vector3(),
  goalTarget: new THREE.Vector3(),
  goalFov: 42,
  fromPos: new THREE.Vector3(),
  fromTarget: new THREE.Vector3(),
  fromFov: 42,
  trans: 1,
  transDur: 1.45,
  trainZ: -8,
  _desPos: new THREE.Vector3(),
  _desTgt: new THREE.Vector3(),
  _rel: new THREE.Vector3()
};

function setCameraMode(mode, fromUser = true, silent = false) {
  const shot = SHOTS[mode];
  if (!shot) return;
  camRig.fromPos.copy(camera.position);
  camRig.fromTarget.copy(camRig.curTarget);
  camRig.fromFov = camera.fov;
  camRig.mode = mode;
  camRig.trans = 0;
  camRig.transDur = mode === 'interior' ? 1.75 : 1.45;
  camRig.userYaw = 0; camRig.userPitch = 0; camRig.userZoom = 1;
  camRig.userPan.set(0, 0, 0);
  camRig.autoTimer = 0;
  if (fromUser) camRig.interactTimer = 12;
  document.querySelectorAll('.mode-btn').forEach(b => {
    b.classList.toggle('active', b.dataset.camera === mode);
  });
  if (fromUser && !silent) showToast(shot.label);
}

function updateCamera(dt, t) {
  camRig.trainZ = damp(camRig.trainZ, train.z, 3.4, dt);
  if (camRig.auto && !camRig.dragging && camRig.interactTimer <= 0) {
    camRig.autoTimer += dt;
    if (camRig.autoTimer >= camRig.autoDwell) {
      camRig.autoTimer = 0;
      const idx = CAMERA_ORDER.indexOf(camRig.mode);
      setCameraMode(CAMERA_ORDER[(idx + 1) % CAMERA_ORDER.length], false, true);
    }
  }
  if (camRig.interactTimer > 0) camRig.interactTimer = Math.max(0, camRig.interactTimer - dt);

  const shot = SHOTS[camRig.mode];
  shot.compute(camRig.shotPos, camRig.shotTarget, t, dt);
  const desiredPos = camRig._desPos.copy(camRig.shotPos);
  const desiredTarget = camRig._desTgt.copy(camRig.shotTarget);

  if (camRig.mode === 'interior') {
    const yaw = camRig.userYaw;
    const pitch = clamp(camRig.userPitch, shot.pitch[0], shot.pitch[1]);
    const dir = camRig._rel.subVectors(desiredTarget, desiredPos);
    const dist = dir.length();
    const cy = Math.cos(yaw), sy = Math.sin(yaw);
    const dx = dir.x * cy + dir.z * sy;
    const dz = -dir.x * sy + dir.z * cy;
    dir.set(dx, dir.y + pitch * Math.max(1.4, dist * .5), dz).normalize();
    desiredTarget.copy(desiredPos).addScaledVector(dir, dist);
  } else {
    const rel = camRig._rel.subVectors(desiredPos, desiredTarget);
    rel.multiplyScalar(clamp(camRig.userZoom, shot.zoom[0], shot.zoom[1]));
    const cy = Math.cos(camRig.userYaw), sy = Math.sin(camRig.userYaw);
    const rx = rel.x * cy + rel.z * sy;
    const rz = -rel.x * sy + rel.z * cy;
    const horiz = Math.hypot(rx, rz);
    const pitch = clamp(camRig.userPitch, shot.pitch[0], shot.pitch[1]);
    const cp = Math.cos(pitch), sp = Math.sin(pitch);
    const ny = rel.y * cp + horiz * sp;
    const nh = horiz * cp - rel.y * sp;
    const k = horiz > 1e-4 ? nh / horiz : 1;
    desiredPos.set(desiredTarget.x + rx * k, desiredTarget.y + ny, desiredTarget.z + rz * k);
    desiredPos.add(camRig.userPan);
    desiredTarget.add(camRig.userPan);
  }
  if (desiredPos.y < .55) desiredPos.y = .55;

  if (camRig.trans < 1) {
    camRig.trans = Math.min(1, camRig.trans + dt / camRig.transDur);
    const k = easeInOutCubic(camRig.trans);
    camRig.goalPos.lerpVectors(camRig.fromPos, desiredPos, k);
    camRig.goalTarget.lerpVectors(camRig.fromTarget, desiredTarget, k);
    camRig.goalFov = lerp(camRig.fromFov, shot.fov, k);
    camRig.curPos.copy(camRig.goalPos);
    camRig.curTarget.copy(camRig.goalTarget);
    camRig.curFov = camRig.goalFov;
  } else {
    const lambda = camRig.mode === 'interior' ? 18 : camRig.mode === 'follow' ? 7 : 4.2;
    dampVec(camRig.curPos, desiredPos, lambda, dt);
    dampVec(camRig.curTarget, desiredTarget, lambda, dt);
    camRig.curFov = damp(camRig.curFov, shot.fov, 4, dt);
  }

  camera.position.copy(camRig.curPos);
  camera.lookAt(camRig.curTarget);
  if (Math.abs(camera.fov - camRig.curFov) > .002) {
    camera.fov = camRig.curFov;
    camera.updateProjectionMatrix();
  }
}

// ── pointer / touch / wheel controls ───────────────────────────────────
function initControls() {
  const pointers = new Map();
  let pinchDist = 0;
  const panRight = new THREE.Vector3();
  const panUp = new THREE.Vector3();
  const pairDist = () => {
    const arr = Array.from(pointers.values());
    if (arr.length < 2) return 0;
    return Math.hypot(arr[0].x - arr[1].x, arr[0].y - arr[1].y);
  };

  canvas.addEventListener('contextmenu', e => e.preventDefault());
  canvas.addEventListener('pointerdown', e => {
    try { canvas.setPointerCapture(e.pointerId); } catch (err) { /* ignore */ }
    pointers.set(e.pointerId, { x: e.clientX, y: e.clientY });
    camRig.interactTimer = 14;
    if (pointers.size === 1) {
      camRig.dragging = true;
      camRig.dragPan = e.button === 2 || e.button === 1 || e.shiftKey;
      canvas.classList.add('dragging');
    } else if (pointers.size === 2) {
      camRig.dragging = false;
      pinchDist = pairDist();
    }
  });
  canvas.addEventListener('pointermove', e => {
    const p = pointers.get(e.pointerId);
    if (!p) return;
    const dx = e.clientX - p.x, dy = e.clientY - p.y;
    p.x = e.clientX; p.y = e.clientY;
    camRig.interactTimer = 14;
    if (pointers.size === 2) {
      const d = pairDist();
      if (pinchDist > 0 && d > 0) {
        camRig.userZoom = clamp(camRig.userZoom * (pinchDist / d), .5, 1.9);
      }
      pinchDist = d;
      return;
    }
    if (!camRig.dragging) return;
    const shot = SHOTS[camRig.mode];
    if (camRig.dragPan && camRig.mode !== 'interior') {
      panRight.setFromMatrixColumn(camera.matrixWorld, 0);
      panUp.setFromMatrixColumn(camera.matrixWorld, 1);
      const s = camera.position.distanceTo(camRig.curTarget) * .0011;
      camRig.userPan.addScaledVector(panRight, -dx * s).addScaledVector(panUp, dy * s);
      if (camRig.userPan.length() > 26) camRig.userPan.setLength(26);
    } else {
      const sens = camRig.mode === 'interior' ? .0032 : .0042;
      camRig.userYaw -= dx * sens;
      camRig.userPitch = clamp(camRig.userPitch + dy * (camRig.mode === 'interior' ? .0026 : .0032), shot.pitch[0], shot.pitch[1]);
    }
    camRig.autoTimer = Math.min(camRig.autoTimer, 3);
  });
  const release = e => {
    if (!pointers.has(e.pointerId)) return;
    pointers.delete(e.pointerId);
    if (pointers.size < 2) pinchDist = 0;
    if (pointers.size === 0) {
      camRig.dragging = false;
      canvas.classList.remove('dragging');
    } else if (pointers.size === 1) {
      camRig.dragging = true;
      camRig.dragPan = false;
    }
  };
  canvas.addEventListener('pointerup', release);
  canvas.addEventListener('pointercancel', release);
  canvas.addEventListener('lostpointercapture', release);
  canvas.addEventListener('wheel', e => {
    e.preventDefault();
    if (camRig.mode === 'interior') return;
    camRig.userZoom = clamp(camRig.userZoom * Math.exp(e.deltaY * .0011), .5, 1.9);
    camRig.interactTimer = 14;
    camRig.autoTimer = Math.min(camRig.autoTimer, 3);
  }, { passive: false });
  canvas.addEventListener('dblclick', () => {
    camRig.userYaw = 0; camRig.userPitch = 0; camRig.userZoom = 1;
    camRig.userPan.set(0, 0, 0);
    showToast('视角已复位');
  });
}

// ── post-processing: HDR scene → bright → blur → ACES composite ─────────
const FS_VERT = `
  varying vec2 vUv;
  void main() {
    vUv = uv;
    gl_Position = vec4(position.xy, 0.0, 1.0);
  }
`;

const post = {
  quadScene: null, quadCam: null, quad: null,
  sceneRT: null, brightRT: null, bloomA: null, bloomB: null,
  brightMat: null, blurMat: null, compositeMat: null,
  width: 1, height: 1, useHDR: false
};

function initPost() {
  post.quadScene = new THREE.Scene();
  post.quadCam = new THREE.Camera();
  const quadGeo = new THREE.PlaneGeometry(2, 2);

  post.brightMat = new THREE.ShaderMaterial({
    depthTest: false, depthWrite: false,
    uniforms: { tDiffuse: { value: null }, uThreshold: { value: .82 } },
    vertexShader: FS_VERT,
    fragmentShader: `
      uniform sampler2D tDiffuse;
      uniform float uThreshold;
      varying vec2 vUv;
      void main() {
        vec3 c = texture2D(tDiffuse, vUv).rgb;
        float br = max(c.r, max(c.g, c.b));
        float w = smoothstep(uThreshold, uThreshold + 0.55, br);
        gl_FragColor = vec4(c * w, 1.0);
      }
    `
  });

  post.blurMat = new THREE.ShaderMaterial({
    depthTest: false, depthWrite: false,
    uniforms: { tDiffuse: { value: null }, uDir: { value: new THREE.Vector2(1, 0) } },
    vertexShader: FS_VERT,
    fragmentShader: `
      uniform sampler2D tDiffuse;
      uniform vec2 uDir;
      varying vec2 vUv;
      void main() {
        vec3 sum = texture2D(tDiffuse, vUv).rgb * 0.227027;
        sum += (texture2D(tDiffuse, vUv + uDir * 1.384615).rgb + texture2D(tDiffuse, vUv - uDir * 1.384615).rgb) * 0.316216;
        sum += (texture2D(tDiffuse, vUv + uDir * 3.230769).rgb + texture2D(tDiffuse, vUv - uDir * 3.230769).rgb) * 0.070270;
        gl_FragColor = vec4(sum, 1.0);
      }
    `
  });

  post.compositeMat = new THREE.ShaderMaterial({
    depthTest: false, depthWrite: false,
    uniforms: {
      tScene: { value: null },
      tBloom: { value: null },
      uExposure: { value: 1.0 },
      uBloom: { value: .3 },
      uSaturation: { value: 1.05 },
      uResolution: { value: new THREE.Vector2(1, 1) },
      uTime: { value: 0 },
      uGrain: { value: .016 }
    },
    vertexShader: FS_VERT,
    fragmentShader: `
      uniform sampler2D tScene;
      uniform sampler2D tBloom;
      uniform float uExposure;
      uniform float uBloom;
      uniform float uSaturation;
      uniform vec2 uResolution;
      uniform float uTime;
      uniform float uGrain;
      varying vec2 vUv;

      float luma(vec3 c) { return dot(c, vec3(0.299, 0.587, 0.114)); }
      vec3 acesFilm(vec3 x) {
        return clamp((x * (2.51 * x + 0.03)) / (x * (2.43 * x + 0.59) + 0.14), 0.0, 1.0);
      }
      void main() {
        vec2 px = 1.0 / uResolution;
        vec3 cM = texture2D(tScene, vUv).rgb;
        vec3 cN = texture2D(tScene, vUv + vec2(0.0, px.y)).rgb;
        vec3 cS = texture2D(tScene, vUv - vec2(0.0, px.y)).rgb;
        vec3 cE = texture2D(tScene, vUv + vec2(px.x, 0.0)).rgb;
        vec3 cW = texture2D(tScene, vUv - vec2(px.x, 0.0)).rgb;
        float lM = luma(cM), lN = luma(cN), lS = luma(cS), lE = luma(cE), lW = luma(cW);
        float lMin = min(lM, min(min(lN, lS), min(lE, lW)));
        float lMax = max(lM, max(max(lN, lS), max(lE, lW)));
        vec3 cAvg = (cM * 2.0 + cN + cS + cE + cW) / 6.0;
        float edge = smoothstep(0.06, 0.42, (lMax - lMin) / max(lMax, 0.0001));
        vec3 c = mix(cM, cAvg, edge * 0.62);

        vec3 bloom = texture2D(tBloom, vUv).rgb;
        c += bloom * uBloom;

        c *= uExposure;
        c = acesFilm(c);

        float l = luma(c);
        c = mix(vec3(l), c, uSaturation);

        c = max(c, 0.0);
        c = pow(c, vec3(1.0 / 2.2));

        vec2 q = (vUv - 0.5) * vec2(1.08, 1.0);
        float vig = 1.0 - smoothstep(0.34, 1.02, length(q)) * 0.34;
        c *= vig;

        float g = fract(sin(dot(vUv * uResolution + uTime, vec2(12.9898, 78.233))) * 43758.5453) - 0.5;
        c += g * uGrain;

        gl_FragColor = vec4(c, 1.0);
      }
    `
  });

  post.quad = new THREE.Mesh(quadGeo, post.compositeMat);
  post.quad.frustumCulled = false;
  post.quadScene.add(post.quad);

  post.useHDR = supportsHDRTargets();
  resizePost();
}

function resizePost() {
  const size = renderer.getDrawingBufferSize(new THREE.Vector2());
  const w = Math.max(4, Math.floor(size.x)), h = Math.max(4, Math.floor(size.y));
  post.width = w; post.height = h;
  const type = post.useHDR ? THREE.HalfFloatType : THREE.UnsignedByteType;
  const opts = { minFilter: THREE.LinearFilter, magFilter: THREE.LinearFilter, format: THREE.RGBAFormat, type, depthBuffer: true, stencilBuffer: false };
  if (post.sceneRT) post.sceneRT.dispose();
  post.sceneRT = new THREE.WebGLRenderTarget(w, h, opts);
  const bw = Math.max(4, Math.floor(w / 4)), bh = Math.max(4, Math.floor(h / 4));
  const bopts = { minFilter: THREE.LinearFilter, magFilter: THREE.LinearFilter, format: THREE.RGBAFormat, type, depthBuffer: false, stencilBuffer: false };
  if (post.brightRT) post.brightRT.dispose();
  if (post.bloomA) post.bloomA.dispose();
  if (post.bloomB) post.bloomB.dispose();
  post.brightRT = new THREE.WebGLRenderTarget(bw, bh, bopts);
  post.bloomA = new THREE.WebGLRenderTarget(bw, bh, bopts);
  post.bloomB = new THREE.WebGLRenderTarget(bw, bh, bopts);
  post.compositeMat.uniforms.uResolution.value.set(w, h);
}

function renderFrame(t) {
  const e = envState.current;
  camera.updateMatrixWorld();

  // 1 · planar reflection (also refreshes the shadow map once per frame)
  if (reflectionRT && water) {
    updateReflectionCamera();
    water.visible = false;
    renderer.shadowMap.autoUpdate = true;
    renderer.clippingPlanes = [waterClip];
    renderer.setRenderTarget(reflectionRT);
    renderer.clear();
    renderer.render(scene, reflectionCamera);
    renderer.clippingPlanes = [];
    renderer.shadowMap.autoUpdate = false;
    water.visible = true;
  } else {
    renderer.shadowMap.autoUpdate = true;
  }

  // 2 · main HDR pass
  renderer.setRenderTarget(post.sceneRT);
  renderer.clear();
  renderer.render(scene, camera);
  renderer.shadowMap.autoUpdate = true;

  // 3 · bloom
  const bloomAmount = quality.bloom ? e.bloom : 0;
  if (quality.bloom && bloomAmount > .001) {
    post.brightMat.uniforms.tDiffuse.value = post.sceneRT.texture;
    post.quad.material = post.brightMat;
    renderer.setRenderTarget(post.brightRT);
    renderer.render(post.quadScene, post.quadCam);

    post.blurMat.uniforms.tDiffuse.value = post.brightRT.texture;
    post.blurMat.uniforms.uDir.value.set(1 / post.brightRT.width, 0);
    post.quad.material = post.blurMat;
    renderer.setRenderTarget(post.bloomA);
    renderer.render(post.quadScene, post.quadCam);

    post.blurMat.uniforms.tDiffuse.value = post.bloomA.texture;
    post.blurMat.uniforms.uDir.value.set(0, 1 / post.brightRT.height);
    renderer.setRenderTarget(post.bloomB);
    renderer.render(post.quadScene, post.quadCam);

    post.compositeMat.uniforms.tBloom.value = post.bloomB.texture;
  } else {
    post.compositeMat.uniforms.tBloom.value = post.sceneRT.texture;
  }

  // 4 · composite to screen
  post.compositeMat.uniforms.tScene.value = post.sceneRT.texture;
  post.compositeMat.uniforms.uExposure.value = e.exposure;
  post.compositeMat.uniforms.uBloom.value = bloomAmount;
  post.compositeMat.uniforms.uSaturation.value = e.saturation;
  post.compositeMat.uniforms.uTime.value = t % 100;
  post.quad.material = post.compositeMat;
  renderer.setRenderTarget(null);
  renderer.render(post.quadScene, post.quadCam);
}

// ── synthesized ambient audio ───────────────────────────────────────────
const audioState = {
  ctx: null, master: null, buf: null, on: false,
  nodes: {}, chimeTimer: 6, clack: 0
};

function initAudio() {
  if (audioState.ctx) return true;
  const AC = window.AudioContext || window.webkitAudioContext;
  if (!AC) return false;
  try {
    const ctx = new AC();
    const master = ctx.createGain();
    master.gain.value = 0;
    master.connect(ctx.destination);

    // 4 seconds of soft pink-ish noise
    const len = Math.floor(ctx.sampleRate * 4);
    const buf = ctx.createBuffer(1, len, ctx.sampleRate);
    const data = buf.getChannelData(0);
    let b0 = 0, b1 = 0, b2 = 0;
    for (let i = 0; i < len; i++) {
      const white = Math.random() * 2 - 1;
      b0 = .997 * b0 + .029 * white;
      b1 = .985 * b1 + .032 * white;
      b2 = .95 * b2 + .048 * white;
      data[i] = (b0 + b1 + b2 + white * .02) * .35;
    }
    audioState.buf = buf;
    const noise = rate => {
      const s = ctx.createBufferSource();
      s.buffer = buf; s.loop = true; s.playbackRate.value = rate;
      return s;
    };

    // ocean wash
    const oceanSrc = noise(.85); oceanSrc.start();
    const oceanLP = ctx.createBiquadFilter(); oceanLP.type = 'lowpass'; oceanLP.frequency.value = 430; oceanLP.Q.value = .4;
    const oceanG = ctx.createGain(); oceanG.gain.value = .28;
    oceanSrc.connect(oceanLP); oceanLP.connect(oceanG); oceanG.connect(master);
    const swellLfo = ctx.createOscillator(); swellLfo.frequency.value = .085;
    const swellDepth = ctx.createGain(); swellDepth.gain.value = .13;
    swellLfo.connect(swellDepth); swellDepth.connect(oceanG.gain); swellLfo.start();

    // foam hiss
    const hissSrc = noise(1.3); hissSrc.start();
    const hissBP = ctx.createBiquadFilter(); hissBP.type = 'bandpass'; hissBP.frequency.value = 1700; hissBP.Q.value = .35;
    const hissG = ctx.createGain(); hissG.gain.value = .045;
    hissSrc.connect(hissBP); hissBP.connect(hissG); hissG.connect(master);
    const hissLfo = ctx.createOscillator(); hissLfo.frequency.value = .11;
    const hissDepth = ctx.createGain(); hissDepth.gain.value = .028;
    hissLfo.connect(hissDepth); hissDepth.connect(hissG.gain); hissLfo.start();

    // wind
    const windSrc = noise(.72); windSrc.start();
    const windBP = ctx.createBiquadFilter(); windBP.type = 'bandpass'; windBP.frequency.value = 540; windBP.Q.value = .65;
    const windG = ctx.createGain(); windG.gain.value = .06;
    windSrc.connect(windBP); windBP.connect(windG); windG.connect(master);

    // rain
    const rainSrc = noise(1.55); rainSrc.start();
    const rainHP = ctx.createBiquadFilter(); rainHP.type = 'highpass'; rainHP.frequency.value = 2100;
    const rainLP = ctx.createBiquadFilter(); rainLP.type = 'lowpass'; rainLP.frequency.value = 6800;
    const rainG = ctx.createGain(); rainG.gain.value = 0;
    rainSrc.connect(rainHP); rainHP.connect(rainLP); rainLP.connect(rainG); rainG.connect(master);

    // train rumble
    const rumbleSrc = noise(.32); rumbleSrc.start();
    const rumbleLP = ctx.createBiquadFilter(); rumbleLP.type = 'lowpass'; rumbleLP.frequency.value = 150;
    const rumbleG = ctx.createGain(); rumbleG.gain.value = 0;
    rumbleSrc.connect(rumbleLP); rumbleLP.connect(rumbleG); rumbleG.connect(master);
    const hum = ctx.createOscillator(); hum.type = 'triangle'; hum.frequency.value = 51;
    const humG = ctx.createGain(); humG.gain.value = .022;
    hum.connect(humG); humG.connect(rumbleG); hum.start();

    audioState.ctx = ctx;
    audioState.master = master;
    audioState.nodes = { oceanG, windG, windBP, rainG, rumbleG };
    return true;
  } catch (err) {
    return false;
  }
}

function setSound(on) {
  if (on) {
    if (!initAudio()) { showToast('此浏览器无法播放环境音'); return; }
    if (audioState.ctx.state === 'suspended') audioState.ctx.resume();
    audioState.on = true;
    const now = audioState.ctx.currentTime;
    audioState.master.gain.cancelScheduledValues(now);
    audioState.master.gain.setTargetAtTime(.55, now, .7);
  } else if (audioState.ctx) {
    audioState.on = false;
    audioState.master.gain.setTargetAtTime(0, audioState.ctx.currentTime, .25);
  }
  const btn = document.getElementById('sound-btn');
  if (btn) btn.classList.toggle('active', audioState.on);
  showToast(audioState.on ? '环境音 · 开启' : '环境音 · 静音');
}

function playWindChime() {
  const ctx = audioState.ctx;
  if (!ctx) return;
  const notes = [1046.5, 1174.7, 1318.5, 1568.0, 1760.0, 2093.0];
  const count = 2 + Math.floor(Math.random() * 2);
  const base = ctx.currentTime + .06;
  for (let i = 0; i < count; i++) {
    const f = notes[Math.floor(Math.random() * notes.length)];
    const t0 = base + i * (.2 + Math.random() * .28);
    const osc = ctx.createOscillator(); osc.type = 'sine'; osc.frequency.value = f * (1 + (Math.random() - .5) * .004);
    const g = ctx.createGain();
    g.gain.setValueAtTime(0, t0);
    g.gain.linearRampToValueAtTime(.045, t0 + .012);
    g.gain.exponentialRampToValueAtTime(.0001, t0 + 2.6);
    osc.connect(g); g.connect(audioState.master);
    osc.start(t0); osc.stop(t0 + 2.8);
    const o2 = ctx.createOscillator(); o2.type = 'sine'; o2.frequency.value = f * 2.76;
    const g2 = ctx.createGain();
    g2.gain.setValueAtTime(0, t0);
    g2.gain.linearRampToValueAtTime(.010, t0 + .008);
    g2.gain.exponentialRampToValueAtTime(.0001, t0 + 1.1);
    o2.connect(g2); g2.connect(audioState.master);
    o2.start(t0); o2.stop(t0 + 1.2);
  }
}

function playClack(level) {
  const ctx = audioState.ctx;
  if (!ctx || !audioState.buf) return;
  for (let k = 0; k < 2; k++) {
    const t0 = ctx.currentTime + k * .085;
    const src = ctx.createBufferSource();
    src.buffer = audioState.buf;
    src.playbackRate.value = 1.4 + Math.random() * .3;
    const bp = ctx.createBiquadFilter(); bp.type = 'bandpass'; bp.frequency.value = 900 + Math.random() * 260; bp.Q.value = 1.3;
    const g = ctx.createGain();
    g.gain.setValueAtTime(0, t0);
    g.gain.linearRampToValueAtTime(.15 * level, t0 + .008);
    g.gain.exponentialRampToValueAtTime(.0001, t0 + .1);
    src.connect(bp); bp.connect(g); g.connect(audioState.master);
    src.start(t0, Math.random() * 2, .12);
  }
}

function updateAudio(dt, t) {
  if (!audioState.ctx || !audioState.on) return;
  const e = envState.current;
  const n = audioState.nodes;
  const now = audioState.ctx.currentTime;
  const speed = Math.abs(train.speed);
  const sp = smoothstep(.2, 15, speed);
  n.windG.gain.setTargetAtTime(.045 + .075 * (.35 + e.rain * .95 + sp * .5), now, .4);
  n.windBP.frequency.setTargetAtTime(480 + e.rain * 320 + sp * 360, now, .5);
  n.rainG.gain.setTargetAtTime(e.rain * .32, now, .5);
  n.rumbleG.gain.setTargetAtTime(sp * .46, now, .22);
  n.oceanG.gain.setTargetAtTime(.24 + e.rain * .05, now, .9);

  audioState.chimeTimer -= dt;
  if (audioState.chimeTimer <= 0) {
    audioState.chimeTimer = 7 + Math.random() * 11;
    playWindChime();
  }
  if (sp > .04) {
    audioState.clack += dt * speed * .34;
    if (audioState.clack > 1) {
      audioState.clack = 0;
      playClack(0.35 + sp * .65);
    }
  } else {
    audioState.clack = 0;
  }
}

// ── UI wiring ───────────────────────────────────────────────────────────
let toastTimer = 0;
function showToast(text) {
  if (!ui.toast) return;
  ui.toast.textContent = text;
  ui.toast.classList.add('show');
  clearTimeout(toastTimer);
  toastTimer = setTimeout(() => ui.toast.classList.remove('show'), 1900);
}

function updateEnvUI() {
  const p = TIME_PRESETS[envState.key];
  if (!p) return;
  document.querySelectorAll('.env-btn[data-time]').forEach(b => b.classList.toggle('active', b.dataset.time === envState.key));
  const rainBtn = document.getElementById('rain-btn');
  if (rainBtn) rainBtn.classList.toggle('active', envState.rain);
  if (ui.now) ui.now.textContent = `${envState.rain ? '细雨' : (WEATHER_LABEL[envState.key] || '晴')} · ${p.name}`;
  if (ui.clock) ui.clock.textContent = p.clock;
  if (ui.photoEnv) ui.photoEnv.textContent = p.en + (envState.rain ? ' · RAIN' : '');
}

function setEnvironment(key, fromUser = true) {
  if (!TIME_PRESETS[key]) return;
  envState.key = key;
  envState.target = buildEnv(key, envState.rain);
  refreshEnvMap(envState.target);
  updateEnvUI();
  if (fromUser) showToast(`${TIME_PRESETS[key].name}${envState.rain ? ' · 细雨' : ''}`);
  if (audioState.on) audioState.chimeTimer = Math.min(audioState.chimeTimer, .7);
}

function toggleRain(fromUser = true) {
  envState.rain = !envState.rain;
  envState.target = buildEnv(envState.key, envState.rain);
  refreshEnvMap(envState.target);
  updateEnvUI();
  if (fromUser) showToast(envState.rain ? '细雨落下来了' : '雨停了');
}

function setAuto(on) {
  camRig.auto = on;
  camRig.autoTimer = 0;
  camRig.interactTimer = 0;
  const btn = document.getElementById('auto-btn');
  if (btn) btn.classList.toggle('active', on);
  showToast(on ? '自动漫游 · 开启' : '自动漫游 · 暂停');
}

function togglePhoto() {
  const on = document.body.classList.toggle('photo');
  showToast(on ? '摄影模式 · 按 P 或 Esc 退出' : '回到站台');
}

function toggleHideUI() {
  const hidden = document.body.classList.toggle('hide-ui');
  if (!hidden) showToast('界面已恢复');
}

function onKeyDown(e) {
  if (e.ctrlKey || e.metaKey || e.altKey) return;
  const tag = (e.target && e.target.tagName) || '';
  if (tag === 'INPUT' || tag === 'TEXTAREA') return;
  const k = (e.key || '').toLowerCase();
  const modeIdx = ['1', '2', '3', '4', '5'].indexOf(k);
  if (modeIdx >= 0) { setCameraMode(CAMERA_ORDER[modeIdx], true); return; }
  if (k === 'q') {
    const idx = TIME_ORDER.indexOf(envState.key);
    setEnvironment(TIME_ORDER[(idx + 1) % TIME_ORDER.length], true);
    return;
  }
  if (e.code === 'Space' || k === ' ') {
    e.preventDefault();
    if (!e.repeat) setAuto(!camRig.auto);
    return;
  }
  if (e.repeat) return;
  if (k === 'r') toggleRain(true);
  else if (k === 'm') setSound(!audioState.on);
  else if (k === 'p') togglePhoto();
  else if (k === 'h') toggleHideUI();
  else if (k === 'escape') {
    if (document.body.classList.contains('photo')) togglePhoto();
    else if (document.body.classList.contains('hide-ui')) toggleHideUI();
  }
}

function initUI() {
  document.querySelectorAll('.mode-btn').forEach(btn => {
    btn.addEventListener('click', () => setCameraMode(btn.dataset.camera, true));
  });
  document.querySelectorAll('.env-btn[data-time]').forEach(btn => {
    btn.addEventListener('click', () => setEnvironment(btn.dataset.time, true));
  });
  const rainBtn = document.getElementById('rain-btn');
  if (rainBtn) rainBtn.addEventListener('click', () => toggleRain(true));
  const autoBtn = document.getElementById('auto-btn');
  if (autoBtn) autoBtn.addEventListener('click', () => setAuto(!camRig.auto));
  const soundBtn = document.getElementById('sound-btn');
  if (soundBtn) soundBtn.addEventListener('click', () => setSound(!audioState.on));
  const photoBtn = document.getElementById('photo-btn');
  if (photoBtn) photoBtn.addEventListener('click', () => togglePhoto());
  window.addEventListener('keydown', onKeyDown);
  if (ui.intro) ui.intro.addEventListener('click', () => { if (sceneReady) hideIntro(); });
  // keep buttons from stealing keyboard focus / space bar after click
  document.querySelectorAll('.control-dock button').forEach(b => b.addEventListener('pointerup', () => b.blur()));
  updateEnvUI();
}

let sceneReady = false;
let introHidden = false;
function hideIntro() {
  if (introHidden) return;
  introHidden = true;
  if (ui.loadingText) ui.loadingText.textContent = '潮風が満ちてきました';
  setTimeout(() => { if (ui.intro) ui.intro.classList.add('ready'); }, 280);
  setTimeout(() => { if (ui.intro && ui.intro.parentNode) ui.intro.parentNode.removeChild(ui.intro); }, 2400);
}

// ── dynamic details ─────────────────────────────────────────────────────
function updateSceneDynamics(dt, t) {
  const e = envState.current;
  windUniforms.uTime.value = t;
  windUniforms.uWind.value = .38 + e.rain * .55 + .14 * Math.sin(t * .21);
  skyUniforms.uTime.value = t;
  waterUniforms.uTime.value = t;
  if (seabed && seabed.userData.uniforms) seabed.userData.uniforms.uTime.value = t;

  if (shoreFoamTexture) {
    shoreFoamTexture.offset.x = (t * .034) % 1;
    shoreFoam.material.opacity = .4 + .1 * Math.sin(t * .8) + e.rain * .12;
  }
  // clouds drift almost imperceptibly
  for (let i = 0; i < cloudBanks.length; i++) {
    const b = cloudBanks[i];
    if (b.userData.baseX === undefined) continue;
    b.position.x = b.userData.baseX + Math.sin(t * .013 + b.userData.phase) * 14;
    b.position.z = b.userData.baseZ + Math.cos(t * .011 + b.userData.phase * 1.3) * 7;
  }
  // cherry canopies
  for (const tr of cherryTrees) {
    const sw = .55 + e.rain * .8;
    tr.canopySway.rotation.z = Math.sin(t * .85 + tr.phase) * .016 * sw;
    tr.canopySway.rotation.x = Math.cos(t * .67 + tr.phase * 1.3) * .011 * sw;
  }
  if (chimeRef) {
    const k = .5 + e.rain;
    chimeRef.rotation.z = Math.sin(t * 1.6) * .07 * k + Math.sin(t * 2.7 + 1.1) * .03 * k;
    chimeRef.rotation.x = Math.cos(t * 1.3 + .4) * .05 * k;
  }
  if (flowerIslet) {
    flowerIslet.position.y = Math.sin(t * .55) * .035;
    flowerIslet.rotation.z = Math.sin(t * .42) * .008;
  }

  updatePetals(dt, t, e);
  updateRain(dt, t, e);
  updateFireflies(t, e);
}

// ── boot + main loop ────────────────────────────────────────────────────
let rawFpsTime = 0, rawFpsFrames = 0, perfCooldown = 5, frameCount = 0;

function onResize() {
  const w = window.innerWidth, h = window.innerHeight;
  pixelRatio = Math.min(window.devicePixelRatio || 1, quality.maxPixelRatio);
  renderer.setPixelRatio(pixelRatio);
  renderer.setSize(w, h, false);
  camera.aspect = w / h;
  camera.updateProjectionMatrix();
  if (post.sceneRT) resizePost();
}

function tick() {
  requestAnimationFrame(tick);
  const rawDt = clock.getDelta();
  const dt = Math.min(rawDt, .05);
  elapsed += dt;
  const t = elapsed;
  frameCount++;

  // environment easing
  const cur = envState.current, target = envState.target;
  if (cur && target) {
    const k = 1 - Math.exp(-2.1 * dt);
    let done = true;
    for (const key of NUM_KEYS) {
      const d = target[key] - cur[key];
      if (Math.abs(d) > 0.0008) { cur[key] += d * k; if (key !== 'rain') done = false; }
      else cur[key] = target[key];
    }
    for (const key of COLOR_KEYS) {
      const c = cur[key], tc = target[key];
      if (Math.abs(c.r - tc.r) + Math.abs(c.g - tc.g) + Math.abs(c.b - tc.b) > 0.004) { c.lerp(tc, k); done = false; }
      else c.copy(tc);
    }
    if (cur.sunDir.distanceToSquared(target.sunDir) > 0.00003) { cur.sunDir.lerp(target.sunDir, k).normalize(); done = false; }
    else cur.sunDir.copy(target.sunDir);
    if (done) copyEnv(cur, target);
    applyEnv(cur);
  }

  updateTrain(dt, t);
  updateSceneDynamics(dt, t);
  updateCamera(dt, t);
  updateAudio(dt, t);
  renderFrame(t);

  // adaptive resolution if the frame rate sags
  if (sceneReady) {
    rawFpsTime += rawDt; rawFpsFrames++;
    if (perfCooldown > 0) perfCooldown -= rawDt;
    if (rawFpsTime > 2.5) {
      const fps = rawFpsFrames / rawFpsTime;
      rawFpsTime = 0; rawFpsFrames = 0;
      if (fps < 25 && perfCooldown <= 0 && pixelRatio > .85 && !document.hidden) {
        pixelRatio = Math.max(.85, pixelRatio * .84);
        renderer.setPixelRatio(pixelRatio);
        renderer.setSize(window.innerWidth, window.innerHeight, false);
        resizePost();
        perfCooldown = 6;
      }
    }
  }

  if (frameCount === 3) {
    sceneReady = true;
    hideIntro();
  }
}

function init() {
  buildTextures();
  buildMaterials();
  buildStationTextures();
  createCloudBanks();
  createWater();
  createSeabed();
  createIsland();
  createUnderwaterDetails();
  createTrack();
  createStation();
  createGarden();
  createTrain();
  addTrainInteriorLiners();

  // collect references for per-frame animation
  stationGroup.traverse(o => { if (o.userData && o.userData.chime) chimeRef = o.userData.chime; });
  cloudBanks.forEach((b, i) => {
    b.userData.baseX = b.position.x;
    b.userData.baseZ = b.position.z;
    b.userData.phase = i * 1.7;
  });

  // remember authored envMapIntensity per material
  scene.traverse(o => {
    if (!o.material) return;
    const mats = Array.isArray(o.material) ? o.material : [o.material];
    for (const m of mats) {
      if (m && m.envMapIntensity !== undefined && !baseEnvIntensity.has(m)) {
        baseEnvIntensity.set(m, m.envMapIntensity);
      }
    }
  });

  // initial environment
  envState.key = 'afternoon';
  envState.rain = false;
  envState.target = buildEnv('afternoon', false);
  envState.current = cloneEnv(envState.target);
  refreshEnvMap(envState.target);
  initFireflies();
  applyEnv(envState.current);

  initPost();
  createPetalSystem();
  createRainSystem();
  initControls();
  initUI();

  // initial camera pose
  camRig.mode = 'hero';
  camRig.auto = true;
  camRig.autoTimer = 0;
  camRig.introTimer = 0;
  camRig.trainZ = train.z;
  const shot = SHOTS.hero;
  shot.compute(camRig.shotPos, camRig.shotTarget, 0, 0);
  camRig.curPos.copy(camRig.shotPos);
  camRig.curTarget.copy(camRig.shotTarget);
  camRig.curFov = shot.fov;
  camRig.trans = 1;
  camera.position.copy(camRig.curPos);
  camera.lookAt(camRig.curTarget);
  camera.fov = camRig.curFov;
  camera.updateProjectionMatrix();
  camera.updateMatrixWorld();

  window.addEventListener('resize', onResize);
  document.addEventListener('visibilitychange', () => {
    if (!document.hidden) clock.getDelta();
  });
  canvas.addEventListener('webglcontextlost', ev => {
    ev.preventDefault();
    showToast('显示上下文丢失，请刷新页面');
  });

  // debug / test hooks
  window.__ocean = {
    scene, camera, renderer, envState, camRig, train, post, quality, SHOTS,
    setEnvironment, setCameraMode, toggleRain, setAuto, togglePhoto, setSound, showToast,
    get time() { return elapsed; },
    set time(v) { elapsed = v; }
  };

  clock.start();
  requestAnimationFrame(tick);
}

init();
})();
