import { Route } from '../routes/route';

export function gradeColor(g: number) {
  if (g < -2) return '#3fa7ff';
  if (g < 2) return '#7bd16b';
  if (g < 5) return '#f2d24b';
  if (g < 8) return '#f58a2a';
  if (g < 11) return '#e2412b';
  return '#9b1d5a';
}

/** Altimetria da rota inteira, colorida por inclinação, com a posição atual. */
export function renderProfile(c: CanvasRenderingContext2D, W: number, H: number, route: Route, distance: number) {
  c.clearRect(0, 0, W, H);
  const pts = route.points;
  let min = Infinity;
  let max = -Infinity;
  for (const p of pts) { min = Math.min(min, p.ele); max = Math.max(max, p.ele); }
  const range = Math.max(40, max - min);
  const pad = 4;
  const yOf = (e: number) => H - pad - ((e - min) / range) * (H - pad * 2 - 12);
  const cols = Math.min(W, 400);
  const per = route.distance / cols;
  c.fillStyle = 'rgba(255,255,255,.85)';
  c.font = `${Math.round(H / 5)}px system-ui`;
  c.textAlign = 'left';
  c.textBaseline = 'top';
  c.fillText(`${Math.round(max)} m`, 4, 2);
  for (let i = 0; i < cols; i++) {
    const d0 = i * per;
    const k0 = Math.min(pts.length - 1, Math.floor(d0 / 10));
    const k1 = Math.min(pts.length - 1, Math.floor((d0 + per) / 10) + 1);
    const g = ((pts[k1].ele - pts[k0].ele) / Math.max(10, pts[k1].d - pts[k0].d)) * 100;
    c.fillStyle = gradeColor(g);
    const x = (i / cols) * W;
    const y = yOf(pts[k0].ele);
    c.fillRect(x, y, W / cols + 0.6, H - y);
  }
  if (distance < 0) return;
  const d = route.loop ? distance % route.distance : Math.min(distance, route.distance);
  const x = (d / route.distance) * W;
  const k = Math.min(pts.length - 1, Math.floor(d / 10));
  c.fillStyle = '#fff';
  c.fillRect(x - 1, 0, 2, H);
  c.beginPath();
  c.arc(x, yOf(pts[k].ele), 5, 0, 6.29);
  c.fillStyle = '#ffdf00';
  c.fill();
  c.strokeStyle = '#002776';
  c.lineWidth = 2;
  c.stroke();
}
