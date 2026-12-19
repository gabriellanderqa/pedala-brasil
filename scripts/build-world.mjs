// Gera um "mundo" 3D a partir de dados reais:
//  - traçado da estrada: OpenStreetMap, via roteador OSRM (© colaboradores do OpenStreetMap, ODbL)
//  - relevo: AWS Terrain Tiles (SRTM e outras fontes públicas)
// Uso: node scripts/build-world.mjs rio-do-rastro
import fs from 'fs';
import path from 'path';
import { elevation } from './dem.mjs';

const WORLDS = {
  'rio-do-rastro': {
    name: 'Serra do Rio do Rastro (3D real)',
    place: 'SC-390, Lauro Müller → Mirante, SC',
    description: 'Os 11 km finais da serra com relevo e traçado reais: a parede de cotovelos até o mirante a 1.420 m.',
    // Lauro Müller → Bom Jardim da Serra; recorta do km 13 ao mirante (km 24)
    from: [-49.397, -28.393],
    to: [-49.627, -28.337],
    startM: 13000,
    endM: 24000,
    theme: 'serra',
    wind: { fromDeg: 200, speedKmh: 14, gustKmh: 10 },
  },
};

const ROAD_STEP = 5; // m entre pontos da estrada
const NEAR_SPACING = 12; // m, malha detalhada perto da estrada
const NEAR_MARGIN = 700;
const FAR_SPACING = 60; // m, malha de fundo (montanhas ao longe)
const FAR_MARGIN = 5000;

const id = process.argv[2] ?? 'rio-do-rastro';
const def = WORLDS[id];
if (!def) throw new Error(`Mundo desconhecido: ${id}`);

// ---------- estrada ----------
const url = `https://router.project-osrm.org/route/v1/driving/${def.from.join(',')};${def.to.join(',')}?overview=full&geometries=geojson`;
const osrm = await (await fetch(url)).json();
const coords = osrm.routes[0].geometry.coordinates; // [lon, lat]

const lat0 = (coords[0][1] + coords[coords.length - 1][1]) / 2;
const lon0 = (coords[0][0] + coords[coords.length - 1][0]) / 2;
const mLon = 111320 * Math.cos((lat0 * Math.PI) / 180);
const mLat = 110540;
// x = leste, z = sul (convenção do three.js: -z aponta para o norte)
const toXZ = ([lon, lat]) => [(lon - lon0) * mLon, -(lat - lat0) * mLat];
const toLL = (x, z) => [lon0 + x / mLon, lat0 - z / mLat];

const raw = coords.map(toXZ);
const cum = [0];
for (let i = 1; i < raw.length; i++) cum.push(cum[i - 1] + Math.hypot(raw[i][0] - raw[i - 1][0], raw[i][1] - raw[i - 1][1]));

function at(d) {
  let i = 0;
  while (i < cum.length - 2 && cum[i + 1] < d) i++;
  const t = Math.min(1, Math.max(0, (d - cum[i]) / (cum[i + 1] - cum[i] || 1)));
  return [raw[i][0] + (raw[i + 1][0] - raw[i][0]) * t, raw[i][1] + (raw[i + 1][1] - raw[i][1]) * t];
}

let pts = [];
for (let d = def.startM; d <= def.endM; d += ROAD_STEP) pts.push(at(d));

// suaviza o traçado (arredonda as quinas do polígono do OSM)
function smoothXZ(p, r, passes) {
  for (let k = 0; k < passes; k++) {
    p = p.map((_, i) => {
      if (i < r || i >= p.length - r) return p[i];
      let sx = 0, sz = 0;
      for (let j = -r; j <= r; j++) { sx += p[i + j][0]; sz += p[i + j][1]; }
      return [sx / (2 * r + 1), sz / (2 * r + 1)];
    });
  }
  return p;
}
pts = smoothXZ(pts, 1, 3);

// Elevação da estrada. O SRTM tem ~30 m: nos cotovelos, colados ao paredão, ele mistura a altura
// da estrada com a do penhasco. Por isso: suavização forte + limite de inclinação fisicamente possível.
const MAX_GRADE = 0.14;
let ys = [];
for (const [x, z] of pts) { const [lon, lat] = toLL(x, z); ys.push(await elevation(lat, lon)); }
const boxSmooth = (v, r) =>
  v.map((_, i) => {
    let s = 0, n = 0;
    for (let j = Math.max(0, i - r); j <= Math.min(v.length - 1, i + r); j++) { s += v[j]; n++; }
    return s / n;
  });
