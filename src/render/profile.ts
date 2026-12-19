import { Route, sampleRoute } from '../routes/route';

export function gradeColor(g: number) {
  if (g < -2) return '#3fa7ff';
  if (g < 2) return '#7bd16b';
  if (g < 5) return '#f2d24b';
  if (g < 8) return '#f58a2a';
  if (g < 11) return '#e2412b';
  return '#9b1d5a';
}

const BEHIND = 150;

/**
 * Altimetria em dois painéis: à esquerda a rota inteira (onde estou), à direita os próximos 2 km
 * ampliados, com a inclinação de cada trecho — é ali que a subida aparece de verdade.
 */
export function renderProfile(c: CanvasRenderingContext2D, W: number, H: number, route: Route, distance: number) {
  c.clearRect(0, 0, W, H);
  const dpr = Math.max(1, H / 90);
  const gap = Math.round(8 * dpr);
  const overviewW = Math.round(Math.max(110 * dpr, W * 0.28));
  const d = distance < 0 ? -1 : route.loop ? ((distance % route.distance) + route.distance) % route.distance : Math.min(distance, route.distance);
  drawOverview(c, 0, 0, overviewW, H, route, d, dpr);
  drawAhead(c, overviewW + gap, 0, W - overviewW - gap, H, route, Math.max(0, distance), dpr);
}

function label(c: CanvasRenderingContext2D, text: string, x: number, y: number, size: number, align: CanvasTextAlign = 'left', color = 'rgba(255,255,255,.9)') {
  c.font = `600 ${Math.round(size)}px system-ui`;
  c.textAlign = align;
  c.textBaseline = 'top';
  c.lineWidth = Math.max(2, size / 5);
  c.strokeStyle = 'rgba(0,0,0,.55)';
  c.strokeText(text, x, y);
  c.fillStyle = color;
  c.fillText(text, x, y);
}

/** Rota inteira, compacta. */
function drawOverview(c: CanvasRenderingContext2D, X: number, Y: number, W: number, H: number, route: Route, d: number, dpr: number) {
  const pts = route.points;
  let min = Infinity, max = -Infinity;
  for (const p of pts) { min = Math.min(min, p.ele); max = Math.max(max, p.ele); }
  const range = Math.max(40, max - min);
  const top = Y + 18 * dpr, bottom = Y + H - 4 * dpr;
  const yOf = (e: number) => bottom - ((e - min) / range) * (bottom - top);
  const cols = Math.max(2, Math.floor(W / dpr));
  const per = route.distance / cols;
  for (let i = 0; i < cols; i++) {
    const a = sampleRoute(route, i * per).ele, b = sampleRoute(route, (i + 1) * per).ele;
    c.fillStyle = gradeColor(((b - a) / per) * 100);
    const x = X + (i / cols) * W, y = yOf(a);
    c.fillRect(x, y, W / cols + 0.6, Y + H - y);
  }
  label(c, `Rota • ${(route.distance / 1000).toFixed(1)} km`, X + 4 * dpr, Y + 3 * dpr, 11 * dpr);
  if (d < 0) return;
  const x = X + (d / route.distance) * W;
  c.fillStyle = '#fff';
  c.fillRect(x - dpr, Y, 2 * dpr, H);
  dot(c, x, yOf(sampleRoute(route, d).ele), 4 * dpr);
}

