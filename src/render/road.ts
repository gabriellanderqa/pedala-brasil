// Renderização pseudo-3D da estrada (técnica clássica de jogos de corrida),
// com relevo real da rota, curvas e cenário típico de cada região.
import { Route, Theme, sampleRoute } from '../routes/route';

interface Palette {
  skyTop: string;
  skyBottom: string;
  mountain: string;
  mountain2: string;
  grass: [string, string];
  rumble: [string, string];
  road: [string, string];
  line: string;
  sea?: string;
}

const PALETTES: Record<Theme, Palette> = {
  serra: { skyTop: '#5d9be0', skyBottom: '#cfe6fb', mountain: '#6f8f86', mountain2: '#4d6e5f', grass: ['#4f8a3c', '#467f35'], rumble: ['#d9d9d9', '#b22'], road: ['#5b5d61', '#57595d'], line: '#f2d24b' },
  mata: { skyTop: '#6aa6e3', skyBottom: '#dcefff', mountain: '#3f7a52', mountain2: '#2c5e3d', grass: ['#2f6f32', '#2a662d'], rumble: ['#e8e8e8', '#777'], road: ['#6b6760', '#66625b'], line: '#ffffff' },
  litoral: { skyTop: '#3c9be8', skyBottom: '#bfe7ff', mountain: '#4f7f6a', mountain2: '#3a6a55', grass: ['#6fb04f', '#66a648'], rumble: ['#f5f5f5', '#c33'], road: ['#4f5257', '#4b4e53'], line: '#ffffff', sea: '#1f78b8' },
  cerrado: { skyTop: '#4a8fdc', skyBottom: '#f3e2bd', mountain: '#a99567', mountain2: '#8d7a50', grass: ['#b4a55b', '#aa9a52'], rumble: ['#eee', '#c55'], road: ['#5a5a5a', '#555'], line: '#f2d24b' },
  urbano: { skyTop: '#7aa6d6', skyBottom: '#dde6ee', mountain: '#8b95a3', mountain2: '#6d7786', grass: ['#5f9a4c', '#578f45'], rumble: ['#ddd', '#999'], road: ['#4a4c50', '#46484c'], line: '#ffffff' },
};

const ROAD_HALF = 3.6; // m
const CAM_HEIGHT = 1.9; // m
const CAM_BEHIND = 7; // m atrás do ciclista
const LANE_OFFSET = 1.7; // ciclista pedala na faixa da direita
const ELE_EXAG = 2.2; // exagero vertical para a inclinação "aparecer" na tela
const MAX_DIST = 320;

function hash(n: number) {
  let x = Math.imul(n ^ 0x9e3779b9, 0x85ebca6b);
  x ^= x >>> 13;
  x = Math.imul(x, 0xc2b2ae35);
  return ((x ^ (x >>> 16)) >>> 0) / 4294967296;
}

interface Proj { x: number; y: number; w: number; s: number; d: number; scale: number }

export interface SceneState {
  distance: number;
  crankAngle: number; // rad
  speedMs: number;
  windHead: number;
}

