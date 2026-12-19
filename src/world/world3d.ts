// Renderização 3D (Three.js) de um mundo com relevo e estrada reais.
import * as THREE from 'three';
import { Sky } from 'three/examples/jsm/objects/Sky.js';
import { mergeGeometries } from 'three/examples/jsm/utils/BufferGeometryUtils.js';
import { LoadedWorld } from './data';

const ROAD_HALF = 3.6;
const isMobile = () => matchMedia('(pointer: coarse)').matches;

function rng(seed: number) {
  let s = seed >>> 0;
  return () => {
    s = (s + 0x6d2b79f5) >>> 0;
    let t = Math.imul(s ^ (s >>> 15), s | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

/** Consulta de altura do terreno (malha próxima, com a distante como reserva). */
class Terrain {
  constructor(private w: LoadedWorld) {}
  private sample(g: LoadedWorld['data']['near'], h: Int16Array, x: number, z: number) {
    const fx = (x - g.x0) / g.spacing;
    const fz = (z - g.z0) / g.spacing;
    if (fx < 0 || fz < 0 || fx >= g.nx - 1 || fz >= g.nz - 1) return null;
    const i = Math.floor(fx), j = Math.floor(fz);
    const tx = fx - i, tz = fz - j;
    const v = (a: number, b: number) => h[(j + b) * g.nx + i + a] / 10;
    return (v(0, 0) * (1 - tx) + v(1, 0) * tx) * (1 - tz) + (v(0, 1) * (1 - tx) + v(1, 1) * tx) * tz;
  }
  height(x: number, z: number) {
    return this.sample(this.w.data.near, this.w.near, x, z) ?? this.sample(this.w.data.far, this.w.far, x, z) ?? 0;
  }
}

/** Índice espacial da estrada: distância do ponto mais próximo. */
class RoadIndex {
  private cells = new Map<string, number[]>();
  constructor(private road: LoadedWorld['data']['road'], private cell = 25) {
    road.forEach((p, i) => {
      const k = `${Math.floor(p[0] / cell)},${Math.floor(p[1] / cell)}`;
      (this.cells.get(k) ?? this.cells.set(k, []).get(k)!).push(i);
    });
  }
  distance(x: number, z: number) {
    const cx = Math.floor(x / this.cell), cz = Math.floor(z / this.cell);
    let best = Infinity;
    for (let a = -1; a <= 1; a++) for (let b = -1; b <= 1; b++) {
      for (const i of this.cells.get(`${cx + a},${cz + b}`) ?? []) {
        best = Math.min(best, Math.hypot(this.road[i][0] - x, this.road[i][1] - z));
      }
    }
    return best;
  }
}

export class World3D {
  private renderer: THREE.WebGLRenderer;
  private scene = new THREE.Scene();
  private camera = new THREE.PerspectiveCamera(62, 1, 0.3, 20000);
  private sun = new THREE.DirectionalLight(0xfff4e0, 2.6);
  private rider: ReturnType<typeof buildRider>;
  private camPos = new THREE.Vector3();
  private camFwd = new THREE.Vector3();
  private terrain: Terrain;
  private firstFrame = true;
  private lastT = performance.now();
  private road: LoadedWorld['data']['road'];
  private step: number;

  constructor(private canvas: HTMLCanvasElement, private world: LoadedWorld) {
    const mobile = isMobile();
    this.road = world.data.road;
    this.step = world.data.roadStep;
    this.renderer = new THREE.WebGLRenderer({ canvas, antialias: !mobile, powerPreference: 'high-performance' });
    this.renderer.setPixelRatio(Math.min(devicePixelRatio, mobile ? 1.5 : 2));
    this.renderer.toneMapping = THREE.ACESFilmicToneMapping;
    this.renderer.toneMappingExposure = 0.9;
    this.renderer.shadowMap.enabled = !mobile;
    this.renderer.shadowMap.type = THREE.PCFSoftShadowMap;

    const terrain = (this.terrain = new Terrain(world));
    const index = new RoadIndex(this.road);

    // céu e névoa (perspectiva atmosférica da serra)
    const sky = new Sky();
    sky.scale.setScalar(15000);
    const sunDir = new THREE.Vector3().setFromSphericalCoords(1, THREE.MathUtils.degToRad(55), THREE.MathUtils.degToRad(140));
    const u = sky.material.uniforms;
    u.turbidity.value = 5;
    u.rayleigh.value = 1.4;
    u.mieCoefficient.value = 0.004;
    u.mieDirectionalG.value = 0.8;
    u.sunPosition.value.copy(sunDir);
    this.scene.add(sky);
    this.scene.fog = new THREE.Fog(0xbcd3e6, 400, 9000);

    this.scene.add(new THREE.HemisphereLight(0xd6e8ff, 0x46553a, 1.1));
    this.sun.position.copy(sunDir).multiplyScalar(200);
    this.sun.castShadow = true;
    this.sun.shadow.mapSize.set(2048, 2048);
    const sc = this.sun.shadow.camera;
    sc.left = sc.bottom = -45;
    sc.right = sc.top = 45;
    sc.near = 1;
    sc.far = 500;
    this.sun.shadow.bias = -0.0005;
    this.scene.add(this.sun, this.sun.target);

    this.scene.add(buildTerrain(world, 'near', index));
    this.scene.add(buildTerrain(world, 'far', index));
    this.scene.add(buildRoad(this.road, this.renderer));
    this.scene.add(buildGuardrails(this.road, terrain));
    this.scene.add(...buildVegetation(world, terrain, index, mobile ? 16000 : 55000));
    this.scene.add(buildSummit(this.road));

    this.rider = buildRider();
    this.scene.add(this.rider.group);
    this.resize();
  }

  /** Posição na estrada a `d` metros do início. */
  private roadAt(d: number, out = new THREE.Vector3()) {
    const f = Math.min(Math.max(d / this.step, 0), this.road.length - 1.001);
    const i = Math.floor(f), t = f - i;
    const a = this.road[i], b = this.road[i + 1];
    return out.set(a[0] + (b[0] - a[0]) * t, a[2] + (b[2] - a[2]) * t + 0.05, a[1] + (b[1] - a[1]) * t);
  }

  resize() {
    const w = this.canvas.clientWidth, h = this.canvas.clientHeight;
    if (!w || !h) return;
    this.renderer.setSize(w, h, false);
    this.camera.aspect = w / h;
    this.camera.updateProjectionMatrix();
  }

  render(distance: number, crank: number, speedMs: number) {
    const now = performance.now();
    const dt = Math.min(0.1, (now - this.lastT) / 1000);
    this.lastT = now;

    const pos = this.roadAt(distance);
    const ahead = this.roadAt(distance + 2.5);
    // ciclista na faixa da direita
    const fwd = new THREE.Vector3().subVectors(ahead, pos).setY(0).normalize();
    const right = new THREE.Vector3(-fwd.z, 0, fwd.x);
    const riderPos = pos.clone().addScaledVector(right, 1.5);
    this.rider.group.position.copy(riderPos);
    this.rider.group.lookAt(riderPos.clone().add(fwd));
    this.rider.pedal(crank, speedMs);

    // câmera de perseguição: segue a direção do ciclista suavizada (abre nos cotovelos)
    // e nunca fica abaixo do terreno
    const turn = this.firstFrame ? 1 : 1 - Math.exp(-dt * 2.5);
    this.camFwd.lerp(fwd, turn).setY(0).normalize();
    const want = riderPos.clone().addScaledVector(this.camFwd, -6.5);
    want.y = Math.max(riderPos.y + 2.3, this.terrain.height(want.x, want.z) + 1.5);
    this.camPos.lerp(want, this.firstFrame ? 1 : 1 - Math.exp(-dt * 6));
    this.firstFrame = false;
    this.camera.position.copy(this.camPos);
    this.camera.lookAt(riderPos.clone().addScaledVector(this.camFwd, 9).setY(riderPos.y + 1.1));

    // a sombra acompanha o ciclista
    this.sun.target.position.copy(riderPos);
    this.sun.position.copy(riderPos).add(new THREE.Vector3().setFromSphericalCoords(200, THREE.MathUtils.degToRad(55), THREE.MathUtils.degToRad(140)));

    this.renderer.render(this.scene, this.camera);
  }

  dispose() {
    this.scene.traverse((o) => {
      const m = o as THREE.Mesh;
      m.geometry?.dispose();
      const mats = Array.isArray(m.material) ? m.material : m.material ? [m.material] : [];
      for (const mat of mats) { (mat as THREE.MeshLambertMaterial).map?.dispose(); mat.dispose(); }
    });
    this.renderer.dispose();
  }
}

// ---------------- construção da cena ----------------

function buildTerrain(w: LoadedWorld, which: 'near' | 'far', index: RoadIndex) {
  const g = w.data[which];
  const h = which === 'near' ? w.near : w.far;
  const nearG = w.data.near;
  const drop = which === 'far' ? 3 : 0; // a malha distante fica um pouco abaixo da próxima
  const pos = new Float32Array(g.nx * g.nz * 3);
  for (let j = 0; j < g.nz; j++) for (let i = 0; i < g.nx; i++) {
    const k = j * g.nx + i;
    pos[k * 3] = g.x0 + i * g.spacing;
    pos[k * 3 + 1] = h[k] / 10 - drop;
    pos[k * 3 + 2] = g.z0 + j * g.spacing;
  }
  // na malha distante, pula a área coberta pela próxima (evita o relevo bruto furar a estrada)
  const inside = (x: number, z: number) =>
    which === 'far' &&
    x > nearG.x0 + g.spacing && x < nearG.x0 + (nearG.nx - 1) * nearG.spacing - g.spacing &&
    z > nearG.z0 + g.spacing && z < nearG.z0 + (nearG.nz - 1) * nearG.spacing - g.spacing;
  const idx: number[] = [];
  for (let j = 0; j < g.nz - 1; j++) for (let i = 0; i < g.nx - 1; i++) {
    const a = j * g.nx + i, b = a + 1, c = a + g.nx, d = c + 1;
    if (inside(pos[a * 3], pos[a * 3 + 2]) && inside(pos[d * 3], pos[d * 3 + 2])) continue;
    idx.push(a, c, b, b, c, d);
  }
  const geo = new THREE.BufferGeometry();
  geo.setAttribute('position', new THREE.BufferAttribute(pos, 3));
  geo.setIndex(idx);
  geo.computeVertexNormals();

  // cores por declividade, altitude e proximidade da estrada
  const nrm = geo.getAttribute('normal');
  const col = new Float32Array(pos.length);
  const forest = new THREE.Color(0x2f5527), forest2 = new THREE.Color(0x3d6a2f);
  const campo = new THREE.Color(0x8f9c55), rock = new THREE.Color(0x6f675c), gravel = new THREE.Color(0x857a66);
  const c = new THREE.Color();
  const rand = rng(which === 'near' ? 7 : 8);
  for (let k = 0; k < pos.length / 3; k++) {
    const x = pos[k * 3], y = pos[k * 3 + 1], z = pos[k * 3 + 2];
    const up = nrm.getY(k);
    c.copy(forest).lerp(forest2, rand());
    if (y > 1300) c.lerp(campo, THREE.MathUtils.smoothstep(y, 1300, 1380) * THREE.MathUtils.smoothstep(up, 0.75, 0.95));
    c.lerp(rock, 1 - THREE.MathUtils.smoothstep(up, 0.45, 0.7)); // paredão
    if (which === 'near') c.lerp(gravel, 1 - THREE.MathUtils.smoothstep(index.distance(x, z), 5, 9));
    const shade = 0.92 + rand() * 0.16;
    col[k * 3] = c.r * shade; col[k * 3 + 1] = c.g * shade; col[k * 3 + 2] = c.b * shade;
  }
  geo.setAttribute('color', new THREE.BufferAttribute(col, 3));
  const mesh = new THREE.Mesh(geo, new THREE.MeshLambertMaterial({ vertexColors: true }));
  mesh.receiveShadow = which === 'near';
  return mesh;
}

function roadTexture(renderer: THREE.WebGLRenderer) {
  const cv = document.createElement('canvas');
  cv.width = 256; cv.height = 512;
  const g = cv.getContext('2d')!;
  g.fillStyle = '#45474b';
  g.fillRect(0, 0, 256, 512);
  const r = rng(3);
  for (let i = 0; i < 9000; i++) { // textura granulada do asfalto
    const v = 50 + r() * 40;
    g.fillStyle = `rgb(${v},${v},${v + 3})`;
    g.fillRect(r() * 256, r() * 512, 1.5, 1.5);
  }
  g.fillStyle = '#e8e8e8'; // bordas brancas
  g.fillRect(6, 0, 7, 512); g.fillRect(243, 0, 7, 512);
  g.fillStyle = '#e8b923'; // faixa dupla amarela contínua (proibido ultrapassar na serra)
  g.fillRect(118, 0, 6, 512); g.fillRect(132, 0, 6, 512);
  const t = new THREE.CanvasTexture(cv);
  t.wrapS = THREE.ClampToEdgeWrapping;
  t.wrapT = THREE.RepeatWrapping;
  t.anisotropy = renderer.capabilities.getMaxAnisotropy();
  t.colorSpace = THREE.SRGBColorSpace;
  return t;
}

function buildRoad(road: LoadedWorld['data']['road'], renderer: THREE.WebGLRenderer) {
  const n = road.length;
  const pos = new Float32Array(n * 4 * 3);
  const uv = new Float32Array(n * 4 * 2);
  const idx: number[] = [];
  for (let i = 0; i < n; i++) {
    const a = road[Math.max(0, i - 1)], b = road[Math.min(n - 1, i + 1)];
    let tx = b[0] - a[0], tz = b[1] - a[1];
    const len = Math.hypot(tx, tz) || 1;
    tx /= len; tz /= len;
    const nx = -tz, nz = tx;
    const [x, z, y] = road[i];
    const v = (i * 5) / 10;
    // 0 = borda esq, 1 = borda dir, 2/3 = "saias" que descem e escondem frestas no terreno
    const verts = [
      [x + nx * ROAD_HALF, y + 0.06, z + nz * ROAD_HALF, 0],
      [x - nx * ROAD_HALF, y + 0.06, z - nz * ROAD_HALF, 1],
      [x + nx * (ROAD_HALF + 0.3), y - 3, z + nz * (ROAD_HALF + 0.3), 0],
      [x - nx * (ROAD_HALF + 0.3), y - 3, z - nz * (ROAD_HALF + 0.3), 1],
    ];
    verts.forEach(([px, py, pz, u], k) => {
      pos.set([px, py, pz], (i * 4 + k) * 3);
      uv.set([k < 2 ? u : u === 0 ? 0.01 : 0.99, v], (i * 4 + k) * 2);
    });
    if (i < n - 1) {
      const o = i * 4, p = o + 4;
      idx.push(o, o + 1, p, p, o + 1, p + 1); // pista
      idx.push(o + 2, o, p + 2, p + 2, o, p); // saia esquerda
      idx.push(o + 1, o + 3, p + 1, p + 1, o + 3, p + 3); // saia direita
    }
  }
  const geo = new THREE.BufferGeometry();
  geo.setAttribute('position', new THREE.BufferAttribute(pos, 3));
  geo.setAttribute('uv', new THREE.BufferAttribute(uv, 2));
  geo.setIndex(idx);
  geo.computeVertexNormals();
  const mat = new THREE.MeshLambertMaterial({ map: roadTexture(renderer), side: THREE.DoubleSide, polygonOffset: true, polygonOffsetFactor: -2, polygonOffsetUnits: -4 });
  const mesh = new THREE.Mesh(geo, mat);
  mesh.receiveShadow = true;
  return mesh;
}

/** Defensas metálicas do lado do precipício. */
function buildGuardrails(road: LoadedWorld['data']['road'], terrain: Terrain) {
  const group = new THREE.Group();
  const spots: { x: number; y: number; z: number; ang: number }[] = [];
  for (let i = 1; i < road.length - 1; i++) {
    const a = road[i - 1], b = road[i + 1];
    const ang = Math.atan2(b[0] - a[0], b[1] - a[1]);
    const nx = Math.cos(ang), nz = -Math.sin(ang);
    const [x, z, y] = road[i];
    for (const s of [1, -1]) {
      if (terrain.height(x + nx * s * 10, z + nz * s * 10) < y - 3) {
        spots.push({ x: x + nx * s * (ROAD_HALF + 0.5), y, z: z + nz * s * (ROAD_HALF + 0.5), ang });
      }
    }
  }
  const metal = new THREE.MeshLambertMaterial({ color: 0xb8bcc0 });
  const beams = new THREE.InstancedMesh(new THREE.BoxGeometry(0.06, 0.32, 5.2), metal, spots.length);
  const posts = new THREE.InstancedMesh(new THREE.BoxGeometry(0.12, 0.8, 0.12), new THREE.MeshLambertMaterial({ color: 0x6d6f72 }), spots.length);
  const m = new THREE.Matrix4(), q = new THREE.Quaternion(), e = new THREE.Euler();
  spots.forEach((s, i) => {
    q.setFromEuler(e.set(0, s.ang, 0));
    beams.setMatrixAt(i, m.compose(new THREE.Vector3(s.x, s.y + 0.6, s.z), q, new THREE.Vector3(1, 1, 1)));
    posts.setMatrixAt(i, m.compose(new THREE.Vector3(s.x, s.y + 0.4, s.z), q, new THREE.Vector3(1, 1, 1)));
  });
  beams.castShadow = true;
  group.add(beams, posts);
  return group;
}

/** Mata Atlântica nas encostas, araucárias e campos de altitude no planalto. */
function buildVegetation(w: LoadedWorld, terrain: Terrain, index: RoadIndex, count: number) {
  const g = w.data.near;
  const rand = rng(42);
  const mats: THREE.Matrix4[][] = [[], [], [], []];
  const m = new THREE.Matrix4(), q = new THREE.Quaternion(), e = new THREE.Euler();
  const wX = (g.nx - 1) * g.spacing, wZ = (g.nz - 1) * g.spacing;
  const road = w.data.road;
  let tries = 0;
  while (mats[0].length + mats[2].length < count && tries++ < count * 6) {
    // 85% perto da estrada (o que se vê pedalando), o resto espalhado pela encosta
    let x: number, z: number;
    if (rand() < 0.85) {
      const p = road[Math.floor(rand() * road.length)];
      const r = 6 + Math.pow(rand(), 1.6) * 380, a = rand() * 6.283;
      x = p[0] + Math.cos(a) * r; z = p[1] + Math.sin(a) * r;
    } else {
      x = g.x0 + rand() * wX; z = g.z0 + rand() * wZ;
    }
    const y = terrain.height(x, z);
    const slope = Math.hypot(terrain.height(x + 4, z) - terrain.height(x - 4, z), terrain.height(x, z + 4) - terrain.height(x, z - 4)) / 8;
    if (slope > 1.1) continue; // paredão: só rocha
    const dRoad = index.distance(x, z);
    if (dRoad < ROAD_HALF + 6) continue;
    const s = 0.7 + rand() * 0.6;
    q.setFromEuler(e.set(0, rand() * 6.28, 0));
    if (y > 1250 && rand() < 0.6) {
      if (rand() < 0.65) continue; // campo aberto no planalto
      m.compose(new THREE.Vector3(x, y, z), q, new THREE.Vector3(s, s, s));
      mats[2].push(m.clone()); // araucária: tronco
      mats[3].push(m.clone()); // araucária: copa
    } else {
      m.compose(new THREE.Vector3(x, y, z), q, new THREE.Vector3(s, s * (0.8 + rand() * 0.5), s));
      mats[0].push(m.clone());
      mats[1].push(m.clone());
    }
  }
  const trunkMat = new THREE.MeshLambertMaterial({ color: 0x5b4330 });
  const make = (geo: THREE.BufferGeometry, mat: THREE.Material, list: THREE.Matrix4[], color?: (i: number) => THREE.Color) => {
    const im = new THREE.InstancedMesh(geo, mat, Math.max(1, list.length));
    list.forEach((mm, i) => { im.setMatrixAt(i, mm); if (color) im.setColorAt(i, color(i)); });
    im.count = list.length;
    im.castShadow = true;
    return im;
  };
  const crand = rng(9);
  // mata atlântica: verdes variados, com algumas copas floridas (ipê, quaresmeira)
  const canopyColor = () => {
    const r = crand();
    if (r < 0.025) return new THREE.Color(0xd9a520);
    if (r < 0.05) return new THREE.Color(0x8a4f9e);
    return new THREE.Color().setHSL(0.25 + crand() * 0.08, 0.4 + crand() * 0.25, 0.14 + crand() * 0.12);
  };
  // árvore de mata: copa larga e baixa, que se encosta nas vizinhas
  const canopy = new THREE.IcosahedronGeometry(4.2, 0);
  canopy.scale(1.15, 0.75, 1.15);
  canopy.translate(0, 9, 0);
  const trunk = new THREE.CylinderGeometry(0.25, 0.35, 7, 5);
  trunk.translate(0, 3.5, 0);
  // araucária: tronco reto e alto, copa em "taça" com dois andares
  const aTrunk = new THREE.CylinderGeometry(0.28, 0.45, 17, 6);
  aTrunk.translate(0, 8.5, 0);
  const tier = (rTop: number, rBot: number, h: number, y: number) => {
    const g = new THREE.CylinderGeometry(rTop, rBot, h, 10);
    g.translate(0, y, 0);
    return g;
  };
  const aTop = mergeGeometries([tier(4.8, 2.2, 1.6, 17.2), tier(3.4, 1.4, 1.3, 15.4), tier(1.6, 0.4, 1.2, 18.4)]);
  return [
    make(canopy, new THREE.MeshLambertMaterial({ color: 0xffffff, flatShading: true }), mats[0], canopyColor),
    make(trunk, trunkMat, mats[1]),
    make(aTrunk, trunkMat, mats[2]),
    make(aTop, new THREE.MeshLambertMaterial({ color: 0x3f6b30, flatShading: true }), mats[3]),
  ];
}

/** Placa no topo. */
function buildSummit(road: LoadedWorld['data']['road']) {
  const [x, z, y] = road[road.length - 1];
  const a = road[road.length - 6];
  const ang = Math.atan2(x - a[0], z - a[1]);
  const cv = document.createElement('canvas');
  cv.width = 512; cv.height = 160;
  const g = cv.getContext('2d')!;
  g.fillStyle = '#0a7a3e'; g.fillRect(0, 0, 512, 160);
  g.strokeStyle = '#fff'; g.lineWidth = 6; g.strokeRect(8, 8, 496, 144);
  g.fillStyle = '#fff'; g.textAlign = 'center';
  g.font = 'bold 40px system-ui'; g.fillText('MIRANTE DA SERRA', 256, 68);
  g.font = 'bold 34px system-ui'; g.fillText(`DO RIO DO RASTRO • ${Math.round(y)} m`, 256, 118);
  const tex = new THREE.CanvasTexture(cv);
  tex.colorSpace = THREE.SRGBColorSpace;
  const grp = new THREE.Group();
  const board = new THREE.Mesh(new THREE.PlaneGeometry(4.8, 1.5), new THREE.MeshLambertMaterial({ map: tex, side: THREE.DoubleSide }));
  board.position.y = 3.2;
  const pole = new THREE.Mesh(new THREE.CylinderGeometry(0.08, 0.08, 3.2), new THREE.MeshLambertMaterial({ color: 0x555555 }));
  pole.position.y = 1.6;
  grp.add(board, pole);
  grp.position.set(x + Math.cos(ang) * 6, y, z - Math.sin(ang) * 6);
  grp.rotation.y = ang + Math.PI;
  return grp;
}

/** Ciclista low-poly com camisa verde-amarela; pernas seguem a cadência. */
function buildRider() {
  const group = new THREE.Group();
  const L = (c: number) => new THREE.MeshLambertMaterial({ color: c });
  const black = L(0x151515), green = L(0x009c3b), yellow = L(0xffdf00), blue = L(0x002776), skin = L(0xc98d63), white = L(0xeeeeee);
  const add = (geo: THREE.BufferGeometry, mat: THREE.Material, x: number, y: number, z: number) => {
    const m = new THREE.Mesh(geo, mat);
    m.position.set(x, y, z);
    m.castShadow = true;
    group.add(m);
    return m;
  };
  // bicicleta (+z = frente)
  const wheelGeo = new THREE.TorusGeometry(0.34, 0.025, 8, 28);
  const rear = add(wheelGeo, black, 0, 0.34, -0.5);
  const front = add(wheelGeo, black, 0, 0.34, 0.5);
  rear.rotation.y = front.rotation.y = Math.PI / 2;
  const tube = (a: THREE.Vector3, b: THREE.Vector3, r: number, mat: THREE.Material) => {
    const m = add(new THREE.CylinderGeometry(r, r, 1, 6), mat, 0, 0, 0);
    setBetween(m, a, b);
    return m;
  };
  const V = (x: number, y: number, z: number) => new THREE.Vector3(x, y, z);
  tube(V(0, 0.34, -0.5), V(0, 0.32, 0.05), 0.02, white);
  tube(V(0, 0.32, 0.05), V(0, 0.82, -0.12), 0.025, white);
  tube(V(0, 0.82, -0.12), V(0, 0.8, 0.42), 0.025, white);
  tube(V(0, 0.32, 0.05), V(0, 0.8, 0.42), 0.028, white);
  tube(V(0, 0.8, 0.42), V(0, 0.34, 0.5), 0.02, white);
  tube(V(-0.2, 0.9, 0.5), V(0.2, 0.9, 0.5), 0.015, black); // guidão
  add(new THREE.BoxGeometry(0.1, 0.04, 0.26), black, 0, 0.9, -0.14); // selim
  // ciclista
  const torso = add(new THREE.BoxGeometry(0.36, 0.62, 0.2), green, 0, 1.13, 0.05);
  torso.rotation.x = 1.0;
  const band = add(new THREE.BoxGeometry(0.37, 0.1, 0.21), yellow, 0, 1.1, 0.03);
  band.rotation.x = 1.0;
  add(new THREE.SphereGeometry(0.1, 12, 10), skin, 0, 1.36, 0.36);
  const helmet = add(new THREE.SphereGeometry(0.13, 12, 8, 0, Math.PI * 2, 0, Math.PI / 2), blue, 0, 1.39, 0.34);
  helmet.rotation.x = 0.3;
  for (const s of [-1, 1]) {
    tube(V(s * 0.17, 1.27, 0.26), V(s * 0.2, 0.92, 0.48), 0.04, green);
  }
  // pernas (coxa e canela), reposicionadas a cada quadro
  const legs = [-1, 1].map((s) => ({
    s,
    thigh: tube(V(0, 1, 0), V(0, 0, 0), 0.065, black),
    shin: tube(V(0, 1, 0), V(0, 0, 0), 0.05, skin),
    shoe: add(new THREE.BoxGeometry(0.08, 0.06, 0.2), yellow, 0, 0, 0),
  }));
  const hipY = 0.92, hipZ = -0.1, crankC = new THREE.Vector3(0, 0.32, 0.05);
  const Lt = 0.47, Ls = 0.47;
  let wheelAngle = 0;
  function pedal(crank: number, speed: number) {
    wheelAngle += speed * 0.016 / 0.34;
    rear.rotation.x = front.rotation.x = 0;
    rear.rotation.z = front.rotation.z = -wheelAngle;
    for (const leg of legs) {
      const a = crank + (leg.s < 0 ? 0 : Math.PI);
      const foot = V(leg.s * 0.11, crankC.y + Math.sin(a) * 0.17, crankC.z + Math.cos(a) * 0.17);
      const hip = V(leg.s * 0.11, hipY, hipZ);
      // IK de dois segmentos no plano do pedal: joelho para a frente
      const d = Math.min(hip.distanceTo(foot), Lt + Ls - 0.001);
      const along = (d * d + Lt * Lt - Ls * Ls) / (2 * d);
      const hgt = Math.sqrt(Math.max(0, Lt * Lt - along * along));
      const dir = foot.clone().sub(hip).normalize();
      const perp = V(0, -dir.z, dir.y); // perpendicular em YZ apontando para a frente
      if (perp.z < 0) perp.negate();
      const knee = hip.clone().addScaledVector(dir, along).addScaledVector(perp, hgt);
      setBetween(leg.thigh, hip, knee);
      setBetween(leg.shin, knee, foot);
      leg.shoe.position.copy(foot);
    }
  }
  pedal(0, 0);
  return { group, pedal };
}

const UP = new THREE.Vector3(0, 1, 0);
function setBetween(m: THREE.Mesh, a: THREE.Vector3, b: THREE.Vector3) {
  const d = new THREE.Vector3().subVectors(b, a);
  m.position.copy(a).addScaledVector(d, 0.5);
  m.scale.set(1, d.length(), 1);
  m.quaternion.setFromUnitVectors(UP, d.normalize());
}