/** Próximos 2 km ampliados, com o percentual de cada trecho de 250 m. */
function drawAhead(c: CanvasRenderingContext2D, X: number, Y: number, W: number, H: number, route: Route, dist: number, dpr: number) {
  // painel largo e baixo (PC) mostra 1 km, para a rampa não parecer plana; estreito (celular), 2 km
  const AHEAD = W / H > 8 ? 1000 : 2000;
  const start = dist - BEHIND, span = BEHIND + AHEAD;
  const end = route.loop ? Infinity : route.distance;
  const eleAt = (m: number) => sampleRoute(route, route.loop ? m : Math.min(Math.max(m, 0), route.distance)).ele;
  let min = Infinity, max = -Infinity;
  for (let m = start; m <= start + span; m += 20) {
    if (m > end) break;
    const e = eleAt(m);
    min = Math.min(min, e); max = Math.max(max, e);
  }
  // escala mínima de 25 m: trecho plano continua plano, e uma subida de verdade enche o quadro
  const range = Math.max(25, max - min);
  const mid = (min + max) / 2;
  const lo = mid - range / 2;
  const top = Y + 30 * dpr, bottom = Y + H - 4 * dpr;
  const yOf = (e: number) => bottom - ((e - lo) / range) * (bottom - top);
  const xOf = (m: number) => X + ((m - start) / span) * W;

  c.fillStyle = 'rgba(255,255,255,.04)';
  c.fillRect(X, Y, W, H);

  // área colorida pela inclinação local
  const cols = Math.max(2, Math.floor(W / (2 * dpr)));
  const per = span / cols;
  for (let i = 0; i < cols; i++) {
    const m = start + i * per;
    if (m > end) break;
    const a = eleAt(m), b = eleAt(m + per);
    c.fillStyle = gradeColor(((b - a) / per) * 100);
    c.globalAlpha = m < dist ? 0.45 : 1;
    const x = xOf(m), y = Math.min(yOf(a), yOf(b));
    c.fillRect(x, y, W / cols + 0.8, Y + H - y);
  }
  c.globalAlpha = 1;

  // contorno
  c.beginPath();
  for (let m = start; m <= start + span; m += per) {
    if (m > end) break;
    const x = xOf(m), y = yOf(eleAt(m));
    if (m === start) c.moveTo(x, y); else c.lineTo(x, y);
  }
  c.strokeStyle = 'rgba(255,255,255,.9)';
  c.lineWidth = 1.5 * dpr;
  c.stroke();

  // inclinação média de cada trecho de 250 m e marcas de distância
  const seg = AHEAD / 8;
  let lastRight = -Infinity;
  const first = Math.ceil(dist / seg) * seg - seg;
  for (let m0 = first; m0 < dist + AHEAD; m0 += seg) {
    const a0 = Math.max(m0, dist), a1 = Math.min(m0 + seg, dist + AHEAD, end);
    if (a1 - a0 < 60) continue;
    const g = ((eleAt(a1) - eleAt(a0)) / (a1 - a0)) * 100;
    const x = (xOf(a0) + xOf(a1)) / 2;
    const text = `${Math.round(g)}%`;
    c.font = `600 ${Math.round(12 * dpr)}px system-ui`;
    const half = c.measureText(text).width / 2 + 3 * dpr;
    if (x - half > lastRight && x + half < X + W) {
      label(c, text, x, Y + 16 * dpr, 12 * dpr, 'center', Math.abs(g) < 2 ? 'rgba(255,255,255,.75)' : '#fff');
      lastRight = x + half;
    }
    c.fillStyle = 'rgba(255,255,255,.25)';
    if (m0 + seg <= dist + AHEAD && m0 + seg <= end) c.fillRect(xOf(m0 + seg), Y + 30 * dpr, dpr, H - 30 * dpr);
  }
  if (!route.loop && dist + AHEAD > end) {
    const x = xOf(end);
    c.fillStyle = '#fff';
    c.fillRect(x - dpr, Y + 14 * dpr, 2 * dpr, H - 14 * dpr);
    label(c, '🏁', x, Y + 2 * dpr, 11 * dpr, 'center');
  }

  label(c, `Próximos ${AHEAD / 1000} km`, X + 4 * dpr, Y + 2 * dpr, 11 * dpr);
  let climb = 0;
  for (let m = dist; m < Math.min(dist + AHEAD, end); m += 20) climb += Math.max(0, eleAt(Math.min(m + 20, end)) - eleAt(m));
  label(c, `↑ ${Math.round(climb)} m pela frente`, X + W - 4 * dpr, Y + 2 * dpr, 11 * dpr, 'right', 'rgba(255,255,255,.75)');

  const x = xOf(dist);
  c.fillStyle = 'rgba(255,255,255,.8)';
  c.fillRect(x - dpr / 2, Y + 30 * dpr, dpr, H - 30 * dpr);
  dot(c, x, yOf(eleAt(dist)), 5 * dpr);
}

function dot(c: CanvasRenderingContext2D, x: number, y: number, r: number) {
  c.beginPath();
  c.arc(x, y, r, 0, 6.29);
  c.fillStyle = '#ffdf00';
  c.fill();
  c.strokeStyle = '#002776';
  c.lineWidth = r / 2.5;
  c.stroke();
}