export function renderScene(ctx: CanvasRenderingContext2D, W: number, H: number, route: Route, st: SceneState) {
  const pal = PALETTES[route.theme];
  const horizon = Math.round(H * 0.42);
  const F = Math.min(W, H * 1.4) * 0.85;
  const camD = st.distance - CAM_BEHIND;
  const cam = sampleRoute(route, camD);
  // a câmera acompanha parte da inclinação (como a cabeça do ciclista), sem perder a sensação de rampa
  const camPitch = ((sampleRoute(route, camD + 25).ele - sampleRoute(route, camD - 5).ele) / 30) * ELE_EXAG * 0.6;

  // céu
  const sky = ctx.createLinearGradient(0, 0, 0, horizon);
  sky.addColorStop(0, pal.skyTop);
  sky.addColorStop(1, pal.skyBottom);
  ctx.fillStyle = sky;
  ctx.fillRect(0, 0, W, horizon + 2);
  drawClouds(ctx, W, horizon, cam.heading, st.distance);

  // montanhas com paralaxe pela direção da estrada
  drawRidge(ctx, W, horizon, cam.heading, pal.mountain, 0.55, route.theme === 'serra' || route.theme === 'mata' ? 0.26 : 0.1, 1);
  drawRidge(ctx, W, horizon, cam.heading, pal.mountain2, 0.9, route.theme === 'serra' || route.theme === 'mata' ? 0.16 : 0.06, 2);
  if (route.theme === 'urbano') drawSkyline(ctx, W, horizon, cam.heading);
  if (pal.sea) {
    const sea = ctx.createLinearGradient(0, horizon - H * 0.035, 0, horizon);
    sea.addColorStop(0, pal.sea);
    sea.addColorStop(1, '#5fb3e0');
    ctx.fillStyle = sea;
    ctx.fillRect(0, horizon - H * 0.035, W, H * 0.035);
  }
  // névoa na base das montanhas (antes da estrada, para não cobrir objetos próximos)
  const fog = ctx.createLinearGradient(0, horizon - H * 0.08, 0, horizon);
  fog.addColorStop(0, pal.skyBottom + '00');
  fog.addColorStop(1, pal.skyBottom + 'bb');
  ctx.fillStyle = fog;
  ctx.fillRect(0, horizon - H * 0.08, W, H * 0.08);

  ctx.fillStyle = pal.grass[0];
  ctx.fillRect(0, horizon, W, H - horizon);

  // projeta amostras de perto para longe
  const pts: Proj[] = [];
  let x = 0;
  let dx = 0;
  let s = 0.5;
  while (s < MAX_DIST) {
    const ds = s < 20 ? 1 : s < 60 ? 2 : s < 160 ? 4 : 6;
    const smp = sampleRoute(route, camD + s);
    dx += smp.curve * ds;
    x += dx * ds;
    const y = (smp.ele - cam.ele) * ELE_EXAG - camPitch * s;
    const scale = F / s;
    pts.push({ x: W / 2 + (x - LANE_OFFSET) * scale, y: horizon + (CAM_HEIGHT - y) * scale, w: ROAD_HALF * scale, s, d: camD + s, scale });
    s += ds;
  }

  // desenha de longe para perto (pintor)
  for (let i = pts.length - 1; i > 0; i--) {
    const far = pts[i];
    const near = pts[i - 1];
    const band = Math.floor(far.d / 8) & 1;
    if (near.y > far.y) {
      ctx.fillStyle = pal.grass[band];
      ctx.fillRect(0, far.y, W, near.y - far.y + 1);
    }
    quad(ctx, far.x, far.y, far.w * 1.12, near.x, near.y, near.w * 1.12, pal.rumble[Math.floor(far.d / 4) & 1]);
    quad(ctx, far.x, far.y, far.w, near.x, near.y, near.w, pal.road[band]);
    if (Math.floor(far.d / 5) & 1) quad(ctx, far.x, far.y, far.w * 0.025, near.x, near.y, near.w * 0.025, pal.line);
    // faixas laterais brancas
    quad(ctx, far.x - far.w * 0.95, far.y, far.w * 0.02, near.x - near.w * 0.95, near.y, near.w * 0.02, '#e9e9e9');
    quad(ctx, far.x + far.w * 0.95, far.y, far.w * 0.02, near.x + near.w * 0.95, near.y, near.w * 0.02, '#e9e9e9');

    // objetos de beira de estrada a cada 18 m
    const slot = Math.floor(far.d / 18);
    const prevSlot = Math.floor(near.d / 18);
    if (slot !== prevSlot && far.d > 0) {
      const h = hash(slot * 7 + route.points.length);
      const side = h < 0.5 ? -1 : 1;
      const off = ROAD_HALF * (1.7 + hash(slot * 13) * 3.5);
      drawProp(ctx, route.theme, far.x + side * off * far.scale, far.y, far.scale, hash(slot * 31));
    }
    const km = Math.floor(far.d / 1000);
    if (km !== Math.floor(near.d / 1000) && far.d > 0) drawKmSign(ctx, far.x + ROAD_HALF * 1.4 * far.scale, far.y, far.scale, km);
  }

  // ciclista
  const rider = pts.find((p) => p.s >= CAM_BEHIND) ?? pts[0];
  drawRider(ctx, rider.x + LANE_OFFSET * rider.scale, rider.y, rider.scale, st.crankAngle, st.speedMs);
}

function quad(c: CanvasRenderingContext2D, x1: number, y1: number, w1: number, x2: number, y2: number, w2: number, color: string) {
  c.fillStyle = color;
  c.beginPath();
  c.moveTo(x1 - w1, y1);
  c.lineTo(x1 + w1, y1);
  c.lineTo(x2 + w2, y2 + 0.5);
  c.lineTo(x2 - w2, y2 + 0.5);
  c.closePath();
  c.fill();
}

