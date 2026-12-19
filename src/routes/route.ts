export type Theme = 'serra' | 'mata' | 'litoral' | 'cerrado' | 'urbano';

export interface RoutePoint {
  d: number; // distância desde o início (m)
  ele: number; // altitude (m)
  heading: number; // direção de deslocamento, graus (0 = norte, 90 = leste)
  curve: number; // curvatura (rad/m) usada pela renderização
  lat?: number;
  lon?: number;
}

export interface Wind {
  fromDeg: number; // de onde o vento sopra
  speedKmh: number;
  gustKmh: number;
}

export interface Route {
  id: string;
  name: string;
  place: string; // "Lauro Müller → Bom Jardim da Serra, SC"
  description: string;
  theme: Theme;
  loop: boolean;
  approximate: boolean; // perfil aproximado (rotas embutidas) vs. GPS real (GPX)
  surfaceCrr?: number; // piso especial (ex.: paralelepípedo da Graciosa)
  center: { lat: number; lon: number };
  defaultWind: Wind;
  points: RoutePoint[]; // amostrados a cada STEP metros
  distance: number;
  ascent: number;
  descent: number;
  world?: string; // id do mundo 3D (public/worlds/<id>) — se houver, usa o motor 3D
  /** Ida e volta: comprimento só da ida (a rota tem o dobro e é tratada como circuito). */
  outBack?: number;
}

export const STEP = 10;

export interface RouteSample {
  ele: number;
  grade: number; // %
  heading: number;
  curve: number;
  lat?: number;
  lon?: number;
}

const lerp = (a: number, b: number, t: number) => a + (b - a) * t;
const lerpAngle = (a: number, b: number, t: number) => a + ((((b - a) % 360) + 540) % 360 - 180) * t;

export function sampleRoute(r: Route, distance: number): RouteSample {
  let d = distance;
  if (r.loop) d = ((d % r.distance) + r.distance) % r.distance;
  d = Math.min(Math.max(d, 0), r.distance);
  const f = d / STEP;
  const i = Math.min(Math.floor(f), r.points.length - 2);
  const t = f - i;
  const a = r.points[i];
  const b = r.points[i + 1];
  return {
    ele: lerp(a.ele, b.ele, t),
    grade: ((b.ele - a.ele) / STEP) * 100,
    heading: lerpAngle(a.heading, b.heading, t),
    curve: lerp(a.curve, b.curve, t),
    lat: a.lat !== undefined && b.lat !== undefined ? lerp(a.lat, b.lat, t) : undefined,
    lon: a.lon !== undefined && b.lon !== undefined ? lerp(a.lon, b.lon, t) : undefined,
  };
}

/** Inclinação média nos próximos `ahead` metros — suaviza o que é enviado ao rolo. */
export function smoothedGrade(r: Route, d: number, ahead = 30): number {
  const e0 = sampleRoute(r, d - ahead / 3).ele;
  const e1 = sampleRoute(r, d + ahead).ele;
  return ((e1 - e0) / (ahead * 4 / 3)) * 100;
}

export function finalizeStats(points: RoutePoint[]) {
  let ascent = 0;
  let descent = 0;
  for (let i = 1; i < points.length; i++) {
    const dz = points[i].ele - points[i - 1].ele;
    if (dz > 0) ascent += dz;
    else descent -= dz;
  }
  return { ascent, descent, distance: points[points.length - 1].d };
}

/** Suavização por média móvel (remove ruído de altímetro/GPS). */
export function smooth(values: number[], radius: number): number[] {
  const out = new Array(values.length);
  let sum = 0;
  let n = 0;
  let lo = 0;
  let hi = -1;
  for (let i = 0; i < values.length; i++) {
    while (hi < Math.min(values.length - 1, i + radius)) { sum += values[++hi]; n++; }
    while (lo < i - radius) { sum -= values[lo++]; n--; }
    out[i] = sum / n;
  }
  return out;
}

/**
 * Transforma uma rota de ponto a ponto em ida e volta: ao chegar ao fim, faz o retorno pelo mesmo
 * caminho e, de volta ao início, recomeça. Treino no rolo costuma ser por tempo, não por trecho.
 */
export function outAndBack(r: Route): Route {
  const L = r.distance;
  const back = r.points.slice(0, -1).reverse().map((p) => ({
    ...p,
    d: 2 * L - p.d,
    heading: (p.heading + 180) % 360,
    curve: -p.curve,
  }));
  const points = [...r.points, ...back];
  return { ...r, points, loop: true, outBack: L, ...finalizeStats(points) };
}
