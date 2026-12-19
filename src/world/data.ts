// Dados de um mundo 3D gerado por scripts/build-world.mjs (estrada OSM + relevo real).
import { Route, RoutePoint, STEP, Theme, Wind, finalizeStats } from '../routes/route';

export interface GridMeta { x0: number; z0: number; nx: number; nz: number; spacing: number; file: string }

export interface Scenery {
  ground: 'mata' | 'litoral' | 'urbano' | 'cerrado';
  forest?: number;
  araucariaAbove?: number;
  campoAbove?: number;
  palms?: number;
  cerrado?: number;
  flowers?: number;
  surface?: 'asfalto' | 'paralelepipedo';
  marking?: 'dupla-amarela' | 'faixas-brancas';
  buildings?: { count: number; minH: number; maxH: number; minDist: number; maxDist: number; maxEle?: number; style: 'cidade' | 'campus' | 'brasilia' | 'chale' };
}

export interface WorldData {
  id: string;
  baseId: string;
  name: string;
  place: string;
  description: string;
  wind: Wind;
  loop: boolean;
  surfaceCrr?: number;
  roadHalf: number;
  oneWay: boolean;
  water: boolean;
  scenery: Scenery;
  attribution: string;
  origin: { lat: number; lon: number };
  roadStep: number;
  road: [number, number, number, number, number][]; // x, z, y, lat, lon
  near: GridMeta;
  far: GridMeta;
}

export interface LoadedWorld {
  data: WorldData;
  near: Int16Array;
  far: Int16Array;
}

export const NO_DATA = -32768;
const base = () => `${import.meta.env.BASE_URL}worlds/`;

export async function listWorlds(): Promise<string[]> {
  return (await fetch(`${base()}index.json`)).json();
}

const metaCache = new Map<string, Promise<WorldData>>();
/** Só a descrição e a estrada (leve) — usado na lista de rotas. */
export function loadWorldMeta(id: string): Promise<WorldData> {
  if (!metaCache.has(id)) metaCache.set(id, fetch(`${base()}${id}/world.json`).then((r) => r.json()));
  return metaCache.get(id)!;
}

/** Mundo completo, com o relevo — carregado só quando a pedalada começa. */
export async function loadWorld(id: string): Promise<LoadedWorld> {
  const data = await loadWorldMeta(id);
  const bin = async (f: string) => new Int16Array(await (await fetch(`${base()}${id}/${f}`)).arrayBuffer());
  const [near, far] = await Promise.all([bin(data.near.file), bin(data.far.file)]);
  return { data, near, far };
}

const THEMES: Record<Scenery['ground'], Theme> = { mata: 'mata', litoral: 'litoral', urbano: 'urbano', cerrado: 'cerrado' };

/** Converte a estrada do mundo numa Route (amostrada a cada STEP m) para a física e o HUD. */
export function worldRoute(w: WorldData): Route {
  const every = Math.round(STEP / w.roadStep);
  const n = w.road.length;
  const idx = (i: number) => (w.loop ? (i + n) % n : Math.min(Math.max(i, 0), n - 1));
  const pts: RoutePoint[] = [];
  for (let i = 0; i < n; i += every) {
    const [, , y, lat, lon] = w.road[i];
    const a = w.road[idx(i - every)];
    const b = w.road[idx(i + every)];
    const heading = ((Math.atan2(b[0] - a[0], -(b[1] - a[1])) * 180) / Math.PI + 360) % 360;
    pts.push({ d: pts.length * STEP, ele: y, heading, curve: 0, lat, lon });
  }
  if (w.loop) pts.push({ ...pts[0], d: pts.length * STEP }); // fecha a volta
  for (let k = 1; k < pts.length; k++) {
    const dh = ((pts[k].heading - pts[k - 1].heading + 540) % 360) - 180;
    pts[k].curve = (dh * Math.PI) / 180 / STEP;
  }
  return {
    id: w.id,
    name: w.name,
    place: w.place,
    description: w.description,
    theme: w.scenery.araucariaAbove !== undefined ? 'serra' : THEMES[w.scenery.ground],
    loop: w.loop,
    approximate: false,
    surfaceCrr: w.surfaceCrr,
    center: w.origin,
    defaultWind: w.wind,
    points: pts,
    world: w.baseId,
    ...finalizeStats(pts),
  };
}