for (let k = 0; k < 3; k++) ys = boxSmooth(ys, 20); // ~100 m
const first = ys[0], last = ys[ys.length - 1];
for (let k = 0; k < 40; k++) {
  // limita a inclinação nos dois sentidos e reespalha suavemente
  for (let i = 1; i < ys.length; i++) ys[i] = Math.min(ys[i], ys[i - 1] + MAX_GRADE * ROAD_STEP);
  for (let i = ys.length - 2; i >= 0; i--) ys[i] = Math.max(ys[i], ys[i + 1] - MAX_GRADE * ROAD_STEP);
  ys = boxSmooth(ys, 4);
}
// mantém início e fim nas altitudes reais
const f0 = first - ys[0], f1 = last - ys[ys.length - 1];
ys = ys.map((y, i) => y + f0 + ((f1 - f0) * i) / (ys.length - 1));
const road = pts.map(([x, z], i) => {
  const [lon, lat] = toLL(x, z);
  return [+x.toFixed(2), +z.toFixed(2), +ys[i].toFixed(2), +lat.toFixed(6), +lon.toFixed(6)];
});

// ---------- índice espacial da estrada (para aplainar o terreno sob ela) ----------
const CELL = 25;
const hash = new Map();
road.forEach((p, i) => {
  const k = `${Math.floor(p[0] / CELL)},${Math.floor(p[1] / CELL)}`;
  if (!hash.has(k)) hash.set(k, []);
  hash.get(k).push(i);
});
function nearestRoad(x, z) {
  const cx = Math.floor(x / CELL), cz = Math.floor(z / CELL);
  let best = Infinity, by = 0;
  for (let a = -2; a <= 2; a++) for (let b = -2; b <= 2; b++) {
    for (const i of hash.get(`${cx + a},${cz + b}`) ?? []) {
      const d = Math.hypot(road[i][0] - x, road[i][1] - z);
      if (d < best) { best = d; by = road[i][2]; }
    }
  }
  return [best, by];
}
const smoothstep = (a, b, x) => { const t = Math.min(1, Math.max(0, (x - a) / (b - a))); return t * t * (3 - 2 * t); };

// ---------- malhas de terreno ----------
async function grid(margin, spacing, flatten) {
  const xs = road.map((p) => p[0]), zs = road.map((p) => p[1]);
  const x0 = Math.floor((Math.min(...xs) - margin) / spacing) * spacing;
  const z0 = Math.floor((Math.min(...zs) - margin) / spacing) * spacing;
  const nx = Math.ceil((Math.max(...xs) + margin - x0) / spacing) + 1;
  const nz = Math.ceil((Math.max(...zs) + margin - z0) / spacing) + 1;
  const h = new Int16Array(nx * nz);
  for (let j = 0; j < nz; j++) {
    for (let i = 0; i < nx; i++) {
      const x = x0 + i * spacing, z = z0 + j * spacing;
      const [lon, lat] = toLL(x, z);
      let y = await elevation(lat, lon);
      if (flatten) {
        const [d, ry] = nearestRoad(x, z);
        if (d < 40) y = ry - 0.6 + (y - ry + 0.6) * smoothstep(7, 36, d);
      }
      h[j * nx + i] = Math.round(y * 10); // decímetros
    }
  }
  return { x0, z0, nx, nz, spacing, h };
}

console.log(`Estrada: ${road.length} pontos, ${((road.length - 1) * ROAD_STEP) / 1000} km`);
const near = await grid(NEAR_MARGIN, NEAR_SPACING, true);
console.log(`Terreno próximo: ${near.nx}×${near.nz}`);
const far = await grid(FAR_MARGIN, FAR_SPACING, false);
console.log(`Terreno distante: ${far.nx}×${far.nz}`);

const out = path.join('public', 'worlds', id);
fs.mkdirSync(out, { recursive: true });
fs.writeFileSync(path.join(out, 'near.bin'), Buffer.from(near.h.buffer));
fs.writeFileSync(path.join(out, 'far.bin'), Buffer.from(far.h.buffer));
const meta = ({ h, ...g }) => g;
fs.writeFileSync(
  path.join(out, 'world.json'),
  JSON.stringify({
    id: `${id}-3d`,
    name: def.name,
    place: def.place,
    description: def.description,
    theme: def.theme,
    wind: def.wind,
    attribution: 'Estrada © colaboradores do OpenStreetMap (ODbL) • Relevo: AWS Terrain Tiles (SRTM/NASA)',
    origin: { lat: lat0, lon: lon0 },
    roadStep: ROAD_STEP,
    road,
    near: { ...meta(near), file: 'near.bin' },
    far: { ...meta(far), file: 'far.bin' },
  }),
);
console.log(`Gravado em ${out}`);