function drawRidge(c: CanvasRenderingContext2D, W: number, horizon: number, heading: number, color: string, freq: number, height: number, seed: number) {
  const shift = (heading / 360) * W * 3 * freq;
  c.fillStyle = color;
  c.beginPath();
  c.moveTo(0, horizon);
  for (let px = 0; px <= W; px += 8) {
    const u = (px + shift) / W;
    const n =
      Math.sin(u * 6.28 * 1.3 * freq + seed) * 0.5 +
      Math.sin(u * 6.28 * 3.1 * freq + seed * 2.1) * 0.3 +
      Math.sin(u * 6.28 * 7.7 * freq + seed * 0.7) * 0.2;
    c.lineTo(px, horizon - (0.55 + 0.45 * n) * horizon * height);
  }
  c.lineTo(W, horizon);
  c.closePath();
  c.fill();
}

function drawClouds(c: CanvasRenderingContext2D, W: number, horizon: number, heading: number, dist: number) {
  c.fillStyle = 'rgba(255,255,255,0.75)';
  for (let i = 0; i < 6; i++) {
    const base = hash(i + 100);
    const x = ((base * W * 2 - (heading / 360) * W * 1.2 - dist * 0.002 * W) % (W * 1.4) + W * 1.4) % (W * 1.4) - W * 0.2;
    const y = horizon * (0.12 + hash(i + 200) * 0.45);
    const r = horizon * (0.05 + hash(i + 300) * 0.05);
    for (let k = 0; k < 4; k++) {
      c.beginPath();
      c.ellipse(x + k * r * 0.9, y + (k % 2) * r * 0.2, r * 1.2, r * 0.6, 0, 0, 6.29);
      c.fill();
    }
  }
}

function drawSkyline(c: CanvasRenderingContext2D, W: number, horizon: number, heading: number) {
  const shift = (heading / 360) * W * 2;
  c.fillStyle = '#7b8594';
  for (let i = 0; i < 40; i++) {
    const x = ((i * W) / 18 - shift) % (W * 2.2);
    const xx = x < -W * 0.1 ? x + W * 2.2 : x;
    const h = horizon * (0.08 + hash(i) * 0.25);
    c.fillRect(xx, horizon - h, W / 24, h);
  }
}

function drawProp(c: CanvasRenderingContext2D, theme: Theme, x: number, y: number, k: number, v: number) {
  if (k < 0.6) return; // longe demais
  switch (theme) {
    case 'serra': return v < 0.65 ? araucaria(c, x, y, k) : pine(c, x, y, k, '#3b6b2e');
    case 'mata': return v < 0.75 ? roundTree(c, x, y, k, v < 0.3 ? '#2b5a26' : '#3a7a33', 9) : bananeira(c, x, y, k);
    case 'litoral': return v < 0.7 ? palm(c, x, y, k) : roundTree(c, x, y, k, '#4f8f3a', 6);
    case 'cerrado': return v < 0.35 ? roundTree(c, x, y, k, '#f2c318', 7) : v < 0.45 ? roundTree(c, x, y, k, '#d24c8c', 7) : shrub(c, x, y, k);
    case 'urbano': return v < 0.5 ? lamp(c, x, y, k) : roundTree(c, x, y, k, '#3f7f34', 8);
  }
}

function trunk(c: CanvasRenderingContext2D, x: number, y: number, k: number, h: number, w = 0.35) {
  c.fillStyle = '#5a3d27';
  c.fillRect(x - (w * k) / 2, y - h * k, w * k, h * k);
}

function araucaria(c: CanvasRenderingContext2D, x: number, y: number, k: number) {
  trunk(c, x, y, k, 16, 0.5);
  c.fillStyle = '#2f5d2a';
  for (let i = 0; i < 3; i++) {
    const yy = y - (16 - i * 1.6) * k;
    const w = (5 - i * 0.8) * k;
    c.beginPath();
    c.ellipse(x, yy, w, 1.1 * k, 0, Math.PI, 0);
    c.fill();
  }
}

function pine(c: CanvasRenderingContext2D, x: number, y: number, k: number, color: string) {
  trunk(c, x, y, k, 3);
  c.fillStyle = color;
  c.beginPath();
  c.moveTo(x, y - 12 * k);
  c.lineTo(x + 2.4 * k, y - 2.5 * k);
  c.lineTo(x - 2.4 * k, y - 2.5 * k);
  c.fill();
}

