// Mini mapa: o percurso inteiro visto de cima, com o relevo sombreado (nos mundos 3D) e a posição atual.
import { Route, sampleRoute } from '../routes/route';
import { NO_DATA, type LoadedWorld } from '../world/data';

const SIZE = 384; // resolução da imagem de fundo (px)
const M_LAT = 110540;

export class MiniMap {
  private base = document.createElement('canvas');
  private toXZ: (lat: number, lon: number) => [number, number];
  private x0 = 0;
  private z0 = 0;
  private span = 1; // metros cobertos pelo lado da imagem
  private pts: [number, number][];
  private hasLL: boolean;

  constructor(private route: Route, world?: LoadedWorld) {
    // mesma projeção usada na geração dos mundos (x = leste, z = sul)
    const o = world?.data.origin ?? route.points.find((p) => p.lat !== undefined) ?? route.center;
    const lat0 = o.lat!, lon0 = o.lon!;
    const mLon = 111320 * Math.cos((lat0 * Math.PI) / 180);
    this.toXZ = (lat, lon) => [(lon - lon0) * mLon, -(lat - lat0) * M_LAT];

    // traçado (sem coordenadas, reconstrói pelo rumo)
    const hasLL = route.points.every((p) => p.lat !== undefined && p.lon !== undefined);
    let x = 0, z = 0;
    this.pts = route.points.map((p, i) => {
      if (hasLL) return this.toXZ(p.lat!, p.lon!);
      if (i) { const h = (p.heading * Math.PI) / 180; x += Math.sin(h) * 10; z -= Math.cos(h) * 10; }
      return [x, z];
    });
    this.hasLL = hasLL;

    let minX = Infinity, maxX = -Infinity, minZ = Infinity, maxZ = -Infinity;
    for (const [px, pz] of this.pts) { minX = Math.min(minX, px); maxX = Math.max(maxX, px); minZ = Math.min(minZ, pz); maxZ = Math.max(maxZ, pz); }
    this.span = Math.max(600, Math.max(maxX - minX, maxZ - minZ) * 1.25);
    this.x0 = (minX + maxX) / 2 - this.span / 2;
    this.z0 = (minZ + maxZ) / 2 - this.span / 2;

    this.base.width = this.base.height = SIZE;
    const c = this.base.getContext('2d')!;
    if (world) this.drawRelief(c, world);
    else { c.fillStyle = '#29402f'; c.fillRect(0, 0, SIZE, SIZE); }
    this.drawRoad(c);
  }

  private px(x: number, z: number): [number, number] {
    return [((x - this.x0) / this.span) * SIZE, ((z - this.z0) / this.span) * SIZE];
  }

  /** Relevo sombreado (luz do noroeste) colorido pela altitude, com o mar em azul. */
  private drawRelief(c: CanvasRenderingContext2D, w: LoadedWorld) {
    const g = w.data.far, h = w.far;
    const at = (x: number, z: number) => {
      const fx = Math.min(Math.max((x - g.x0) / g.spacing, 0), g.nx - 1.001);
      const fz = Math.min(Math.max((z - g.z0) / g.spacing, 0), g.nz - 1.001);
      const i = Math.floor(fx), j = Math.floor(fz), tx = fx - i, tz = fz - j;
      const v = (a: number, b: number) => { const k = h[b * g.nx + a]; return k === NO_DATA ? 0 : k / 10; };
      return (v(i, j) * (1 - tx) + v(i + 1, j) * tx) * (1 - tz) + (v(i, j + 1) * (1 - tx) + v(i + 1, j + 1) * tx) * tz;
    };
    const step = this.span / SIZE;
    const hs = new Float32Array(SIZE * SIZE);
    let lo = Infinity, hi = -Infinity;
    for (let j = 0; j < SIZE; j++) for (let i = 0; i < SIZE; i++) {
      const e = at(this.x0 + i * step, this.z0 + j * step);
      hs[j * SIZE + i] = e;
      if (e > 0.3) { lo = Math.min(lo, e); hi = Math.max(hi, e); }
    }
    const range = Math.max(50, hi - lo);
    const img = c.createImageData(SIZE, SIZE);
    const ramp = [[62, 112, 52], [104, 138, 70], [150, 150, 92], [178, 160, 120], [215, 205, 185]];
    const exag = 3 / (2 * step); // inclinação com exagero vertical, para o sombreado aparecer mesmo em relevo suave
    for (let j = 0; j < SIZE; j++) for (let i = 0; i < SIZE; i++) {
      const k = j * SIZE + i, e = hs[k];
      const o = k * 4;
      if (w.data.water && e < 0.3) { img.data.set([42, 104, 150, 255], o); continue; }
      const dx = (hs[j * SIZE + Math.min(i + 1, SIZE - 1)] - hs[j * SIZE + Math.max(i - 1, 0)]) * exag;
      const dz = (hs[Math.min(j + 1, SIZE - 1) * SIZE + i] - hs[Math.max(j - 1, 0) * SIZE + i]) * exag;
      // luz vindo do noroeste; terreno plano = 1
      const shade = Math.max(0.35, Math.min(1.3, (dx + dz + 1.4) / (1.4 * Math.hypot(dx, dz, 1))));
      const t = Math.min(0.999, Math.max(0, (e - lo) / range)) * (ramp.length - 1);
      const a = ramp[Math.floor(t)], b = ramp[Math.floor(t) + 1], f = t - Math.floor(t);
      for (let ch = 0; ch < 3; ch++) img.data[o + ch] = Math.min(255, (a[ch] + (b[ch] - a[ch]) * f) * shade);
      img.data[o + 3] = 255;
    }
    c.putImageData(img, 0, 0);
  }

