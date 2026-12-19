// Renderização 3D (Three.js) de um mundo com relevo e estrada reais.
import * as THREE from 'three';
import { Sky } from 'three/examples/jsm/objects/Sky.js';
import { mergeGeometries } from 'three/examples/jsm/utils/BufferGeometryUtils.js';
import { LoadedWorld, NO_DATA, Scenery, WorldData } from './data';

type Road = WorldData['road'];
const isMobile = () => matchMedia('(pointer: coarse)').matches;
const SUN_POLAR = THREE.MathUtils.degToRad(55);
const SUN_AZIMUTH = THREE.MathUtils.degToRad(140);

function rng(seed: number) {
  let s = seed >>> 0;
  return () => {
    s = (s + 0x6d2b79f5) >>> 0;
    let t = Math.imul(s ^ (s >>> 15), s | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

/** Ruído suave de baixa frequência (manchas de vegetação, bairros etc.). */
function noise2(x: number, z: number, scale: number) {
  const u = x / scale, v = z / scale;
  return 0.5 + 0.25 * Math.sin(u * 1.7 + Math.sin(v * 1.3)) + 0.25 * Math.sin(v * 2.1 + Math.cos(u * 0.9) * 1.7);
}

/** Consulta de altura do terreno (malha próxima, com a distante como reserva). */
class Terrain {
  constructor(private w: LoadedWorld) {}
  private sample(g: WorldData['near'], h: Int16Array, x: number, z: number) {
    const fx = (x - g.x0) / g.spacing;
    const fz = (z - g.z0) / g.spacing;
    if (fx < 0 || fz < 0 || fx >= g.nx - 1 || fz >= g.nz - 1) return null;
    const i = Math.floor(fx), j = Math.floor(fz);
    const a = h[j * g.nx + i], b = h[j * g.nx + i + 1], c = h[(j + 1) * g.nx + i], d = h[(j + 1) * g.nx + i + 1];
    if (a === NO_DATA || b === NO_DATA || c === NO_DATA || d === NO_DATA) return null;
    const tx = fx - i, tz = fz - j;
    return ((a * (1 - tx) + b * tx) * (1 - tz) + (c * (1 - tx) + d * tx) * tz) / 10;
  }
  near(x: number, z: number) {
    return this.sample(this.w.data.near, this.w.near, x, z);
  }
  height(x: number, z: number) {
    return this.near(x, z) ?? this.sample(this.w.data.far, this.w.far, x, z) ?? 0;
  }
  slope(x: number, z: number) {
    return Math.hypot(this.height(x + 4, z) - this.height(x - 4, z), this.height(x, z + 4) - this.height(x, z - 4)) / 8;
  }
}

/** Índice espacial da estrada: ponto mais próximo e distância. */
class RoadIndex {
  private cells = new Map<string, number[]>();
  constructor(private road: Road, private cell = 25) {
    road.forEach((p, i) => {
      const k = `${Math.floor(p[0] / cell)},${Math.floor(p[1] / cell)}`;
      (this.cells.get(k) ?? this.cells.set(k, []).get(k)!).push(i);
    });
  }
  /** Ponto da estrada mais próximo, procurando até `reach` células; além disso a distância é Infinity. */
  nearest(x: number, z: number, reach = 1) {
    const cx = Math.floor(x / this.cell), cz = Math.floor(z / this.cell);
    let best = Infinity, bi = -1;
    for (let a = -reach; a <= reach; a++) for (let b = -reach; b <= reach; b++) {
      for (const i of this.cells.get(`${cx + a},${cz + b}`) ?? []) {
        const d = Math.hypot(this.road[i][0] - x, this.road[i][1] - z);
        if (d < best) { best = d; bi = i; }
      }
    }
    return { d: best, i: bi };
  }
  distance(x: number, z: number) {
    return this.nearest(x, z).d;
  }
}

export class World3D {
  private renderer: THREE.WebGLRenderer;
  private scene = new THREE.Scene();
  private camera = new THREE.PerspectiveCamera(62, 1, 0.3, 25000);
  private sun = new THREE.DirectionalLight(0xfff4e0, 2.6);
  private sunOffset = new THREE.Vector3().setFromSphericalCoords(200, SUN_POLAR, SUN_AZIMUTH);
  private rider: ReturnType<typeof buildRider>;
  private camPos = new THREE.Vector3();
  private camFwd = new THREE.Vector3();
  private terrain: Terrain;
  private firstFrame = true;
  private lastDist = 0;
  /** Ida e volta: comprimento da ida em metros (0 = desligado). */
  outBack = 0;
  private lastFwd = new THREE.Vector3(0, 0, 1);
  private lookY = 0;
  private firstLook = true;
  private lastT = performance.now();
  private road: Road;
  private step: number;
  private loop: boolean;
  private riderOffset: number;

  constructor(private canvas: HTMLCanvasElement, world: LoadedWorld) {
    const mobile = isMobile();
    const d = world.data;
    const sc = d.scenery;
    this.road = d.road;
    this.step = d.roadStep;
    this.loop = d.loop;
    this.riderOffset = d.oneWay ? d.roadHalf - 1.8 : 1.5;
    this.renderer = new THREE.WebGLRenderer({ canvas, antialias: !mobile, powerPreference: 'high-performance' });
    this.renderer.setPixelRatio(Math.min(devicePixelRatio, mobile ? 1.5 : 2));
    this.renderer.toneMapping = THREE.ACESFilmicToneMapping;
    this.renderer.toneMappingExposure = 0.9;
    this.renderer.shadowMap.enabled = !mobile;
    this.renderer.shadowMap.type = THREE.PCFSoftShadowMap;

    const terrain = (this.terrain = new Terrain(world));
    const index = new RoadIndex(this.road);

    // céu e névoa (perspectiva atmosférica)
    const sky = new Sky();
    sky.scale.setScalar(20000);
    const sunDir = new THREE.Vector3().setFromSphericalCoords(1, SUN_POLAR, SUN_AZIMUTH);
    const u = sky.material.uniforms;
    u.turbidity.value = sc.ground === 'cerrado' ? 8 : 5;
    u.rayleigh.value = 1.4;
    u.mieCoefficient.value = 0.004;
    u.mieDirectionalG.value = 0.8;
    u.sunPosition.value.copy(sunDir);
    this.scene.add(sky);
    this.scene.fog = new THREE.Fog(sc.ground === 'cerrado' ? 0xd6d0bd : 0xbcd3e6, 500, 11000);

    this.scene.add(new THREE.HemisphereLight(0xd6e8ff, 0x46553a, 1.1));
    this.sun.castShadow = true;
    this.sun.shadow.mapSize.set(2048, 2048);
    const cam = this.sun.shadow.camera;
    cam.left = cam.bottom = -45;
    cam.right = cam.top = 45;
    cam.near = 1;
    cam.far = 500;
    this.sun.shadow.bias = -0.0005;
    this.scene.add(this.sun, this.sun.target);

    if (d.water) this.scene.add(buildWater(d));
    this.scene.add(buildTerrain(world, 'near', terrain, index));
    this.scene.add(buildTerrain(world, 'far', terrain, index));
    this.scene.add(buildRoad(d, this.renderer));
    this.scene.add(buildGuardrails(d, terrain));
    const budget = mobile ? 0.3 : 1;
    this.scene.add(...buildVegetation(world, terrain, index, budget));
    if (sc.buildings) this.scene.add(...buildBuildings(world, terrain, index, budget));
    if (sc.ground !== 'mata') this.scene.add(buildLamps(d));
    if (!d.loop) this.scene.add(buildFinish(d));

    this.rider = buildRider();
    this.scene.add(this.rider.group);
    this.resize();
  }

  private get length() {
    return (this.road.length - (this.loop ? 0 : 1)) * this.step;
  }

  /** Posição na estrada a `d` metros do início. */
  private roadAt(d: number, out = new THREE.Vector3()) {
    const n = this.road.length;
    let f = d / this.step;
    if (this.loop) f = ((f % n) + n) % n;
    else f = Math.min(Math.max(f, 0), n - 1.001);
    const i = Math.floor(f), t = f - i;
    const a = this.road[i], b = this.road[(i + 1) % n];
    return out.set(a[0] + (b[0] - a[0]) * t, a[2] + (b[2] - a[2]) * t + 0.05, a[1] + (b[1] - a[1]) * t);
  }

  /** Na ida e volta, converte a distância pedalada em posição na estrada (volta pelo mesmo caminho). */
  private along(d: number) {
    const L = this.outBack;
    if (!L) return d;
    const p = ((d % (2 * L)) + 2 * L) % (2 * L);
    return p <= L ? p : 2 * L - p;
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
    if (!this.loop && !this.outBack) distance = Math.min(distance, this.length);
    if (Math.abs(distance - this.lastDist) > 40) this.firstFrame = this.firstLook = true; // salto: reposiciona a câmera
    this.lastDist = distance;

    const pos = this.roadAt(this.along(distance));
    const ahead = this.roadAt(this.along(distance + 2.5));
    const fwd = new THREE.Vector3().subVectors(ahead, pos).setY(0);
    if (fwd.lengthSq() < 1e-4) fwd.copy(this.lastFwd); // bem no ponto de retorno
    fwd.normalize();
    this.lastFwd.copy(fwd);
    const right = new THREE.Vector3(-fwd.z, 0, fwd.x);
    const riderPos = pos.clone().addScaledVector(right, this.riderOffset);
    this.rider.group.position.copy(riderPos);
    // a bike inclina junto com a rampa
    const slope = new THREE.Vector3().subVectors(ahead, pos);
    if (slope.lengthSq() < 1e-4) slope.copy(fwd);
    slope.normalize();
    this.rider.group.lookAt(riderPos.clone().add(slope));
    this.rider.pedal(crank, speedMs, dt);

    // câmera de perseguição: segue a direção do ciclista suavizada (abre nos cotovelos)
    // e nunca fica abaixo do terreno
    const turn = this.firstFrame ? 1 : 1 - Math.exp(-dt * 2.5);
    // no retorno a direção inverte: gira a câmera por um lado em vez de passar por cima do ciclista
    if (this.camFwd.dot(fwd) < -0.8) this.camFwd.addScaledVector(right, 0.4);
    this.camFwd.lerp(fwd, turn).setY(0).normalize();
    const want = riderPos.clone().addScaledVector(this.camFwd, -6.5);
    // altura medida na própria estrada atrás do ciclista: na subida a câmera fica "na rampa" e a vê de baixo
    want.y = Math.max(this.roadAt(this.along(distance - 6.5)).y + 2.3, this.terrain.height(want.x, want.z) + 1.5);
    this.camPos.lerp(want, this.firstFrame ? 1 : 1 - Math.exp(-dt * 6));
    this.firstFrame = false;
    this.camera.position.copy(this.camPos);
    // olha para o ponto da estrada 12 m à frente: a câmera levanta nas subidas e baixa nas descidas
    const lookY = this.roadAt(this.along(distance + 12)).y + 1.1;
    this.lookY = this.firstLook ? lookY : this.lookY + (lookY - this.lookY) * (1 - Math.exp(-dt * 4));
    this.firstLook = false;
    this.camera.lookAt(riderPos.clone().addScaledVector(this.camFwd, 12).setY(this.lookY));

    // a sombra acompanha o ciclista
    this.sun.target.position.copy(riderPos);
    this.sun.position.copy(riderPos).add(this.sunOffset);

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

// ---------------- terreno e água ----------------

const C = (hex: number) => new THREE.Color(hex);
const sstep = THREE.MathUtils.smoothstep;

/** Cor do chão conforme a região, altitude, declividade e distância da via. */
function groundColor(sc: Scenery, half: number, x: number, y: number, z: number, up: number, dRoad: number, r: number, out: THREE.Color) {
  switch (sc.ground) {
    case 'mata':
      out.copy(C(0x2f5527)).lerp(C(0x3d6a2f), r);
      if (sc.campoAbove !== undefined && y > sc.campoAbove) out.lerp(C(0x8f9c55), sstep(y, sc.campoAbove, sc.campoAbove + 80) * sstep(up, 0.75, 0.95));
      if (sc.araucariaAbove === 0) out.lerp(C(0x5e8a3e), 0.5 * noise2(x, z, 180)); // pastos da serra gaúcha
      break;
    case 'litoral': {
      out.copy(C(0x2f5a2a)).lerp(C(0x3e6d31), r); // morros com mata
      const flat = sstep(up, 0.9, 0.98) * (1 - sstep(y, 20, 45));
      out.lerp(C(0x6f9e48).lerp(C(0x7fae55), r), flat); // gramados do aterro
      out.lerp(C(0xa39d92), flat * sstep(dRoad, 80, 160) * 0.8); // cidade
      out.lerp(C(0xdccca2), 1 - sstep(y, 1.2, 2.8)); // areia
      break;
    }
    case 'urbano':
      out.copy(C(0x557f3e)).lerp(C(0x6a9248), r);
      out.lerp(C(0x9a988f), sstep(noise2(x, z, 260), 0.55, 0.75) * sstep(dRoad, 25, 60));
      break;
    case 'cerrado':
      out.copy(C(0xa89c5c)).lerp(C(0xbbad69), r);
      out.lerp(C(0x9c6b47), 0.6 * sstep(noise2(x, z, 140), 0.62, 0.8)); // terra vermelha
      out.lerp(C(0x8a9a4e), 0.5 * (1 - sstep(dRoad, 40, 140))); // gramados do Eixo
      break;
  }
  out.lerp(C(0x6f675c), 1 - sstep(up, 0.45, 0.7)); // paredão de rocha
  out.lerp(C(0x857a66), 1 - sstep(dRoad, half + 0.8, half + 3.5)); // acostamento
  return out;
}

function buildTerrain(w: LoadedWorld, which: 'near' | 'far', terrain: Terrain, index: RoadIndex) {
  const g = w.data[which];
  const h = which === 'near' ? w.near : w.far;
  const drop = which === 'far' ? 3 : 0; // a malha distante fica um pouco abaixo da próxima
  const pos = new Float32Array(g.nx * g.nz * 3);
  for (let j = 0; j < g.nz; j++) for (let i = 0; i < g.nx; i++) {
    const k = j * g.nx + i;
    pos[k * 3] = g.x0 + i * g.spacing;
    pos[k * 3 + 1] = h[k] === NO_DATA ? 0 : h[k] / 10 - drop;
    pos[k * 3 + 2] = g.z0 + j * g.spacing;
  }
  const valid = (k: number) => h[k] !== NO_DATA;
  // na malha distante, pula onde a próxima já cobre
  const covered = (k: number) => terrain.near(pos[k * 3], pos[k * 3 + 2]) !== null;
  const idx: number[] = [];
  for (let j = 0; j < g.nz - 1; j++) for (let i = 0; i < g.nx - 1; i++) {
    const a = j * g.nx + i, b = a + 1, c = a + g.nx, d = c + 1;
    if (which === 'near' && !(valid(a) && valid(b) && valid(c) && valid(d))) continue;
    if (which === 'far' && covered(a) && covered(b) && covered(c) && covered(d)) continue;
    idx.push(a, c, b, b, c, d);
  }
  const geo = new THREE.BufferGeometry();
  geo.setAttribute('position', new THREE.BufferAttribute(pos, 3));
  geo.setIndex(idx);
  geo.computeVertexNormals();

  const nrm = geo.getAttribute('normal');
  const col = new Float32Array(pos.length);
  const c = new THREE.Color();
  const rand = rng(which === 'near' ? 7 : 8);
  const sc = w.data.scenery;
  for (let k = 0; k < pos.length / 3; k++) {
    if (which === 'near' && !valid(k)) continue;
    const x = pos[k * 3], y = pos[k * 3 + 1], z = pos[k * 3 + 2];
    const dRoad = which === 'near' ? index.nearest(x, z, 7).d : Infinity;
    groundColor(sc, w.data.roadHalf, x, y, z, nrm.getY(k), dRoad, rand(), c);
    const shade = 0.92 + rand() * 0.16;
    col[k * 3] = c.r * shade; col[k * 3 + 1] = c.g * shade; col[k * 3 + 2] = c.b * shade;
  }
  geo.setAttribute('color', new THREE.BufferAttribute(col, 3));
  const mesh = new THREE.Mesh(geo, new THREE.MeshLambertMaterial({ vertexColors: true }));
  mesh.receiveShadow = which === 'near';
  return mesh;
}

function buildWater(d: WorldData) {
  const f = d.far;
  const geo = new THREE.PlaneGeometry((f.nx - 1) * f.spacing * 1.6, (f.nz - 1) * f.spacing * 1.6);
  geo.rotateX(-Math.PI / 2);
  const mesh = new THREE.Mesh(geo, new THREE.MeshPhongMaterial({ color: 0x1f5f86, specular: 0x9fc8e8, shininess: 60 }));
  mesh.position.set(f.x0 + ((f.nx - 1) * f.spacing) / 2, 0.15, f.z0 + ((f.nz - 1) * f.spacing) / 2);
  mesh.receiveShadow = true;
  return mesh;
}

// ---------------- estrada ----------------

function roadTexture(sc: Scenery, roadHalf: number, oneWay: boolean, renderer: THREE.WebGLRenderer) {
  const cv = document.createElement('canvas');
  cv.width = 256; cv.height = 512; // 512 px = 10 m de pista
  const g = cv.getContext('2d')!;
  const r = rng(3);
  if (sc.surface === 'paralelepipedo') {
    g.fillStyle = '#5d5850';
    g.fillRect(0, 0, 256, 512);
    const bw = 256 / ((roadHalf * 2) / 0.18), bh = 512 / (10 / 0.22);
    for (let y = 0; y < 512; y += bh) {
      const off = (Math.floor(y / bh) % 2) * bw * 0.5;
      for (let x = -bw; x < 256; x += bw) {
        const v = 95 + r() * 45;
        g.fillStyle = `rgb(${v + 8},${v + 2},${v - 8})`;
        g.fillRect(x + off + 0.8, y + 0.8, bw - 1.6, bh - 1.6);
      }
    }
  } else {
    g.fillStyle = '#45474b';
    g.fillRect(0, 0, 256, 512);
    for (let i = 0; i < 9000; i++) { // textura granulada do asfalto
      const v = 50 + r() * 40;
      g.fillStyle = `rgb(${v},${v},${v + 3})`;
      g.fillRect(r() * 256, r() * 512, 1.5, 1.5);
    }
    const px = 256 / (roadHalf * 2); // px por metro na largura
    g.fillStyle = '#e8e8e8'; // bordas brancas
    g.fillRect(0.3 * px, 0, 0.15 * px, 512);
    g.fillRect(256 - 0.45 * px, 0, 0.15 * px, 512);
    if (sc.marking === 'faixas-brancas' || oneWay) {
      const lanes = Math.max(2, Math.round((roadHalf * 2) / 3.5));
      for (let k = 1; k < lanes; k++) g.fillRect((256 * k) / lanes - 0.07 * px, 0, 0.14 * px, 512 * 0.4); // tracejada
    } else {
      g.fillStyle = '#e8b923'; // faixa dupla amarela contínua (proibido ultrapassar)
      g.fillRect(128 - 0.27 * px, 0, 0.12 * px, 512);
      g.fillRect(128 + 0.15 * px, 0, 0.12 * px, 512);
    }
  }
  const t = new THREE.CanvasTexture(cv);
  t.wrapS = THREE.ClampToEdgeWrapping;
  t.wrapT = THREE.RepeatWrapping;
  t.anisotropy = renderer.capabilities.getMaxAnisotropy();
  t.colorSpace = THREE.SRGBColorSpace;
  return t;
}

function tangentAt(road: Road, i: number, loop: boolean) {
  const n = road.length;
  const a = road[loop ? (i - 1 + n) % n : Math.max(0, i - 1)];
  const b = road[loop ? (i + 1) % n : Math.min(n - 1, i + 1)];
  const tx = b[0] - a[0], tz = b[1] - a[1];
  const len = Math.hypot(tx, tz) || 1;
  return [tx / len, tz / len];
}

function buildRoad(d: WorldData, renderer: THREE.WebGLRenderer) {
  const road = d.road;
  const half = d.roadHalf;
  const n = road.length;
  const segs = d.loop ? n + 1 : n;
  const pos = new Float32Array(segs * 4 * 3);
  const uv = new Float32Array(segs * 4 * 2);
  const idx: number[] = [];
  for (let s = 0; s < segs; s++) {
    const i = s % n;
    const [tx, tz] = tangentAt(road, i, d.loop);
    const nx = -tz, nz = tx;
    const [x, z, y] = road[i];
    const v = (s * d.roadStep) / 10;
    // 0 = borda esq, 1 = borda dir, 2/3 = "saias" que descem e escondem frestas no terreno
    const verts = [
      [x + nx * half, y + 0.06, z + nz * half, 0],
      [x - nx * half, y + 0.06, z - nz * half, 1],
      [x + nx * (half + 0.3), y - 3, z + nz * (half + 0.3), 0.01],
      [x - nx * (half + 0.3), y - 3, z - nz * (half + 0.3), 0.99],
    ];
    verts.forEach(([px, py, pz, uu], k) => {
      pos.set([px, py, pz], (s * 4 + k) * 3);
      uv.set([uu, v], (s * 4 + k) * 2);
    });
    if (s < segs - 1) {
      const o = s * 4, p = o + 4;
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
  const mat = new THREE.MeshLambertMaterial({ map: roadTexture(d.scenery, half, d.oneWay, renderer), side: THREE.DoubleSide, polygonOffset: true, polygonOffsetFactor: -2, polygonOffsetUnits: -4 });
  const mesh = new THREE.Mesh(geo, mat);
  mesh.receiveShadow = true;
  return mesh;
}

/** Defensas metálicas do lado do precipício. */
function buildGuardrails(d: WorldData, terrain: Terrain) {
  const road = d.road;
  const spots: { x: number; y: number; z: number; ang: number }[] = [];
  for (let i = 1; i < road.length - 1; i++) {
    const [tx, tz] = tangentAt(road, i, d.loop);
    const ang = Math.atan2(tx, tz);
    const nx = tz, nz = -tx;
    const [x, z, y] = road[i];
    for (const s of [1, -1]) {
      const ground = terrain.height(x + nx * s * (d.roadHalf + 6), z + nz * s * (d.roadHalf + 6));
      if (ground < y - 3 && ground > 0.5) spots.push({ x: x + nx * s * (d.roadHalf + 0.5), y, z: z + nz * s * (d.roadHalf + 0.5), ang });
    }
  }
  const beams = new THREE.InstancedMesh(new THREE.BoxGeometry(0.06, 0.32, 5.2), new THREE.MeshLambertMaterial({ color: 0xb8bcc0 }), Math.max(1, spots.length));
  const posts = new THREE.InstancedMesh(new THREE.BoxGeometry(0.12, 0.8, 0.12), new THREE.MeshLambertMaterial({ color: 0x6d6f72 }), Math.max(1, spots.length));
  const m = new THREE.Matrix4(), q = new THREE.Quaternion(), e = new THREE.Euler(), one = new THREE.Vector3(1, 1, 1);
  spots.forEach((s, i) => {
    q.setFromEuler(e.set(0, s.ang, 0));
    beams.setMatrixAt(i, m.compose(new THREE.Vector3(s.x, s.y + 0.6, s.z), q, one));
    posts.setMatrixAt(i, m.compose(new THREE.Vector3(s.x, s.y + 0.4, s.z), q, one));
  });
  beams.count = posts.count = spots.length;
  beams.castShadow = true;
  const group = new THREE.Group();
  group.add(beams, posts);
  return group;
}

/** Postes de iluminação nas avenidas. */
function buildLamps(d: WorldData) {
  const road = d.road;
  const every = Math.round(35 / d.roadStep);
  const list: THREE.Matrix4[] = [];
  const m = new THREE.Matrix4(), q = new THREE.Quaternion(), e = new THREE.Euler(), one = new THREE.Vector3(1, 1, 1);
  for (let i = 0; i < road.length; i += every) {
    const [tx, tz] = tangentAt(road, i, d.loop);
    const nx = tz, nz = -tx;
    const [x, z, y] = road[i];
    for (const s of d.oneWay ? [1] : [1, -1]) {
      // braço do poste apontando para a pista
      q.setFromEuler(e.set(0, Math.atan2(-nx * s, -nz * s), 0));
      list.push(m.compose(new THREE.Vector3(x + nx * s * (d.roadHalf + 1.2), y, z + nz * s * (d.roadHalf + 1.2)), q, one).clone());
    }
  }
  const pole = new THREE.CylinderGeometry(0.08, 0.12, 9, 6);
  pole.translate(0, 4.5, 0);
  const arm = new THREE.BoxGeometry(0.1, 0.1, 2.2);
  arm.translate(0, 8.9, 1.1);
  const lamp = new THREE.BoxGeometry(0.35, 0.15, 0.6);
  lamp.translate(0, 8.8, 2.1);
  const im = new THREE.InstancedMesh(mergeGeometries([pole, arm, lamp]), new THREE.MeshLambertMaterial({ color: 0x8b8f94 }), Math.max(1, list.length));
  list.forEach((mm, i) => im.setMatrixAt(i, mm));
  im.count = list.length;
  im.castShadow = true;
  return im;
}

// ---------------- vegetação ----------------

function instanced(geo: THREE.BufferGeometry, mat: THREE.Material, list: THREE.Matrix4[], colors?: THREE.Color[]) {
  const im = new THREE.InstancedMesh(geo, mat, Math.max(1, list.length));
  list.forEach((mm, i) => { im.setMatrixAt(i, mm); if (colors) im.setColorAt(i, colors[i]); });
  im.count = list.length;
  im.castShadow = true;
  return im;
}

/** Sorteia pontos perto da estrada (o que se vê pedalando) e alguns espalhados pela faixa de terreno. */
function* scatter(w: LoadedWorld, rand: () => number, maxR: number, minR: number) {
  const road = w.data.road;
  const g = w.data.near;
  for (;;) {
    if (rand() < 0.88) {
      const p = road[Math.floor(rand() * road.length)];
      const r = minR + Math.pow(rand(), 1.6) * (maxR - minR), a = rand() * 6.283;
      yield [p[0] + Math.cos(a) * r, p[1] + Math.sin(a) * r];
    } else {
      yield [g.x0 + rand() * (g.nx - 1) * g.spacing, g.z0 + rand() * (g.nz - 1) * g.spacing];
    }
  }
}

function buildVegetation(w: LoadedWorld, terrain: Terrain, index: RoadIndex, budget: number) {
  const sc = w.data.scenery;
  const half = w.data.roadHalf;
  const kmRoad = (w.data.road.length * w.data.roadStep) / 1000;
  const rand = rng(42), crand = rng(9);
  const m = new THREE.Matrix4(), q = new THREE.Quaternion(), e = new THREE.Euler();
  const place = (x: number, y: number, z: number, s: number, sy = s) => {
    q.setFromEuler(e.set(0, rand() * 6.28, 0));
    return m.compose(new THREE.Vector3(x, y, z), q, new THREE.Vector3(s, sy, s)).clone();
  };
  const trunkMat = new THREE.MeshLambertMaterial({ color: 0x5b4330 });
  const out: THREE.Object3D[] = [];

  // --- mata atlântica e araucárias ---
  const forest: THREE.Matrix4[] = [], forestC: THREE.Color[] = [], arauc: THREE.Matrix4[] = [];
  const nForest = Math.min(60000, Math.round(5000 * kmRoad * (sc.forest ?? 0) * budget));
  const gen = scatter(w, rand, 380, 6);
  for (let tries = 0; forest.length + arauc.length < nForest && tries < nForest * 6; tries++) {
    const [x, z] = gen.next().value as number[];
    const y = terrain.height(x, z);
    if (y < 1 || terrain.slope(x, z) > 1.1) continue; // mar ou paredão
    const dRoad = index.nearest(x, z, 4).d;
    if (dRoad < half + 6) continue;
    if (sc.ground === 'litoral' && y < 25 && dRoad > 60) continue; // cidade
    const s = 0.7 + rand() * 0.6;
    if (sc.araucariaAbove !== undefined && y > sc.araucariaAbove && rand() < 0.55) {
      if (sc.campoAbove !== undefined && y > sc.campoAbove && rand() < 0.65) continue; // campo aberto
      arauc.push(place(x, y, z, s));
    } else {
      forest.push(place(x, y, z, s, s * (0.8 + rand() * 0.5)));
      // verdes variados, com algumas copas floridas (ipê, quaresmeira)
      const r = crand();
      forestC.push(r < 0.025 ? C(0xd9a520) : r < 0.05 ? C(0x8a4f9e) : new THREE.Color().setHSL(0.25 + crand() * 0.08, 0.4 + crand() * 0.25, 0.14 + crand() * 0.12));
    }
  }
  if (forest.length) {
    const canopy = new THREE.IcosahedronGeometry(4.2, 0);
    canopy.scale(1.15, 0.75, 1.15);
    canopy.translate(0, 9, 0);
    const trunk = new THREE.CylinderGeometry(0.25, 0.35, 7, 5);
    trunk.translate(0, 3.5, 0);
    out.push(instanced(canopy, new THREE.MeshLambertMaterial({ color: 0xffffff, flatShading: true }), forest, forestC), instanced(trunk, trunkMat, forest));
  }
  if (arauc.length) {
    // araucária: tronco reto e alto, copa em "taça" com andares
    const aTrunk = new THREE.CylinderGeometry(0.28, 0.45, 17, 6);
    aTrunk.translate(0, 8.5, 0);
    const tier = (rTop: number, rBot: number, h: number, y: number) => {
      const g = new THREE.CylinderGeometry(rTop, rBot, h, 10);
      g.translate(0, y, 0);
      return g;
    };
    const aTop = mergeGeometries([tier(4.8, 2.2, 1.6, 17.2), tier(3.4, 1.4, 1.3, 15.4), tier(1.6, 0.4, 1.2, 18.4)]);
    out.push(instanced(aTrunk, trunkMat, arauc), instanced(aTop, new THREE.MeshLambertMaterial({ color: 0x3f6b30, flatShading: true }), arauc));
  }

  // --- palmeiras (orla) ---
  if (sc.palms) {
    const palms: THREE.Matrix4[] = [];
    const n = Math.round(900 * kmRoad * sc.palms * budget);
    const pg = scatter(w, rand, 140, half + 4);
    for (let tries = 0; palms.length < n && tries < n * 6; tries++) {
      const [x, z] = pg.next().value as number[];
      const y = terrain.height(x, z);
      if (y < 0.8 || y > 30 || index.nearest(x, z, 2).d < half + 3) continue;
      palms.push(place(x, y, z, 0.8 + rand() * 0.4));
    }
    const trunk = new THREE.CylinderGeometry(0.16, 0.26, 11, 6);
    trunk.translate(0, 5.5, 0);
    const leaves: THREE.BufferGeometry[] = [];
    for (let k = 0; k < 8; k++) {
      const leaf = new THREE.BoxGeometry(0.7, 0.05, 4.2);
      leaf.translate(0, 0, 2.1);
      leaf.rotateX(0.45);
      leaf.rotateY((k / 8) * Math.PI * 2);
      leaf.translate(0, 11, 0);
      leaves.push(leaf);
    }
    out.push(instanced(trunk, new THREE.MeshLambertMaterial({ color: 0x8a7a63 }), palms), instanced(mergeGeometries(leaves), new THREE.MeshLambertMaterial({ color: 0x3f7f35 }), palms));
  }

  // --- árvores do cerrado: baixas, tortas, algumas floridas (ipês) ---
  if (sc.cerrado) {
    const list: THREE.Matrix4[] = [], cols: THREE.Color[] = [];
    const n = Math.round(1400 * kmRoad * sc.cerrado * budget);
    const cg = scatter(w, rand, 500, half + 6);
    for (let tries = 0; list.length < n && tries < n * 6; tries++) {
      const [x, z] = cg.next().value as number[];
      const dr = index.nearest(x, z, 4).d;
      if (dr < half + 8 || (dr < 80 && rand() < 0.8)) continue; // gramado aberto junto ao Eixo
      list.push(place(x, terrain.height(x, z), z, 0.7 + rand() * 0.7));
      const r = crand();
      cols.push(r < 0.06 ? C(0xf2c318) : r < 0.09 ? C(0xd8679f) : new THREE.Color().setHSL(0.2 + crand() * 0.06, 0.35, 0.25 + crand() * 0.08));
    }
    const canopy = new THREE.IcosahedronGeometry(2.6, 0);
    canopy.scale(1.2, 0.55, 1.2);
    canopy.translate(0.4, 3.6, 0);
    const trunk = new THREE.CylinderGeometry(0.15, 0.25, 3.4, 5);
    trunk.rotateZ(0.15);
    trunk.translate(0.2, 1.7, 0);
    out.push(instanced(canopy, new THREE.MeshLambertMaterial({ color: 0xffffff, flatShading: true }), list, cols), instanced(trunk, new THREE.MeshLambertMaterial({ color: 0x4a3a2c }), list));
  }

  // --- hortênsias na beira da via (serra gaúcha) ---
  if (sc.flowers) {
    const list: THREE.Matrix4[] = [], cols: THREE.Color[] = [];
    const palette = [0x6b8fd6, 0x8aa6e8, 0xa58ad6, 0xe39ac0, 0x5d7fc8];
    const road = w.data.road;
    for (let i = 0; i < road.length; i++) {
      const [tx, tz] = tangentAt(road, i, w.data.loop);
      for (const s of [1, -1]) {
        if (rand() > 0.45 * sc.flowers) continue;
        const off = half + 1.6 + rand() * 2.5;
        const x = road[i][0] + tz * s * off, z = road[i][1] - tx * s * off;
        if (index.distance(x, z) < half + 1.2) continue;
        const col = C(palette[Math.floor(crand() * palette.length)]);
        for (let k = 0; k < 3; k++) { // touceira com algumas moitas
          const bx = x + (rand() - 0.5) * 1.6, bz = z + (rand() - 0.5) * 1.6;
          list.push(place(bx, terrain.height(bx, bz), bz, 0.6 + rand() * 0.5));
          cols.push(col.clone().multiplyScalar(0.85 + crand() * 0.3));
        }
      }
    }
    const bush = new THREE.IcosahedronGeometry(0.45, 1);
    bush.scale(1.2, 0.85, 1.2);
    bush.translate(0, 0.35, 0);
    out.push(instanced(bush, new THREE.MeshLambertMaterial({ color: 0xffffff, flatShading: true }), list, cols));
  }
  return out;
}

// ---------------- cidade ----------------

function buildBuildings(w: LoadedWorld, terrain: Terrain, index: RoadIndex, budget: number) {
  const b = w.data.scenery.buildings!;
  const rand = rng(77);
  const road = w.data.road;
  const list: THREE.Matrix4[] = [], cols: THREE.Color[] = [], roofs: THREE.Matrix4[] = [];
  const m = new THREE.Matrix4(), q = new THREE.Quaternion(), e = new THREE.Euler();
  const palettes: Record<typeof b.style, number[]> = {
    cidade: [0xf1ede4, 0xe6dccb, 0xd9d4cc, 0xc9c4bb, 0xe8e2d0, 0xbfc7cf, 0xd8c9a8],
    campus: [0xb8b4aa, 0xa8a39a, 0x9c5a44, 0xd6d1c4, 0xc2bcae],
    brasilia: [0xf4f4f0, 0xe9ece8, 0xdfe5e6],
    chale: [0xf1ece0, 0x8b5e3c, 0xa86f45, 0xe8dcc2, 0x7a4f32],
  };
  const pal = palettes[b.style];
  const n = Math.round(b.count * budget);
  for (let tries = 0; list.length < n && tries < n * 8; tries++) {
    const p = road[Math.floor(rand() * road.length)];
    const r = b.minDist + Math.pow(rand(), 1.3) * (b.maxDist - b.minDist), a = rand() * 6.283;
    const x = p[0] + Math.cos(a) * r, z = p[1] + Math.sin(a) * r;
    const y = terrain.height(x, z);
    if (y < 1.5 || (b.maxEle !== undefined && y > b.maxEle) || terrain.slope(x, z) > 0.25) continue;
    const near = index.nearest(x, z, 8);
    if (near.d < b.minDist) continue;
    // alinha o prédio à via mais próxima
    const [tx, tz] = near.i >= 0 ? tangentAt(road, near.i, w.data.loop) : [0, 1];
    const ang = Math.atan2(tx, tz);
    let wx: number, wz: number, h: number;
    if (b.style === 'brasilia') { wx = 15 + rand() * 10; wz = 30 + rand() * 80; h = b.minH + rand() * (b.maxH - b.minH); }
    else if (b.style === 'campus') { wx = 15 + rand() * 30; wz = 20 + rand() * 50; h = b.minH + rand() * (b.maxH - b.minH); }
    else if (b.style === 'chale') { wx = 8 + rand() * 8; wz = 9 + rand() * 9; h = b.minH + rand() * (b.maxH - b.minH); }
    else { wx = 14 + rand() * 18; wz = 14 + rand() * 22; h = b.minH + Math.pow(rand(), 1.5) * (b.maxH - b.minH); }
    q.setFromEuler(e.set(0, ang, 0));
    list.push(m.compose(new THREE.Vector3(x, y - 1, z), q, new THREE.Vector3(wx, h, wz)).clone());
    cols.push(C(pal[Math.floor(rand() * pal.length)]).multiplyScalar(0.9 + rand() * 0.15));
    if (b.style === 'chale') roofs.push(m.compose(new THREE.Vector3(x, y - 1 + h, z), q, new THREE.Vector3(wx * 1.1, 3 + rand() * 2, wz * 1.1)).clone());
  }
  const box = new THREE.BoxGeometry(1, 1, 1);
  box.translate(0, 0.5, 0);
  const out: THREE.Object3D[] = [instanced(box, new THREE.MeshLambertMaterial({ color: 0xffffff }), list, cols)];
  if (roofs.length) {
    const roof = new THREE.CylinderGeometry(0, 0.72, 1, 4, 1);
    roof.rotateY(Math.PI / 4);
    roof.translate(0, 0.5, 0);
    out.push(instanced(roof, new THREE.MeshLambertMaterial({ color: 0x7a2e22, flatShading: true }), roofs));
  }
  return out;
}

/** Placa de chegada. */
function buildFinish(d: WorldData) {
  const road = d.road;
  const [x, z, y] = road[road.length - 1];
  const a = road[Math.max(0, road.length - 6)];
  const ang = Math.atan2(x - a[0], z - a[1]);
  const cv = document.createElement('canvas');
  cv.width = 512; cv.height = 160;
  const g = cv.getContext('2d')!;
  g.fillStyle = '#0a7a3e'; g.fillRect(0, 0, 512, 160);
  g.strokeStyle = '#fff'; g.lineWidth = 6; g.strokeRect(8, 8, 496, 144);
  g.fillStyle = '#fff'; g.textAlign = 'center';
  let title = d.name.toUpperCase();
  g.font = 'bold 40px system-ui';
  while (g.measureText(title).width > 470 && title.length > 4) title = title.slice(0, -2);
  g.fillText(title, 256, 68);
  g.font = 'bold 34px system-ui';
  g.fillText(`CHEGADA • ${Math.round(y)} m`, 256, 118);
  const tex = new THREE.CanvasTexture(cv);
  tex.colorSpace = THREE.SRGBColorSpace;
  const grp = new THREE.Group();
  const board = new THREE.Mesh(new THREE.PlaneGeometry(4.8, 1.5), new THREE.MeshLambertMaterial({ map: tex, side: THREE.DoubleSide }));
  board.position.y = 3.2;
  const pole = new THREE.Mesh(new THREE.CylinderGeometry(0.08, 0.08, 3.2), new THREE.MeshLambertMaterial({ color: 0x555555 }));
  pole.position.y = 1.6;
  grp.add(board, pole);
  const off = d.roadHalf + 2.5;
  grp.position.set(x + Math.cos(ang) * off, y, z - Math.sin(ang) * off);
  grp.rotation.y = ang + Math.PI;
  return grp;
}

// ---------------- ciclista ----------------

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
  for (const s of [-1, 1]) tube(V(s * 0.17, 1.27, 0.26), V(s * 0.2, 0.92, 0.48), 0.04, green);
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
  function pedal(crank: number, speed: number, dt = 0) {
    wheelAngle += (speed * dt) / 0.34;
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
      const perp = V(0, -dir.z, dir.y);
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