function roundTree(c: CanvasRenderingContext2D, x: number, y: number, k: number, color: string, h: number) {
  trunk(c, x, y, k, h * 0.55);
  c.fillStyle = color;
  c.beginPath();
  c.arc(x, y - h * 0.7 * k, h * 0.38 * k, 0, 6.29);
  c.arc(x - h * 0.25 * k, y - h * 0.6 * k, h * 0.28 * k, 0, 6.29);
  c.arc(x + h * 0.25 * k, y - h * 0.62 * k, h * 0.28 * k, 0, 6.29);
  c.fill();
}

function palm(c: CanvasRenderingContext2D, x: number, y: number, k: number) {
  c.strokeStyle = '#8a6a43';
  c.lineWidth = 0.4 * k;
  c.beginPath();
  c.moveTo(x, y);
  c.quadraticCurveTo(x + 1.2 * k, y - 5 * k, x + 0.6 * k, y - 10 * k);
  c.stroke();
  c.strokeStyle = '#2f8a3a';
  c.lineWidth = 0.35 * k;
  const tx = x + 0.6 * k;
  const ty = y - 10 * k;
  for (let a = 0; a < 7; a++) {
    const ang = Math.PI + (a / 6) * Math.PI;
    c.beginPath();
    c.moveTo(tx, ty);
    c.quadraticCurveTo(tx + Math.cos(ang) * 2 * k, ty + Math.sin(ang) * 2 * k, tx + Math.cos(ang) * 3.4 * k, ty + Math.sin(ang) * 1.6 * k + 1.5 * k);
    c.stroke();
  }
}

function bananeira(c: CanvasRenderingContext2D, x: number, y: number, k: number) {
  trunk(c, x, y, k, 3, 0.4);
  c.fillStyle = '#4c9a3a';
  for (let a = -2; a <= 2; a++) {
    c.beginPath();
    c.ellipse(x + a * 0.9 * k, y - 3.6 * k, 0.5 * k, 2 * k, a * 0.5, 0, 6.29);
    c.fill();
  }
}

function shrub(c: CanvasRenderingContext2D, x: number, y: number, k: number) {
  trunk(c, x, y, k, 2.2, 0.25);
  c.fillStyle = '#7b8a3e';
  c.beginPath();
  c.ellipse(x, y - 2.6 * k, 1.8 * k, 1 * k, 0, 0, 6.29);
  c.fill();
}

function lamp(c: CanvasRenderingContext2D, x: number, y: number, k: number) {
  c.fillStyle = '#555';
  c.fillRect(x - 0.08 * k, y - 8 * k, 0.16 * k, 8 * k);
  c.fillRect(x - 1.2 * k, y - 8 * k, 1.2 * k, 0.15 * k);
  c.fillStyle = '#ffe9a8';
  c.fillRect(x - 1.3 * k, y - 7.9 * k, 0.4 * k, 0.2 * k);
}

function drawKmSign(c: CanvasRenderingContext2D, x: number, y: number, k: number, km: number) {
  if (k < 1) return;
  c.fillStyle = '#333';
  c.fillRect(x - 0.05 * k, y - 2 * k, 0.1 * k, 2 * k);
  c.fillStyle = '#0a7a3e'; // placa verde de rodovia
  c.fillRect(x - 0.6 * k, y - 2.8 * k, 1.2 * k, 0.9 * k);
  c.fillStyle = '#fff';
  c.font = `bold ${Math.max(6, 0.38 * k)}px system-ui`;
  c.textAlign = 'center';
  c.textBaseline = 'middle';
  c.fillText(`KM ${km}`, x, y - 2.35 * k);
}