  private drawRoad(c: CanvasRenderingContext2D) {
    const n = this.route.outBack ? Math.ceil(this.pts.length / 2) : this.pts.length; // na ida e volta, desenha só a ida
    const path = () => {
      c.beginPath();
      for (let k = 0; k < n; k++) {
        const [x, y] = this.px(...this.pts[k]);
        if (k) c.lineTo(x, y); else c.moveTo(x, y);
      }
    };
    c.lineJoin = c.lineCap = 'round';
    path(); c.strokeStyle = 'rgba(0,0,0,.6)'; c.lineWidth = 7; c.stroke();
    path(); c.strokeStyle = '#ffffff'; c.lineWidth = 3.5; c.stroke();
    const mark = (k: number, color: string) => {
      const [x, y] = this.px(...this.pts[k]);
      c.beginPath(); c.arc(x, y, 7, 0, 6.29); c.fillStyle = color; c.fill();
      c.lineWidth = 2.5; c.strokeStyle = '#fff'; c.stroke();
    };
    mark(0, '#009c3b'); // largada
    if (!this.route.loop || this.route.outBack) mark(n - 1, '#d62828'); // chegada / retorno
  }

  draw(c: CanvasRenderingContext2D, W: number, H: number, distance: number) {
    c.clearRect(0, 0, W, H);
    c.drawImage(this.base, 0, 0, W, H);
    const s = sampleRoute(this.route, distance);
    let x: number, z: number;
    if (this.hasLL && s.lat !== undefined && s.lon !== undefined) [x, z] = this.toXZ(s.lat, s.lon);
    else {
      const d = this.route.loop ? ((distance % this.route.distance) + this.route.distance) % this.route.distance : Math.min(distance, this.route.distance);
      [x, z] = this.pts[Math.min(this.pts.length - 1, Math.round(d / 10))];
    }
    const [px, py] = this.px(x, z);
    const X = (px / SIZE) * W, Y = (py / SIZE) * H, r = Math.max(5, W / 28);
    const h = (s.heading * Math.PI) / 180;
    // seta na direção do movimento
    c.save();
    c.translate(X, Y);
    c.rotate(h);
    c.beginPath();
    c.moveTo(0, -r * 1.9); c.lineTo(r * 0.9, -r * 0.4); c.lineTo(-r * 0.9, -r * 0.4); c.closePath();
    c.fillStyle = '#002776'; c.fill();
    c.restore();
    c.beginPath(); c.arc(X, Y, r, 0, 6.29);
    c.fillStyle = '#ffdf00'; c.fill();
    c.lineWidth = Math.max(2, r / 3); c.strokeStyle = '#002776'; c.stroke();
  }
}
