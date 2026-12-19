// Importa GPX (ou TCX) de qualquer rota real — exporte do Strava, Komoot, RideWithGPS, Garmin.
import { Route, RoutePoint, STEP, Theme, finalizeStats, smooth } from './route';

const R = 6371000;
const rad = (d: number) => (d * Math.PI) / 180;

function haversine(a: [number, number], b: [number, number]) {
  const dLat = rad(b[0] - a[0]);
  const dLon = rad(b[1] - a[1]);
  const h = Math.sin(dLat / 2) ** 2 + Math.cos(rad(a[0])) * Math.cos(rad(b[0])) * Math.sin(dLon / 2) ** 2;
  return 2 * R * Math.asin(Math.sqrt(h));
}

function bearing(a: [number, number], b: [number, number]) {
  const y = Math.sin(rad(b[1] - a[1])) * Math.cos(rad(b[0]));
  const x = Math.cos(rad(a[0])) * Math.sin(rad(b[0])) - Math.sin(rad(a[0])) * Math.cos(rad(b[0])) * Math.cos(rad(b[1] - a[1]));
  return ((Math.atan2(y, x) * 180) / Math.PI + 360) % 360;
}

function guessTheme(minEle: number, maxEle: number, lat: number): Theme {
  if (maxEle < 60) return 'litoral';
  if (maxEle - minEle > 300) return lat < -24 ? 'serra' : 'mata';
  if (lat > -20 && minEle > 600) return 'cerrado';
  return 'urbano';
}

export function parseGpx(xml: string, fileName: string): Route {
  const doc = new DOMParser().parseFromString(xml, 'application/xml');
  const nodes = [
    ...Array.from(doc.getElementsByTagName('trkpt')),
    ...Array.from(doc.getElementsByTagName('rtept')),
  ];
  const raw: { ll: [number, number]; ele: number }[] = [];
  for (const n of nodes) {
    const lat = parseFloat(n.getAttribute('lat') ?? '');
    const lon = parseFloat(n.getAttribute('lon') ?? '');
    const ele = parseFloat(n.getElementsByTagName('ele')[0]?.textContent ?? 'NaN');
    if (Number.isFinite(lat) && Number.isFinite(lon)) raw.push({ ll: [lat, lon], ele });
  }
  // TCX
  if (raw.length === 0) {
    for (const tp of Array.from(doc.getElementsByTagName('Trackpoint'))) {
      const lat = parseFloat(tp.getElementsByTagName('LatitudeDegrees')[0]?.textContent ?? '');
      const lon = parseFloat(tp.getElementsByTagName('LongitudeDegrees')[0]?.textContent ?? '');
      const ele = parseFloat(tp.getElementsByTagName('AltitudeMeters')[0]?.textContent ?? 'NaN');
      if (Number.isFinite(lat) && Number.isFinite(lon)) raw.push({ ll: [lat, lon], ele });
    }
  }
  if (raw.length < 2) throw new Error('Arquivo sem pontos de trajeto (trkpt/rtept).');
  if (!raw.some((p) => Number.isFinite(p.ele))) throw new Error('O arquivo não tem altitude. Exporte o GPX com elevação.');

  // preenche altitudes faltantes
  let lastEle = raw.find((p) => Number.isFinite(p.ele))!.ele;
  for (const p of raw) {
    if (Number.isFinite(p.ele)) lastEle = p.ele;
    else p.ele = lastEle;
  }

  // distância acumulada
  const cum = [0];
  for (let i = 1; i < raw.length; i++) cum.push(cum[i - 1] + haversine(raw[i - 1].ll, raw[i].ll));
  const total = cum[cum.length - 1];
  if (total < 200) throw new Error('Rota muito curta.');

  // reamostra a cada STEP metros
  const n = Math.floor(total / STEP) + 1;
  const lat: number[] = [];
  const lon: number[] = [];
  const ele: number[] = [];
  let j = 0;
  for (let k = 0; k < n; k++) {
    const d = k * STEP;
    while (j < cum.length - 2 && cum[j + 1] < d) j++;
    const seg = cum[j + 1] - cum[j] || 1;
    const t = Math.min(1, Math.max(0, (d - cum[j]) / seg));
    lat.push(raw[j].ll[0] + (raw[j + 1].ll[0] - raw[j].ll[0]) * t);
    lon.push(raw[j].ll[1] + (raw[j + 1].ll[1] - raw[j].ll[1]) * t);
    ele.push(raw[j].ele + (raw[j + 1].ele - raw[j].ele) * t);
  }
  const eleS = smooth(ele, 5);

  // direção e curvatura (com suavização para não "tremer" com ruído de GPS)
  const look = 3;
  const headings = lat.map((_, k) => {
    const a = Math.max(0, k - look);
    const b = Math.min(n - 1, k + look);
    return bearing([lat[a], lon[a]], [lat[b], lon[b]]);
  });
  const curves = headings.map((h, k) => {
    if (k === 0) return 0;
    const dh = ((h - headings[k - 1] + 540) % 360) - 180;
    return (dh * Math.PI) / 180 / STEP;
  });
  const curvesS = smooth(curves, 4);

  const points: RoutePoint[] = lat.map((_, k) => ({
    d: k * STEP,
    ele: eleS[k],
    heading: headings[k],
    curve: Math.max(-0.03, Math.min(0.03, curvesS[k])),
    lat: lat[k],
    lon: lon[k],
  }));
  const stats = finalizeStats(points);
  const name =
    doc.getElementsByTagName('name')[0]?.textContent?.trim() || fileName.replace(/\.(gpx|tcx)$/i, '');
  const loop = haversine([lat[0], lon[0]], [lat[n - 1], lon[n - 1]]) < 150;
  const midLat = lat[Math.floor(n / 2)];
  const midLon = lon[Math.floor(n / 2)];

  return {
    id: `gpx-${Date.now()}`,
    name,
    place: 'Importada de GPX',
    description: `Trajeto real com ${(total / 1000).toFixed(1)} km.`,
    theme: guessTheme(Math.min(...eleS), Math.max(...eleS), midLat),
    loop,
    approximate: false,
    center: { lat: midLat, lon: midLon },
    defaultWind: { fromDeg: 90, speedKmh: 10, gustKmh: 6 },
    points,
    ...stats,
  };
}
