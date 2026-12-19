// Dados de um mundo 3D gerado por scripts/build-world.mjs (estrada OSM + relevo real).
import { Route, RoutePoint, STEP, Theme, Wind, finalizeStats } from '../routes/route';

export interface GridMeta { x0: number; z0: number; nx: number; nz: number; spacing: number; file: string }

export interface WorldData {
  id: string;
  name: string;
  place: string;
  description: string;
  theme: Theme;
  wind: Wind;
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

const cache = new Map<string, Promise<LoadedWorld>>();

export function loadWorld(id: string): Promise<LoadedWorld> {
  if (!cache.has(id)) {
    const base = `${import.meta.env.BASE_URL}worlds/${id}/`;
    cache.set(id, (async () => {
      const data: WorldData = await (await fetch(`${base}world.json`)).json();
      const bin = async (f: string) => new Int16Array(await (await fetch(base + f)).arrayBuffer());
      const [near, far] = await Promise.all([bin(data.near.file), bin(data.far.file)]);
      return { data, near, far };
    })());
  }
  return cache.get(id)!;
}

/** Converte a estrada do mundo numa Route (amostrada a cada STEP m) para a física e o HUD. */
export function worldRoute(w: WorldData): Route {
  const every = Math.round(STEP / w.roadStep);
  const pts: RoutePoint[] = [];
  for (let i = 0; i < w.road.length; i += every) {
    const [x, z, y, lat, lon] = w.road[i];
    const a = w.road[Math.max(0, i - every)];
    const b = w.road[Math.min(w.road.length - 1, i + every)];
    const heading = ((Math.atan2(b[0] - a[0], -(b[1] - a[1])) * 180) / Math.PI + 360) % 360;
    pts.push({ d: pts.length * STEP, ele: y, heading, curve: 0, lat, lon });
    void x; void z;
  }
  for (let k = 1; k < pts.length; k++) {
    const dh = ((pts[k].heading - pts[k - 1].heading + 540) % 360) - 180;
    pts[k].curve = (dh * Math.PI) / 180 / STEP;
  }
  return {
    id: w.id,
    name: w.name,
    place: w.place,
    description: w.description,
    theme: w.theme,
    loop: false,
    approximate: false,
    center: w.origin,
    defaultWind: w.wind,
    points: pts,
    world: w.id.replace(/-3d$/, ''),
    ...finalizeStats(pts),
  };
}
