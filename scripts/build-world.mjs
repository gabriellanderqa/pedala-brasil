// Gera um "mundo" 3D a partir de dados reais:
//  - traçado da estrada: OpenStreetMap, via roteador OSRM (© colaboradores do OpenStreetMap, ODbL)
//  - relevo: AWS Terrain Tiles (SRTM e outras fontes públicas)
// Uso: node scripts/build-world.mjs [id ...]   (sem id = todos)
import fs from 'fs';
import path from 'path';
import { elevation } from './dem.mjs';

/**
 * scenery: o que o renderizador planta em volta da estrada.
 *  ground: paleta do chão • forest: densidade de mata (0–1) • araucariaAbove: altitude das araucárias
 *  palms / cerrado / flowers: vegetação típica • buildings: cidade (quantidade, alturas, distância da via)
 *  surface: asfalto | paralelepipedo • marking: dupla-amarela | faixas-brancas
 */
export const WORLDS = {
  'rio-do-rastro': {
    name: 'Serra do Rio do Rastro',
    place: 'SC-390, Lauro Müller → Mirante, SC',
    description: 'Os 11 km finais da serra com relevo e traçado reais: a parede de cotovelos até o mirante a 1.420 m.',
    waypoints: [[-49.397, -28.393], [-49.627, -28.337]],
    startM: 13000,
    endM: 24000,
    wind: { fromDeg: 200, speedKmh: 14, gustKmh: 10 },
    scenery: { ground: 'mata', forest: 1, araucariaAbove: 1250, campoAbove: 1300, marking: 'dupla-amarela' },
  },
  graciosa: {
    name: 'Estrada da Graciosa (descida)',
    place: 'PR-410, Quatro Barras → São João da Graciosa, PR',
    description: 'Descida histórica de 870 m pela Mata Atlântica, no paralelepípedo da PR-410. Segura o freio nas curvas!',
    waypoints: [[-48.92596, -25.32177], [-48.87594, -25.36359], [-48.86044, -25.38903]],
    wind: { fromDeg: 120, speedKmh: 8, gustKmh: 6 },
    surfaceCrr: 0.0065,
    scenery: { ground: 'mata', forest: 1.2, surface: 'paralelepipedo' },
    roadHalf: 3.2,
  },
  'vista-chinesa': {
    name: 'Vista Chinesa',
    place: 'Estrada Dona Castorina, Horto → Vista Chinesa, RJ',
    description: 'Clássico carioca: 3,7 km de subida pela Floresta da Tijuca até o mirante, a ~400 m.',
    waypoints: [[-43.2367, -22.96764], [-43.24947, -22.97326]],
    wind: { fromDeg: 160, speedKmh: 10, gustKmh: 8 },
    scenery: { ground: 'mata', forest: 1.2, marking: 'dupla-amarela' },
    roadHalf: 3.2,
  },
  'aterro-flamengo': {
    name: 'Aterro do Flamengo até a Urca',
    place: 'Santos Dumont → Praia Vermelha, Rio de Janeiro, RJ',
    description: 'Plano, à beira-mar, do Santos Dumont até o pé do Pão de Açúcar. Atenção ao vento da baía.',
    waypoints: [[-43.16419, -22.91045], [-43.1735, -22.931], [-43.16472, -22.95526]],
    wind: { fromDeg: 135, speedKmh: 18, gustKmh: 12 },
    scenery: { ground: 'litoral', forest: 0.5, palms: 1, marking: 'faixas-brancas', buildings: { count: 3500, minH: 12, maxH: 50, minDist: 90, maxDist: 900, maxEle: 35, style: 'cidade' } },
    roadHalf: 7,
    oneWay: true,
  },
  'campos-do-jordao': {
    name: 'Subida de Campos do Jordão',
    place: 'SP-123, Serra da Mantiqueira, SP',
    description: '20 km de subida constante pela Mantiqueira, de 600 m a 1.630 m, chegando às araucárias.',
    waypoints: [[-45.64557, -22.99163], [-45.5912, -22.7394]],
    startM: 17000,
    endM: 37000,
    wind: { fromDeg: 300, speedKmh: 12, gustKmh: 8 },
    scenery: { ground: 'mata', forest: 1, araucariaAbove: 1300, campoAbove: 1450, marking: 'dupla-amarela' },
    roadHalf: 4.2,
  },
  usp: {
    name: 'Volta da USP',
    place: 'Cidade Universitária, São Paulo, SP',
    description: 'O circuito mais pedalado de São Paulo, com a subida do Matão. Bom para tiros e intervalados.',
    waypoints: [[-46.7299, -23.55201], [-46.73093, -23.55857], [-46.73677, -23.56751], [-46.72575, -23.56584], [-46.71947, -23.56161], [-46.7299, -23.55201]],
    loop: true,
    maxGrade: 0.1,
    wind: { fromDeg: 150, speedKmh: 9, gustKmh: 6 },
    scenery: { ground: 'urbano', forest: 0.7, marking: 'faixas-brancas', buildings: { count: 2200, minH: 6, maxH: 22, minDist: 35, maxDist: 900, style: 'campus' } },
    roadHalf: 5,
  },
  'eixo-monumental': {
    name: 'Eixo Monumental',
    place: 'Brasília, DF',
    description: 'Retões largos do Plano Piloto entre a Rodoviária, o Memorial JK e o Congresso. Muito vento: fique no aero.',
    waypoints: [[-47.88337, -15.79385], [-47.91339, -15.78417], [-47.8638, -15.7997], [-47.88337, -15.79385]],
    loop: true,
    maxGrade: 0.08,
    wind: { fromDeg: 90, speedKmh: 20, gustKmh: 14 },
    scenery: { ground: 'cerrado', forest: 0, cerrado: 1, marking: 'faixas-brancas', buildings: { count: 900, minH: 10, maxH: 45, minDist: 120, maxDist: 1500, style: 'brasilia' } },
    roadHalf: 7,
    oneWay: true,
  },
  'gramado-canela': {
    name: 'Gramado – Canela',
    place: 'ERS-235, Serra Gaúcha, RS',
    description: 'Avenida das Hortênsias entre araucárias e chalés, ligando as duas cidades da serra.',
    waypoints: [[-50.87301, -29.37844], [-50.8092, -29.36375]],
    wind: { fromDeg: 30, speedKmh: 11, gustKmh: 9 },
    scenery: { ground: 'mata', forest: 0.7, araucariaAbove: 0, flowers: 1, marking: 'dupla-amarela', buildings: { count: 1400, minH: 5, maxH: 12, minDist: 22, maxDist: 600, style: 'chale' } },
    roadHalf: 4,
  },
};

