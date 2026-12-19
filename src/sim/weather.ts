import { Wind } from '../routes/route';

/** Vento real agora no local da rota (Open-Meteo, sem chave de API). */
export async function fetchRealWind(lat: number, lon: number): Promise<Wind> {
  const url = `https://api.open-meteo.com/v1/forecast?latitude=${lat}&longitude=${lon}&current=wind_speed_10m,wind_direction_10m,wind_gusts_10m`;
  const res = await fetch(url);
  if (!res.ok) throw new Error(`Open-Meteo ${res.status}`);
  const j = await res.json();
  const c = j.current;
  return {
    fromDeg: c.wind_direction_10m,
    speedKmh: c.wind_speed_10m,
    gustKmh: Math.max(0, (c.wind_gusts_10m ?? c.wind_speed_10m) - c.wind_speed_10m),
  };
}

/** Componente de vento contra (m/s) para quem segue na direção `headingDeg`. Inclui rajadas. */
export function headwind(w: Wind, headingDeg: number, t: number): number {
  const gust = w.gustKmh * (0.5 + 0.5 * Math.sin(t / 7.3) * Math.sin(t / 2.9 + 1.3));
  const speed = (w.speedKmh + gust) / 3.6;
  return speed * Math.cos(((w.fromDeg - headingDeg) * Math.PI) / 180);
}
