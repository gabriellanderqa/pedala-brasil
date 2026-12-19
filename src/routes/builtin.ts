// Rotas brasileiras embutidas. Os perfis são APROXIMADOS (pontos-chave de altitude interpolados),
// servem para treinar sensações parecidas. Para a rota exata, importe o GPX real (Strava, Komoot, RideWithGPS).
import { Route, RoutePoint, STEP, Theme, Wind, finalizeStats, smooth } from './route';

interface RouteDef {
  id: string;
  name: string;
  place: string;
  description: string;
  theme: Theme;
  loop?: boolean;
  surfaceCrr?: number;
  center: { lat: number; lon: number };
  wind: Wind;
  /** [km, altitude m] */
  profile: [number, number][];
  /** curvatura máxima (rad/m): 0.002 = retão; 0.02 = serra com cotovelos */
  curviness: number;
  heading: number;
  seed: number;
}

function rng(seed: number) {
  let s = seed >>> 0;
  return () => {
    s = (s + 0x6d2b79f5) >>> 0;
    let t = s;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

function build(def: RouteDef): Route {
  const total = def.profile[def.profile.length - 1][0] * 1000;
  const n = Math.floor(total / STEP) + 1;
  const rand = rng(def.seed);

  // Altitude: interpolação suave entre pontos-chave + ondulação leve
  const wav = [rand() * 6.28, rand() * 6.28, rand() * 6.28];
  const eles: number[] = [];
  for (let k = 0; k < n; k++) {
    const d = k * STEP;
    let j = 0;
    while (j < def.profile.length - 2 && def.profile[j + 1][0] * 1000 < d) j++;
    const [k0, e0] = def.profile[j];
    const [k1, e1] = def.profile[j + 1];
    const t = Math.min(1, Math.max(0, (d - k0 * 1000) / ((k1 - k0) * 1000)));
    const s = t * t * (3 - 2 * t);
    const roll = Math.sin(d / 310 + wav[0]) * 2.2 + Math.sin(d / 127 + wav[1]) * 1.1 + Math.sin(d / 900 + wav[2]) * 3;
    const taper = Math.min(1, d / 300, (total - d) / 300); // começa e termina exatamente nos pontos-chave
    eles.push(e0 + (e1 - e0) * s + roll * taper);
  }
  const smoothEles = smooth(eles, 6);

  // Curvas: soma de senoides — gera retas, curvas abertas e (na serra) cotovelos
  const ph = [rand() * 6.28, rand() * 6.28, rand() * 6.28];
  const points: RoutePoint[] = [];
  let heading = def.heading;
  for (let k = 0; k < n; k++) {
    const d = k * STEP;
    const raw = Math.sin(d / 180 + ph[0]) * 0.6 + Math.sin(d / 67 + ph[1]) * 0.4 + Math.sin(d / 1300 + ph[2]) * 0.5;
    const curve = def.curviness * Math.sign(raw) * Math.pow(Math.abs(raw), 1.6);
    heading = (heading + (curve * STEP * 180) / Math.PI + 360) % 360;
    points.push({ d, ele: smoothEles[k], heading, curve });
  }
  const stats = finalizeStats(points);
  return {
    id: def.id,
    name: def.name,
    place: def.place,
    description: def.description,
    theme: def.theme,
    loop: !!def.loop,
    approximate: true,
    surfaceCrr: def.surfaceCrr,
    center: def.center,
    defaultWind: def.wind,
    points,
    ...stats,
  };
}

const defs: RouteDef[] = [
  {
    id: 'rio-do-rastro',
    name: 'Serra do Rio do Rastro',
    place: 'Lauro Müller → Bom Jardim da Serra, SC',
    description: 'A subida mais famosa do Brasil: SC-390, curvas em cotovelo coladas no paredão da serra até o mirante a ~1.400 m.',
    theme: 'serra',
    center: { lat: -28.39, lon: -49.55 },
    wind: { fromDeg: 200, speedKmh: 14, gustKmh: 10 },
    profile: [[0, 240], [4, 320], [8, 470], [11, 610], [14, 790], [17, 990], [19.5, 1170], [22, 1350], [24, 1420]],
    curviness: 0.018,
    heading: 250,
    seed: 11,
  },
  {
    id: 'graciosa',
    name: 'Estrada da Graciosa (descida)',
    place: 'Quatro Barras → Morretes, PR',
    description: 'Descida histórica pela Mata Atlântica, com trechos de paralelepípedo. Pura velocidade — mas segura o freio nas curvas!',
    theme: 'mata',
    surfaceCrr: 0.0065,
    center: { lat: -25.35, lon: -48.93 },
    wind: { fromDeg: 120, speedKmh: 8, gustKmh: 6 },
    profile: [[0, 950], [3, 960], [6, 900], [10, 720], [14, 520], [18, 330], [22, 150], [25, 60], [28, 25]],
    curviness: 0.014,
    heading: 120,
    seed: 23,
  },
  {
    id: 'vista-chinesa',
    name: 'Vista Chinesa',
    place: 'Jardim Botânico → Alto da Boa Vista, RJ',
    description: 'Clássico dos ciclistas cariocas: subida curta e intensa pela Floresta da Tijuca até o mirante.',
    theme: 'mata',
    center: { lat: -22.97, lon: -43.25 },
    wind: { fromDeg: 160, speedKmh: 10, gustKmh: 8 },
    profile: [[0, 20], [1, 55], [2.5, 150], [4, 260], [5.5, 350], [6.3, 385]],
    curviness: 0.016,
    heading: 210,
    seed: 37,
  },
  {
    id: 'aterro-flamengo',
    name: 'Aterro do Flamengo e Orla',
    place: 'Rio de Janeiro, RJ',
    description: 'Plano, à beira-mar, com vista do Pão de Açúcar. Ideal para giro e treino de ritmo — atenção ao vento da baía.',
    theme: 'litoral',
    loop: true,
    center: { lat: -22.93, lon: -43.17 },
    wind: { fromDeg: 135, speedKmh: 18, gustKmh: 12 },
    profile: [[0, 4], [3, 5], [7, 6], [10, 4], [14, 4]],
    curviness: 0.004,
    heading: 160,
    seed: 41,
  },
  {
    id: 'campos-do-jordao',
    name: 'Subida de Campos do Jordão',
    place: 'Serra da Mantiqueira, SP',
    description: 'Subida longa e constante pela Mantiqueira, chegando acima dos 1.600 m — o ar rarefeito também conta.',
    theme: 'serra',
    center: { lat: -22.74, lon: -45.59 },
    wind: { fromDeg: 300, speedKmh: 12, gustKmh: 8 },
    profile: [[0, 620], [4, 700], [8, 860], [12, 1050], [16, 1250], [20, 1450], [24, 1600], [26, 1630]],
    curviness: 0.012,
    heading: 330,
    seed: 53,
  },
  {
    id: 'usp',
    name: 'Volta da USP',
    place: 'Cidade Universitária, São Paulo, SP',
    description: 'O circuito mais pedalado de São Paulo: volta ondulada, boa para tiros e treinos intervalados.',
    theme: 'urbano',
    loop: true,
    center: { lat: -23.56, lon: -46.73 },
    wind: { fromDeg: 150, speedKmh: 9, gustKmh: 6 },
    profile: [[0, 735], [1.2, 752], [2.4, 728], [3.6, 760], [4.8, 740], [6.2, 722], [7.5, 735]],
    curviness: 0.006,
    heading: 90,
    seed: 67,
  },
  {
    id: 'eixo-monumental',
    name: 'Eixo Monumental',
    place: 'Brasília, DF',
    description: 'Retões largos do Plano Piloto no cerrado. Pouca subida, muito vento: treine posição aerodinâmica.',
    theme: 'cerrado',
    loop: true,
    center: { lat: -15.79, lon: -47.89 },
    wind: { fromDeg: 90, speedKmh: 20, gustKmh: 14 },
    profile: [[0, 1100], [2.5, 1130], [5, 1165], [7.5, 1130], [10, 1100]],
    curviness: 0.0025,
    heading: 290,
    seed: 79,
  },
  {
    id: 'gramado-canela',
    name: 'Gramado – Canela',
    place: 'Serra Gaúcha, RS',
    description: 'Sobe e desce entre araucárias e hortênsias pela RS-235, ligando as duas cidades da serra.',
    theme: 'serra',
    center: { lat: -29.37, lon: -50.85 },
    wind: { fromDeg: 30, speedKmh: 11, gustKmh: 9 },
    profile: [[0, 830], [1.5, 860], [3, 820], [4.5, 870], [6, 845], [7.5, 860], [8.5, 840]],
    curviness: 0.008,
    heading: 80,
    seed: 97,
  },
];

export const BUILTIN_ROUTES: Route[] = defs.map(build);
