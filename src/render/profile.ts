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
  const dX = 4 * dpr, dY = 6 * dpr;
  const top = Y + 18 * dpr + dY, bottom = Y + H - 2 * dpr;
  const yOf = (e: number) => bottom - 3 * dpr - ((e - min) / range) * (bottom - 3 * dpr - top);
  const cols = Math.max(2, Math.floor(W / (2 * dpr)));
  const per = route.distance / cols;
  const eles = Array.from({ length: cols + 1 }, (_, i) => sampleRoute(route, i * per).ele);
  ribbon(c, cols, (i) => X + (i / cols) * (W - dX), (i) => yOf(eles[i]), (i) => gradeColor(((eles[i + 1] - eles[i]) / per) * 100), bottom, dX, dY, () => 1, dpr);
  label(c, `Rota • ${(route.distance / 1000).toFixed(1)} km`, X + 4 * dpr, Y + 3 * dpr, 11 * dpr);
  if (d < 0) return;
  const x = X + (d / route.distance) * (W - dX);
  c.fillStyle = '#fff';
  c.fillRect(x - dpr, Y + 16 * dpr, 2 * dpr, H - 16 * dpr);
  dot(c, x + dX / 2, yOf(sampleRoute(route, d).ele) - dY / 2, 4 * dpr);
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
  const dX = 10 * dpr, dY = 12 * dpr; // profundidade da faixa (vista um pouco de cima)
  const top = Y + 30 * dpr + dY, bottom = Y + H - 2 * dpr;
  const yOf = (e: number) => bottom - 4 * dpr - ((e - lo) / range) * (bottom - 4 * dpr - top);
  const xOf = (m: number) => X + ((m - start) / span) * (W - dX);

  c.fillStyle = 'rgba(255,255,255,.04)';
  c.fillRect(X, Y, W, H);

  // relevo em 3D: a estrada vista de lado e um pouco de cima, subindo e descendo
  const cols = Math.max(2, Math.floor((W - dX) / (3 * dpr)));
  const per = span / cols;
  let n = cols;
  while (n > 1 && start + n * per > end) n--;
  const eles = Array.from({ length: n + 1 }, (_, i) => eleAt(start + i * per));
  ribbon(c, n, (i) => xOf(start + i * per), (i) => yOf(eles[i]), (i) => gradeColor(((eles[i + 1] - eles[i]) / per) * 100),
    bottom, dX, dY, (i) => (start + i * per < dist ? 0.45 : 1), dpr);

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
  dot(c, x + dX / 2, yOf(eleAt(dist)) - dY / 2, 5 * dpr);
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

const shadeCache = new Map<string, string>();
/** Mistura a cor com branco (t > 0) ou preto (t < 0). */
function shade(hex: string, t: number) {
  const key = hex + t;
  let v = shadeCache.get(key);
  if (!v) {
    const n = parseInt(hex.slice(1), 16);
    const ch = [n >> 16, (n >> 8) & 255, n & 255].map((x) => Math.round(t > 0 ? x + (255 - x) * t : x * (1 + t)));
    v = `rgb(${ch.join(',')})`;
    shadeCache.set(key, v);
  }
  return v;
}

/**
 * Altimetria como uma faixa em 3D: o topo é a pista (vista de cima, mais clara) e a frente é o
 * paredão de terra embaixo dela, ambos coloridos pela inclinação.
 */
function ribbon(
  c: CanvasRenderingContext2D, n: number, xAt: (i: number) => number, yAt: (i: number) => number,
  colorAt: (i: number) => string, bottom: number, dX: number, dY: number, alphaAt: (i: number) => number, dpr: number,
) {
  // topo (pista)
  for (let i = 0; i < n; i++) {
    const x0 = xAt(i), x1 = xAt(i + 1) + 0.6, y0 = yAt(i), y1 = yAt(i + 1);
    c.globalAlpha = alphaAt(i);
    c.fillStyle = shade(colorAt(i), y1 < y0 - 0.2 ? 0.15 : 0.35); // subida: topo um pouco mais escuro
    c.beginPath();
    c.moveTo(x0, y0); c.lineTo(x1, y1); c.lineTo(x1 + dX, y1 - dY); c.lineTo(x0 + dX, y0 - dY);
    c.closePath(); c.fill();
  }
  // frente (encosta)
  for (let i = 0; i < n; i++) {
    const x0 = xAt(i), x1 = xAt(i + 1) + 0.6, y0 = yAt(i), y1 = yAt(i + 1);
    c.globalAlpha = alphaAt(i);
    c.fillStyle = shade(colorAt(i), -0.12);
    c.beginPath();
    c.moveTo(x0, y0); c.lineTo(x1, y1); c.lineTo(x1, bottom); c.lineTo(x0, bottom);
    c.closePath(); c.fill();
  }
  c.globalAlpha = 1;
  // escurece a base da encosta, dando volume
  const grad = c.createLinearGradient(0, bottom - (bottom - Math.min(yAt(0), yAt(n))) , 0, bottom);
  grad.addColorStop(0, 'rgba(0,0,0,0)');
  grad.addColorStop(1, 'rgba(0,0,0,.45)');
  c.fillStyle = grad;
  c.beginPath();
  c.moveTo(xAt(0), bottom);
  for (let i = 0; i <= n; i++) c.lineTo(xAt(i), yAt(i));
  c.lineTo(xAt(n), bottom);
  c.closePath(); c.fill();
  // bordas da pista
  const edge = (ox: number, oy: number, color: string, w: number) => {
    c.beginPath();
    for (let i = 0; i <= n; i++) { const x = xAt(i) + ox, y = yAt(i) + oy; if (i) c.lineTo(x, y); else c.moveTo(x, y); }
    c.strokeStyle = color; c.lineWidth = w; c.stroke();
  };
  edge(dX, -dY, 'rgba(255,255,255,.45)', dpr);
  edge(0, 0, 'rgba(255,255,255,.95)', 1.5 * dpr);
  // lateral direita (fecha o bloco)
  const xe = xAt(n), ye = yAt(n);
  c.fillStyle = 'rgba(0,0,0,.35)';
  c.beginPath(); c.moveTo(xe, ye); c.lineTo(xe + dX, ye - dY); c.lineTo(xe + dX, bottom - dY); c.lineTo(xe, bottom); c.closePath(); c.fill();
}