/** Ciclista visto de trás, camisa verde-amarela, pernas pedalando conforme a cadência. */
function drawRider(c: CanvasRenderingContext2D, x: number, y: number, k: number, crank: number, speed: number) {
  const sway = Math.sin(crank) * 0.025 * k * (speed > 1 ? 1 : 0.3);
  c.lineCap = 'round';
  c.lineJoin = 'round';
  // sombra
  c.fillStyle = 'rgba(0,0,0,0.28)';
  c.beginPath();
  c.ellipse(x, y, 0.5 * k, 0.07 * k, 0, 0, 6.29);
  c.fill();
  // roda traseira (vista de trás: pneu fino)
  c.fillStyle = '#151515';
  c.beginPath();
  c.ellipse(x, y - 0.34 * k, 0.035 * k, 0.34 * k, 0, 0, 6.29);
  c.fill();
  // quadro: canote, selim e cassete
  c.strokeStyle = '#d8d8d8';
  c.lineWidth = 0.045 * k;
  c.beginPath();
  c.moveTo(x, y - 0.36 * k);
  c.lineTo(x + sway * 0.3, y - 0.86 * k);
  c.stroke();
  c.fillStyle = '#222';
  c.fillRect(x - 0.06 * k + sway * 0.3, y - 0.92 * k, 0.12 * k, 0.05 * k);
  // pernas (bermuda preta, panturrilha, meia branca, sapatilha)
  const hipY = y - 0.95 * k;
  for (const ph of [0, Math.PI]) {
    const a = crank + ph;
    const side = ph === 0 ? -1 : 1;
    const footY = y - 0.3 * k - Math.sin(a) * 0.17 * k;
    const footX = x + side * 0.11 * k;
    const kneeY = (hipY + footY) / 2 - 0.02 * k;
    const kneeX = x + side * (0.15 + Math.max(0, Math.sin(a)) * 0.03) * k;
    c.strokeStyle = '#111';
    c.lineWidth = 0.13 * k;
    c.beginPath();
    c.moveTo(x + side * 0.08 * k + sway, hipY);
    c.lineTo(kneeX, kneeY);
    c.stroke();
    c.strokeStyle = '#c98d63';
    c.lineWidth = 0.09 * k;
    c.beginPath();
    c.moveTo(kneeX, kneeY);
    c.lineTo(footX, footY - 0.08 * k);
    c.stroke();
    c.strokeStyle = '#f4f4f4';
    c.lineWidth = 0.08 * k;
    c.beginPath();
    c.moveTo(footX, footY - 0.08 * k);
    c.lineTo(footX, footY - 0.02 * k);
    c.stroke();
    c.fillStyle = '#ffdf00';
    c.fillRect(footX - 0.05 * k, footY - 0.03 * k, 0.1 * k, 0.06 * k);
  }
  // tronco inclinado (verde e amarelo)
  const top = hipY - 0.5 * k;
  c.fillStyle = '#009c3b';
  c.beginPath();
  c.moveTo(x - 0.17 * k + sway, hipY + 0.02 * k);
  c.lineTo(x + 0.17 * k + sway, hipY + 0.02 * k);
  c.quadraticCurveTo(x + 0.27 * k + sway, top + 0.15 * k, x + 0.2 * k + sway, top);
  c.lineTo(x - 0.2 * k + sway, top);
  c.quadraticCurveTo(x - 0.27 * k + sway, top + 0.15 * k, x - 0.17 * k + sway, hipY + 0.02 * k);
  c.fill();
  c.fillStyle = '#ffdf00';
  c.fillRect(x - 0.22 * k + sway, top + 0.2 * k, 0.44 * k, 0.07 * k);
  c.fillStyle = '#002776';
  c.beginPath();
  c.arc(x + sway, top + 0.36 * k, 0.05 * k, 0, 6.29);
  c.fill();
  // braços indo ao guidão
  c.strokeStyle = '#009c3b';
  c.lineWidth = 0.08 * k;
  for (const side of [-1, 1]) {
    c.beginPath();
    c.moveTo(x + side * 0.2 * k + sway, top + 0.05 * k);
    c.lineTo(x + side * 0.27 * k, top + 0.22 * k);
    c.stroke();
    c.strokeStyle = '#c98d63';
    c.beginPath();
    c.moveTo(x + side * 0.27 * k, top + 0.22 * k);
    c.lineTo(x + side * 0.24 * k, top + 0.34 * k);
    c.stroke();
    c.strokeStyle = '#009c3b';
  }
  // pescoço e capacete
  c.fillStyle = '#c98d63';
  c.fillRect(x - 0.04 * k + sway, top - 0.06 * k, 0.08 * k, 0.07 * k);
  c.fillStyle = '#002776';
  c.beginPath();
  c.ellipse(x + sway, top - 0.1 * k, 0.12 * k, 0.1 * k, 0, 0, 6.29);
  c.fill();
  c.fillStyle = '#ffdf00';
  c.fillRect(x - 0.1 * k + sway, top - 0.13 * k, 0.2 * k, 0.025 * k);
}