const ROAD_STEP = 5; // m entre pontos da estrada
const NEAR_SPACING = 12; // m, malha detalhada numa faixa em volta da estrada
const NEAR_CORRIDOR = 650; // m de cada lado
const FAR_MARGIN = 5000;
const FAR_MAX_VERTS = 70000;
const NO_DATA = -32768;

const smoothstep = (a, b, x) => { const t = Math.min(1, Math.max(0, (x - a) / (b - a))); return t * t * (3 - 2 * t); };
const boxSmooth = (v, r, loop) =>
  v.map((_, i) => {
    let s = 0, n = 0;
    for (let j = i - r; j <= i + r; j++) {
      const k = loop ? (j + v.length) % v.length : j;
      if (k < 0 || k >= v.length) continue;
      s += v[k]; n++;
    }
    return s / n;
  });

async function build(id, def) {
  // ---------- estrada ----------
  const url = `https://router.project-osrm.org/route/v1/driving/${def.waypoints.map((p) => p.join(',')).join(';')}?overview=full&geometries=geojson`;
  const osrm = await (await fetch(url)).json();
  const coords = osrm.routes[0].geometry.coordinates; // [lon, lat]

  const lats = coords.map((c) => c[1]), lons = coords.map((c) => c[0]);
  const lat0 = (Math.min(...lats) + Math.max(...lats)) / 2;
  const lon0 = (Math.min(...lons) + Math.max(...lons)) / 2;
  const mLon = 111320 * Math.cos((lat0 * Math.PI) / 180);
  const mLat = 110540;
  // x = leste, z = sul (convenção do three.js: -z aponta para o norte)
  const toXZ = ([lon, lat]) => [(lon - lon0) * mLon, -(lat - lat0) * mLat];
  const toLL = (x, z) => [lon0 + x / mLon, lat0 - z / mLat];

  const raw = coords.map(toXZ);
  const cum = [0];
  for (let i = 1; i < raw.length; i++) cum.push(cum[i - 1] + Math.hypot(raw[i][0] - raw[i - 1][0], raw[i][1] - raw[i - 1][1]));
  const at = (d) => {
    let i = 0;
    while (i < cum.length - 2 && cum[i + 1] < d) i++;
    const t = Math.min(1, Math.max(0, (d - cum[i]) / (cum[i + 1] - cum[i] || 1)));
    return [raw[i][0] + (raw[i + 1][0] - raw[i][0]) * t, raw[i][1] + (raw[i + 1][1] - raw[i][1]) * t];
  };
  const startM = def.startM ?? 0;
  const endM = Math.min(def.endM ?? Infinity, cum[cum.length - 1]);
  let pts = [];
  for (let d = startM; d <= endM; d += ROAD_STEP) pts.push(at(d));
  if (def.loop) pts.pop(); // o último ponto coincide com o primeiro

  // suaviza o traçado (arredonda as quinas do polígono do OSM)
  for (let k = 0; k < 3; k++) {
    const xs = boxSmooth(pts.map((p) => p[0]), 1, def.loop), zs = boxSmooth(pts.map((p) => p[1]), 1, def.loop);
    pts = pts.map((p, i) => (!def.loop && (i === 0 || i === pts.length - 1) ? p : [xs[i], zs[i]]));
  }

  // Elevação da estrada. O SRTM tem ~30 m: nos cotovelos colados ao paredão ele mistura a altura da
  // estrada com a do penhasco (e nas cidades, com a dos prédios). Por isso: suavização forte + limite de
  // inclinação fisicamente possível.
  const maxGrade = def.maxGrade ?? 0.14;
  let ys = [];
  for (const [x, z] of pts) { const [lon, lat] = toLL(x, z); ys.push(await elevation(lat, lon)); }
  for (let k = 0; k < 3; k++) ys = boxSmooth(ys, 20, def.loop);
  const first = ys[0], last = ys[ys.length - 1];
  for (let k = 0; k < 40; k++) {
    for (let i = 1; i < ys.length; i++) ys[i] = Math.min(ys[i], ys[i - 1] + maxGrade * ROAD_STEP);
    for (let i = ys.length - 2; i >= 0; i--) ys[i] = Math.max(ys[i], ys[i + 1] - maxGrade * ROAD_STEP);
    for (let i = 1; i < ys.length; i++) ys[i] = Math.max(ys[i], ys[i - 1] - maxGrade * ROAD_STEP);
    for (let i = ys.length - 2; i >= 0; i--) ys[i] = Math.min(ys[i], ys[i + 1] + maxGrade * ROAD_STEP);
    ys = boxSmooth(ys, 4, def.loop);
  }
  if (!def.loop) {
    const f0 = first - ys[0], f1 = last - ys[ys.length - 1];
    ys = ys.map((y, i) => y + f0 + ((f1 - f0) * i) / (ys.length - 1));
  }
  const road = pts.map(([x, z], i) => {
    const [lon, lat] = toLL(x, z);
    return [+x.toFixed(2), +z.toFixed(2), +ys[i].toFixed(2), +lat.toFixed(6), +lon.toFixed(6)];
  });

  // ---------- índice espacial da estrada ----------
  const CELL = 25;
  const hash = new Map();
  road.forEach((p, i) => {
    const k = `${Math.floor(p[0] / CELL)},${Math.floor(p[1] / CELL)}`;
    if (!hash.has(k)) hash.set(k, []);
    hash.get(k).push(i);
  });
  const nearestRoad = (x, z, reach = 2) => {
    const cx = Math.floor(x / CELL), cz = Math.floor(z / CELL);
    let best = Infinity, by = 0;
    for (let a = -reach; a <= reach; a++) for (let b = -reach; b <= reach; b++) {
      for (const i of hash.get(`${cx + a},${cz + b}`) ?? []) {
        const d = Math.hypot(road[i][0] - x, road[i][1] - z);
        if (d < best) { best = d; by = road[i][2]; }
      }
    }
    return [best, by];
  };

  const xs = road.map((p) => p[0]), zs = road.map((p) => p[1]);
  const bb = [Math.min(...xs), Math.min(...zs), Math.max(...xs), Math.max(...zs)];

  // ---------- malha próxima: faixa de NEAR_CORRIDOR m em volta da estrada ----------
  const sp = NEAR_SPACING;
  const nx0 = Math.floor((bb[0] - NEAR_CORRIDOR) / sp) * sp, nz0 = Math.floor((bb[1] - NEAR_CORRIDOR) / sp) * sp;
  const nnx = Math.ceil((bb[2] + NEAR_CORRIDOR - nx0) / sp) + 1, nnz = Math.ceil((bb[3] + NEAR_CORRIDOR - nz0) / sp) + 1;
  const mask = new Uint8Array(nnx * nnz);
  const r = Math.ceil(NEAR_CORRIDOR / sp);
  for (let k = 0; k < road.length; k += 4) {
    const ci = Math.round((road[k][0] - nx0) / sp), cj = Math.round((road[k][1] - nz0) / sp);
    for (let b = -r; b <= r; b++) for (let a = -r; a <= r; a++) {
      if (a * a + b * b > r * r) continue;
      const i = ci + a, j = cj + b;
      if (i >= 0 && j >= 0 && i < nnx && j < nnz) mask[j * nnx + i] = 1;
    }
  }
  const nearH = new Int16Array(nnx * nnz).fill(NO_DATA);
  let water = false;
  for (let j = 0; j < nnz; j++) for (let i = 0; i < nnx; i++) {
    if (!mask[j * nnx + i]) continue;
    const x = nx0 + i * sp, z = nz0 + j * sp;
    const [lon, lat] = toLL(x, z);
    let y = await elevation(lat, lon);
    const [d, ry] = nearestRoad(x, z);
    if (d < 40) y = ry - 0.6 + (y - ry + 0.6) * smoothstep(7 + (def.roadHalf ?? 3.6), 36, d);
    if (y < 0.3) water = true;
    nearH[j * nnx + i] = Math.max(-3000, Math.round(y * 10));
  }

  // ---------- malha distante (montanhas no horizonte) ----------
  const area = (bb[2] - bb[0] + 2 * FAR_MARGIN) * (bb[3] - bb[1] + 2 * FAR_MARGIN);
  const fsp = Math.max(60, Math.ceil(Math.sqrt(area / FAR_MAX_VERTS) / 10) * 10);
  const fx0 = Math.floor((bb[0] - FAR_MARGIN) / fsp) * fsp, fz0 = Math.floor((bb[1] - FAR_MARGIN) / fsp) * fsp;
  const fnx = Math.ceil((bb[2] + FAR_MARGIN - fx0) / fsp) + 1, fnz = Math.ceil((bb[3] + FAR_MARGIN - fz0) / fsp) + 1;
  const farH = new Int16Array(fnx * fnz);
  for (let j = 0; j < fnz; j++) for (let i = 0; i < fnx; i++) {
    const x = fx0 + i * fsp, z = fz0 + j * fsp;
    const [lon, lat] = toLL(x, z);
    let y = await elevation(lat, lon);
    // perto da estrada a malha distante afunda, para nunca furar a pista
    const [d, ry] = nearestRoad(x, z, 4);
    if (d < 100) y = Math.min(y, ry) - 8;
    if (y < 0.3) water = true;
    farH[j * fnx + i] = Math.max(-3000, Math.round(y * 10));
  }

  const out = path.join('public', 'worlds', id);
  fs.mkdirSync(out, { recursive: true });
  fs.writeFileSync(path.join(out, 'near.bin'), Buffer.from(nearH.buffer));
  fs.writeFileSync(path.join(out, 'far.bin'), Buffer.from(farH.buffer));
  const meta = {
    id: `${id}-3d`,
    baseId: id,
    name: def.name,
    place: def.place,
    description: def.description,
    wind: def.wind,
    loop: !!def.loop,
    surfaceCrr: def.surfaceCrr,
    roadHalf: def.roadHalf ?? 3.6,
    oneWay: !!def.oneWay,
    water,
    scenery: def.scenery,
    attribution: 'Estrada © colaboradores do OpenStreetMap (ODbL) • Relevo: AWS Terrain Tiles (SRTM/NASA)',
    origin: { lat: lat0, lon: lon0 },
    roadStep: ROAD_STEP,
    road,
    near: { x0: nx0, z0: nz0, nx: nnx, nz: nnz, spacing: sp, file: 'near.bin' },
    far: { x0: fx0, z0: fz0, nx: fnx, nz: fnz, spacing: fsp, file: 'far.bin' },
  };
  fs.writeFileSync(path.join(out, 'world.json'), JSON.stringify(meta));
  const used = mask.reduce((a, b) => a + b, 0);
  const asc = road.reduce((a, p, i) => a + (i ? Math.max(0, p[2] - road[i - 1][2]) : 0), 0);
  console.log(`${id}: ${((road.length * ROAD_STEP) / 1000).toFixed(1)} km, ${Math.round(road[0][2])}→${Math.round(road[road.length - 1][2])} m, ↑${Math.round(asc)} m | terreno próximo ${used} pts, distante ${fnx}×${fnz} @${fsp} m${water ? ' | mar' : ''}`);
}

const ids = process.argv.slice(2);
for (const id of ids.length ? ids : Object.keys(WORLDS)) {
  if (!WORLDS[id]) throw new Error(`Mundo desconhecido: ${id}`);
  await build(id, WORLDS[id]);
}
fs.writeFileSync(path.join('public', 'worlds', 'index.json'), JSON.stringify(Object.keys(WORLDS)));
