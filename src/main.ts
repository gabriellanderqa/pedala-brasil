import { bluetoothAvailable, connectHeartRate, connectTrainer, createVirtualTrainer } from './ble/manager';
import { Trainer, TrainerData } from './ble/types';
import { gradeColor, renderProfile } from './render/profile';
import { renderScene } from './render/road';
import { BUILTIN_ROUTES } from './routes/builtin';
import { parseGpx } from './routes/gpx';
import { MiniMap } from './render/minimap';
import { Route, Wind, outAndBack, sampleRoute, smoothedGrade } from './routes/route';
import { DEFAULT_RIDER, RiderConfig, stepSpeed, trainerWindCoefficient } from './sim/physics';
import { Recorder } from './sim/recorder';
import { fetchRealWind, headwind } from './sim/weather';
import { connectStrava, disconnectStrava, handleStravaRedirect, PendingUpload, stravaAthleteName, stravaConfigured, stravaConnected, takePendingUpload, uploadToStrava } from './strava/strava';
import { listWorlds, loadWorld, loadWorldMeta, worldRoute } from './world/data';
import type { World3D } from './world/world3d';

const $ = <T extends HTMLElement = HTMLElement>(id: string) => document.getElementById(id) as T;

// ---------- configurações (salvas no aparelho) ----------
interface Settings { riderKg: number; bikeKg: number; ftp: number; cda: number; difficulty: number; realWind: boolean; outBack: boolean; miniMap: boolean }
const SETTINGS_KEY = 'pedala-brasil:settings';
const settings: Settings = { riderKg: 75, bikeKg: 9, ftp: 220, cda: 0.32, difficulty: 70, realWind: false, outBack: true, miniMap: true };
try { Object.assign(settings, JSON.parse(localStorage.getItem(SETTINGS_KEY) ?? '{}')); } catch { /* sem storage */ }
const saveSettings = () => { try { localStorage.setItem(SETTINGS_KEY, JSON.stringify(settings)); } catch { /* ignore */ } };

function bindSettings() {
  const num = (id: string, key: 'riderKg' | 'bikeKg' | 'ftp') => {
    const el = $<HTMLInputElement>(id);
    el.value = String(settings[key]);
    el.onchange = () => { const v = parseFloat(el.value); if (v > 0) { settings[key] = v; saveSettings(); } };
  };
  num('cfg-rider', 'riderKg');
  num('cfg-bike', 'bikeKg');
  num('cfg-ftp', 'ftp');
  const pos = $<HTMLSelectElement>('cfg-pos');
  pos.value = settings.cda.toFixed(2);
  if (pos.selectedIndex < 0) pos.value = '0.32';
  pos.onchange = () => { settings.cda = parseFloat(pos.value); saveSettings(); };
  const diff = $<HTMLInputElement>('cfg-diff');
  const diffVal = $('cfg-diff-val');
  diff.value = String(settings.difficulty);
  diffVal.textContent = `${settings.difficulty}%`;
  diff.oninput = () => { settings.difficulty = +diff.value; diffVal.textContent = `${diff.value}%`; saveSettings(); };
  const rw = $<HTMLInputElement>('cfg-realwind');
  rw.checked = settings.realWind;
  rw.onchange = () => { settings.realWind = rw.checked; saveSettings(); };
  const ob = $<HTMLInputElement>('cfg-outback');
  ob.checked = settings.outBack;
  ob.onchange = () => { settings.outBack = ob.checked; saveSettings(); };
}

// ---------- dispositivos ----------
const logEl = $('log');
const log = (m: string) => { const p = document.createElement('div'); p.textContent = m; logEl.prepend(p); console.log(m); };

let trainer: Trainer | null = null;
const live: TrainerData & { at: number } = { at: 0 };
let hrFromStrap: number | undefined;

function onTrainerData(d: TrainerData) {
  if (d.power !== undefined) { live.power = d.power; live.at = performance.now(); }
  if (d.cadence !== undefined) live.cadence = d.cadence;
  if (d.heartRate !== undefined) live.heartRate = d.heartRate;
}

$('btn-trainer').onclick = async () => {
  if (trainer) { trainer.disconnect(); trainer = null; $('trainer-status').textContent = 'Desconectado'; $('btn-trainer').textContent = 'Conectar'; return; }
  try {
    trainer = await connectTrainer(onTrainerData, log, () => {
      log('Rolo desconectado.');
      $('trainer-status').textContent = 'Desconectado — reconecte';
      trainer = null;
      $('btn-trainer').textContent = 'Conectar';
    });
    $('trainer-status').textContent = `${trainer.name} • ${trainer.protocol}${trainer.controllable ? '' : ' (sem controle de resistência)'}`;
    $('btn-trainer').textContent = 'Desconectar';
    log(`Conectado: ${trainer.name} via ${trainer.protocol}`);
  } catch (e) {
    if ((e as Error).name !== 'NotFoundError') log(`Erro: ${(e as Error).message}`);
  }
};

$('btn-hr').onclick = async () => {
  try {
    const hr = await connectHeartRate((bpm) => (hrFromStrap = bpm), () => { $('hr-status').textContent = 'Desconectada'; hrFromStrap = undefined; });
    $('hr-status').textContent = hr.name;
  } catch (e) {
    if ((e as Error).name !== 'NotFoundError') log(`Erro FC: ${(e as Error).message}`);
  }
};

if (!bluetoothAvailable()) {
  $('bt-warning').classList.remove('hidden');
  ($('btn-trainer') as HTMLButtonElement).disabled = true;
  ($('btn-hr') as HTMLButtonElement).disabled = true;
}

// ---------- lista de rotas ----------
const routes: Route[] = [...BUILTIN_ROUTES];

function renderRouteList() {
  const box = $('routes');
  box.innerHTML = '';
  for (const r of routes) {
    const el = document.createElement('button');
    el.className = 'route';
    const avg = r.loop ? null : ((r.points[r.points.length - 1].ele - r.points[0].ele) / r.distance) * 100;
    el.innerHTML = `
      <h3></h3><div class="place"></div><canvas width="400" height="46"></canvas><p></p>
      <div class="tags"><span>${(r.distance / 1000).toFixed(1)} km</span><span>↑ ${Math.round(r.ascent)} m</span>
      ${avg !== null && Math.abs(avg) > 1 ? `<span>${avg > 0 ? 'média' : 'descida'} ${avg.toFixed(1)}%</span>` : ''}
      ${r.world ? '<span class="tag3d">3D real</span>' : ''}${r.loop ? '<span>circuito</span>' : ''}${r.approximate ? '<span>perfil aproximado</span>' : '<span>GPS real</span>'}</div>`;
    el.querySelector('h3')!.textContent = r.name;
    el.querySelector('.place')!.textContent = r.place;
    el.querySelector('p')!.textContent = r.description;
    renderProfile(el.querySelector('canvas')!.getContext('2d')!, 400, 46, r, -1);
    el.onclick = () => startRide(r);
    box.appendChild(el);
  }
}

$<HTMLInputElement>('gpx-file').onchange = async (e) => {
  const f = (e.target as HTMLInputElement).files?.[0];
  if (!f) return;
  try {
    const r = parseGpx(await f.text(), f.name);
    routes.unshift(r);
    renderRouteList();
    log(`Rota importada: ${r.name} (${(r.distance / 1000).toFixed(1)} km, ↑${Math.round(r.ascent)} m)`);
  } catch (err) {
    alert(`Não foi possível ler o arquivo: ${(err as Error).message}`);
  }
};

// mundos 3D com relevo e estrada reais
// substitui cada rota aproximada pela versão com o mundo 3D, quando existir
listWorlds()
  .then((ids) => Promise.all(ids.map((id) => loadWorldMeta(id).then((meta) => {
    const r = worldRoute(meta);
    const i = routes.findIndex((x) => x.id === meta.baseId);
    if (i >= 0) routes[i] = r; else routes.unshift(r);
  }).catch((e) => log(`Mundo 3D ${id} indisponível: ${e.message}`)))))
  .then(() => renderRouteList())
  .catch((e) => log(`Mundos 3D indisponíveis: ${e.message}`));

// ---------- pedalada ----------
const scene = $<HTMLCanvasElement>('scene');
const scene3d = $<HTMLCanvasElement>('scene3d');
let world3d: World3D | null = null;
const sctx = scene.getContext('2d')!;
const prof = $<HTMLCanvasElement>('profile');
const pctx = prof.getContext('2d')!;

interface Ride {
  route: Route;
  rider: RiderConfig;
  wind: Wind;
  v: number;
  dist: number;
  movingTime: number;
  crank: number;
  paused: boolean;
  lastSecond: number;
  lastSent: string;
  lastErg: number;
  powerHist: number[];
  lastLeg: number;
  rec: Recorder;
  virtual: ReturnType<typeof createVirtualTrainer> | null;
  finished: boolean;
  lastKmToast: number;
}
let ride: Ride | null = null;
let wakeLock: { release(): Promise<void> } | null = null;

function show(id: string) {
  document.querySelectorAll('.screen').forEach((s) => s.classList.toggle('active', s.id === id));
}

function toast(msg: string) {
  const t = $('toast');
  t.textContent = msg;
  t.classList.add('show');
  setTimeout(() => t.classList.remove('show'), 2500);
}

const miniCanvas = $<HTMLCanvasElement>('minimap');
const mctx = miniCanvas.getContext('2d')!;
let miniMap: MiniMap | null = null;
miniCanvas.classList.toggle('mini', !settings.miniMap);
miniCanvas.onclick = () => { settings.miniMap = !settings.miniMap; saveSettings(); miniCanvas.classList.toggle('mini', !settings.miniMap); resize(); };

async function startRide(base: Route) {
  // treino por tempo: rota de ponto a ponto vira ida e volta
  const route = !base.loop && settings.outBack ? outAndBack(base) : base;
  const virtual = trainer ? null : createVirtualTrainer();
  ride = {
    route,
    rider: { ...DEFAULT_RIDER, riderKg: settings.riderKg, bikeKg: settings.bikeKg, cda: settings.cda, crr: route.surfaceCrr ?? DEFAULT_RIDER.crr },
    wind: { ...route.defaultWind },
    v: 0, dist: 0, movingTime: 0, crank: 0, paused: false,
    lastSecond: 0, lastSent: '', lastErg: -1, powerHist: [], lastLeg: 0,
    rec: new Recorder(), virtual, finished: false, lastKmToast: 0,
  };
  $('virtual-ctrl').classList.toggle('hidden', !virtual);
  $<HTMLInputElement>('v-slider').value = '150';
  $('v-power').textContent = '150';
  $<HTMLInputElement>('erg-on').checked = false;
  show('ride');
  world3d?.dispose();
  world3d = null;
  scene.classList.toggle('hidden', !!route.world);
  scene3d.classList.toggle('hidden', !route.world);
  $('attribution').classList.toggle('hidden', !route.world);
  miniMap = route.world ? null : new MiniMap(route);
  if (route.world) {
    const [{ World3D }, w] = await Promise.all([import('./world/world3d'), loadWorld(route.world)]);
    if (ride?.route !== route) return;
    world3d = new World3D(scene3d, w);
    world3d.outBack = route.outBack ?? 0;
    miniMap = new MiniMap(route, w);
    $('attribution').textContent = w.data.attribution;
  }
  resize();
  toast(route.name);
  try { wakeLock = await (navigator as any).wakeLock?.request('screen'); } catch { /* opcional */ }
  if (settings.realWind) {
    fetchRealWind(route.center.lat, route.center.lon)
      .then((w) => { if (ride) { ride.wind = w; toast(`Vento real: ${Math.round(w.speedKmh)} km/h`); } })
      .catch(() => log('Não foi possível obter o vento real; usando vento típico da rota.'));
  }
}

function currentPower(r: Ride) {
  if (r.virtual) return r.virtual.power;
  return performance.now() - live.at < 3000 ? live.power ?? 0 : 0;
}

function currentCadence(r: Ride, power: number) {
  if (r.virtual) return power > 0 ? 80 + Math.min(15, power / 40) : 0;
  return live.cadence ?? 0;
}

async function sendToTrainer(r: Ride, grade: number, head: number, ele: number) {
  const t = trainer;
  if (!t || !t.controllable) return;
  const ergOn = $<HTMLInputElement>('erg-on').checked;
  if (ergOn) {
    const w = +$<HTMLInputElement>('erg-w').value || 0;
    if (w !== r.lastErg) { r.lastErg = w; r.lastSent = ''; await t.setTargetPower(w).catch((e) => log(`ERG: ${e.message}`)); }
    return;
  }
  r.lastErg = -1;
  const scaled = grade * (settings.difficulty / 100);
  const p = {
    grade: Math.round(scaled * 10) / 10,
    windSpeed: Math.round(head * 10) / 10,
    crr: r.rider.crr,
    cw: trainerWindCoefficient(r.rider, ele),
    riderKg: r.rider.riderKg + r.rider.bikeKg,
  };
  const key = `${p.grade}|${p.windSpeed}`;
  if (key === r.lastSent) return;
  r.lastSent = key;
  await t.setSimulation(p).catch((e) => log(`SIM: ${e.message}`));
}

const fmtTime = (s: number) => {
  const h = Math.floor(s / 3600);
  const m = Math.floor((s % 3600) / 60);
  const ss = Math.floor(s % 60).toString().padStart(2, '0');
  return h ? `${h}:${m.toString().padStart(2, '0')}:${ss}` : `${m}:${ss}`;
};

let lastFrame = performance.now();
function frame(now: number) {
  const dt = Math.min(0.1, (now - lastFrame) / 1000);
  lastFrame = now;
  if (ride && !ride.finished) tick(ride, dt, now);
  requestAnimationFrame(frame);
}

function tick(r: Ride, dt: number, now: number) {
  const route = r.route;
  const here = sampleRoute(route, r.dist);
  const grade = smoothedGrade(route, r.dist, 20);
  const t = now / 1000;
  const head = headwind(r.wind, here.heading, t);
  const power = r.paused ? 0 : currentPower(r);
  const cadence = r.paused ? 0 : currentCadence(r, power);

  if (!r.paused) {
    r.v = stepSpeed(r.v, { power, gradePct: grade, headwindMs: head, altitude: here.ele }, r.rider, dt);
    r.dist += r.v * dt;
    if (r.v > 0.3) r.movingTime += dt;
  }
  r.crank += (cadence / 60) * Math.PI * 2 * dt;

  if (!route.loop && r.dist >= route.distance) {
    r.dist = route.distance;
    finishRide(true);
    return;
  }

  // 1 Hz: grava, envia ao rolo e atualiza números
  if (t - r.lastSecond >= 1) {
    r.lastSecond = t;
    const hr = hrFromStrap ?? live.heartRate;
    r.powerHist.push(power);
    if (r.powerHist.length > 3) r.powerHist.shift();
    if (!r.paused && (r.v > 0.3 || power > 0)) {
      r.rec.push({ t: Date.now(), d: r.dist, ele: here.ele, power, cadence, hr, speed: r.v, lat: here.lat, lon: here.lon });
    }
    void sendToTrainer(r, grade, head, here.ele);

    const p3 = r.powerHist.reduce((a, b) => a + b, 0) / r.powerHist.length;
    $('m-power').textContent = String(Math.round(p3));
    $('m-wkg').textContent = `${(p3 / settings.riderKg).toFixed(1)} W/kg • ${Math.round((p3 / settings.ftp) * 100)}% FTP`;
    $('m-cad').textContent = String(Math.round(cadence));
    $('m-hr').textContent = hr ? String(hr) : '--';
    $('m-time').textContent = fmtTime(r.movingTime);
    $('m-leg').textContent = legText(route, r.dist);
    $('m-ascent').textContent = String(Math.round(r.rec.summary().ascent));
    $('m-ele').textContent = String(Math.round(here.ele));
    const ahead = smoothedGrade(route, r.dist + 250, 500);
    $('m-ahead').textContent = `Próx. 500 m: ${ahead >= 0 ? '+' : ''}${ahead.toFixed(1)}%`;
    const windKmh = head * 3.6;
    $('m-wind').textContent = `${Math.abs(windKmh).toFixed(0)} km/h ${windKmh > 1 ? 'contra' : windKmh < -1 ? 'a favor' : 'lateral'}`;
    // seta aponta para onde o vento sopra (para baixo = vento de frente)
    $('wind-arrow').style.transform = `rotate(${(r.wind.fromDeg - here.heading + 90 + 360) % 360}deg)`;

    const km = Math.floor(r.dist / 1000);
    if (km > r.lastKmToast) { r.lastKmToast = km; toast(`KM ${km}`); }
  }

  $('m-speed').textContent = (r.v * 3.6).toFixed(1);
  $('m-dist').textContent = (r.dist / 1000).toFixed(2);
  const g = $('m-grade');
  g.textContent = `${grade.toFixed(1)}%`;
  g.style.background = gradeColor(grade);

  if (route.world) world3d?.render(r.dist, r.crank, r.v);
  else renderScene(sctx, scene.width, scene.height, route, { distance: r.dist, crankAngle: r.crank, speedMs: r.v, windHead: head });
  renderProfile(pctx, prof.width, prof.height, route, r.dist);
  miniMap?.draw(mctx, miniCanvas.width, miniCanvas.height, r.dist);

  // avisos de retorno na ida e volta / nova volta no circuito
  const leg = Math.floor(r.dist / (route.outBack ?? route.distance));
  if (leg > r.lastLeg) {
    r.lastLeg = leg;
    if (route.outBack) toast(leg % 2 ? '↩ Retorno! Voltando pelo mesmo caminho' : '🔁 De volta à largada — bora mais uma!');
    else toast(`🔁 Volta ${leg + 1}`);
  }
}

/** "Ida • 5,6 de 11,0 km", "Volta • faltam 3,2 km", "Volta 2 • 4,1 de 10,8 km"… */
function legText(route: Route, dist: number) {
  const km = (m: number) => (m / 1000).toFixed(1).replace('.', ',');
  if (route.outBack) {
    const L = route.outBack, p = dist % (2 * L), n = Math.floor(dist / (2 * L));
    const rep = n ? ` ${n + 1}` : '';
    return p <= L ? `Ida${rep} • ${km(p)} de ${km(L)} km` : `Volta${rep} • faltam ${km(2 * L - p)} km`;
  }
  if (route.loop) {
    const n = Math.floor(dist / route.distance);
    return `Volta ${n + 1} • ${km(dist % route.distance)} de ${km(route.distance)} km`;
  }
  return `${km(dist)} de ${km(route.distance)} km`;
}

function finishRide(completed: boolean) {
  if (!ride) return;
  ride.finished = true;
  wakeLock?.release().catch(() => undefined);
  if (trainer?.controllable) trainer.setSimulation({ grade: 0, windSpeed: 0, crr: 0.004, cw: 0.4, riderKg: 84 }).catch(() => undefined);
  const s = ride.rec.summary();
  $('sum-title').textContent = completed ? `🏁 ${ride.route.name} concluída!` : ride.route.name;
  const items: [string, string][] = [
    ['Distância', `${(s.distance / 1000).toFixed(2)} km`],
    ['Tempo', fmtTime(s.seconds)],
    ['Vel. média', `${(s.avgSpeed * 3.6).toFixed(1)} km/h`],
    ['Potência média', `${Math.round(s.avgPower)} W`],
    ['Potência normalizada', s.np ? `${Math.round(s.np)} W` : '—'],
    ['Potência máx.', `${Math.round(s.maxPower)} W`],
    ['Altimetria', `${Math.round(s.ascent)} m`],
    ['Cadência média', `${Math.round(s.avgCadence)} rpm`],
    ['FC média', s.avgHr ? `${Math.round(s.avgHr)} bpm` : '—'],
    ['Energia', `${Math.round(s.kj)} kJ ≈ ${Math.round(s.kj)} kcal`],
  ];
  $('sum-stats').innerHTML = '';
  for (const [k, v] of items) {
    const d = document.createElement('div');
    d.innerHTML = `<b></b><small></small>`;
    d.querySelector('b')!.textContent = v;
    d.querySelector('small')!.textContent = k;
    $('sum-stats').appendChild(d);
  }
  const up = $<HTMLButtonElement>('btn-strava-up');
  up.disabled = false;
  up.textContent = stravaConnected() || !stravaConfigured() ? 'Enviar ao Strava' : 'Conectar e enviar ao Strava';
  $('sum-strava').textContent = '';
  show('summary');
}

$('btn-end').onclick = () => { if (confirm('Encerrar o pedal?')) finishRide(false); };
$('btn-pause').onclick = () => {
  if (!ride) return;
  ride.paused = !ride.paused;
  $('btn-pause').textContent = ride.paused ? '▶' : '⏸';
  toast(ride.paused ? 'Pausado' : 'Bora!');
};
$('btn-home').onclick = () => { ride = null; world3d?.dispose(); world3d = null; show('home'); };
$('btn-tcx').onclick = () => {
  if (!ride) return;
  const xml = ride.rec.toTcx(ride.route.name);
  if (!xml) { alert('Nada gravado ainda.'); return; }
  const a = document.createElement('a');
  a.href = URL.createObjectURL(new Blob([xml], { type: 'application/vnd.garmin.tcx+xml' }));
  a.download = `pedala-brasil-${ride.route.id}-${new Date().toISOString().slice(0, 16).replace(/[:T]/g, '-')}.tcx`;
  a.click();
  setTimeout(() => URL.revokeObjectURL(a.href), 5000);
};

// ---------- Strava ----------
function setLinkStatus(el: HTMLElement, msg: string, url?: string) {
  el.textContent = msg;
  if (url) {
    const a = document.createElement('a');
    a.href = url; a.target = '_blank'; a.rel = 'noopener'; a.textContent = ' Ver no Strava ↗';
    el.appendChild(a);
  }
}

function updateStravaUI() {
  const btn = $<HTMLButtonElement>('btn-strava');
  if (!stravaConfigured()) {
    $('strava-status').textContent = 'Envio automático ainda não configurado neste site';
    btn.disabled = true;
    return;
  }
  const on = stravaConnected();
  const who = stravaAthleteName();
  $('strava-status').textContent = on ? `Conectado${who ? ` como ${who}` : ''}` : 'Desconectado';
  btn.textContent = on ? 'Desconectar' : 'Conectar';
}

$('btn-strava').onclick = async () => {
  if (stravaConnected()) {
    if (!confirm('Desconectar o Pedala Brasil da sua conta do Strava?')) return;
    await disconnectStrava();
    updateStravaUI();
    return;
  }
  connectStrava();
};

function rideUpload(): PendingUpload | null {
  if (!ride) return null;
  const tcx = ride.rec.toTcx(ride.route.name);
  if (!tcx) return null;
  const s = ride.rec.summary();
  const description = [
    `${ride.route.name} — ${ride.route.place}`,
    `${(s.distance / 1000).toFixed(1)} km • ↑${Math.round(s.ascent)} m • ${Math.round(s.avgPower)} W médios${s.np ? ` • NP ${Math.round(s.np)} W` : ''}`,
    'Pedalado no rolo com o Pedala Brasil 🇧🇷',
  ].join('\n');
  return { tcx, name: `${ride.route.name} — Pedala Brasil`, description };
}

async function sendToStrava(p: PendingUpload, status: HTMLElement, btn?: HTMLButtonElement) {
  if (btn) btn.disabled = true;
  try {
    const res = await uploadToStrava(p, (m) => setLinkStatus(status, m));
    setLinkStatus(status, res.duplicate ? 'Esta atividade já estava no Strava.' : res.activityId ? '✅ Enviada ao Strava!' : 'Enviada; o Strava ainda está processando.', res.url);
    if (btn) btn.textContent = 'Enviado ✓';
  } catch (e) {
    setLinkStatus(status, `❌ ${(e as Error).message}`);
    if (btn) btn.disabled = false;
    updateStravaUI();
  }
}

$('btn-strava-up').onclick = () => {
  const p = rideUpload();
  if (!p) { alert('Nada gravado ainda.'); return; }
  if (!stravaConfigured()) { alert('O envio direto ainda não foi configurado neste site. Use "Baixar .TCX" e envie em strava.com/upload/select.'); return; }
  // sem conexão: vai ao Strava autorizar; a atividade fica guardada e é enviada na volta
  if (!stravaConnected()) { connectStrava(p); return; }
  sendToStrava(p, $('sum-strava'), $<HTMLButtonElement>('btn-strava-up'));
};

updateStravaUI();
handleStravaRedirect().then((res) => {
  if (!res) return;
  updateStravaUI();
  if (!res.ok) { setLinkStatus($('strava-status'), `❌ ${res.error}`); return; }
  toast('Strava conectado!');
  const pending = takePendingUpload();
  if (pending) sendToStrava(pending, $('strava-status'));
});

const vSlider = $<HTMLInputElement>('v-slider');
const setVirtual = (w: number) => {
  if (!ride?.virtual) return;
  ride.virtual.power = Math.max(0, Math.min(1500, w));
  vSlider.value = String(ride.virtual.power);
  $('v-power').textContent = String(ride.virtual.power);
};
vSlider.oninput = () => setVirtual(+vSlider.value);
window.addEventListener('keydown', (e) => {
  if (!ride || ride.finished) return;
  if (e.key === 'ArrowUp') { setVirtual((ride.virtual?.power ?? 0) + 10); e.preventDefault(); }
  if (e.key === 'ArrowDown') { setVirtual((ride.virtual?.power ?? 0) - 10); e.preventDefault(); }
  if (e.key === ' ') { $('btn-pause').click(); e.preventDefault(); }
});

function resize() {
  const dpr = Math.min(window.devicePixelRatio || 1, 2);
  scene.width = Math.round(scene.clientWidth * dpr);
  scene.height = Math.round(scene.clientHeight * dpr);
  prof.width = Math.round(prof.clientWidth * dpr);
  prof.height = Math.round(prof.clientHeight * dpr);
  miniCanvas.width = Math.round(miniCanvas.clientWidth * dpr);
  miniCanvas.height = Math.round(miniCanvas.clientHeight * dpr);
  world3d?.resize();
}
window.addEventListener('resize', resize);

bindSettings();
renderRouteList();
requestAnimationFrame(frame);

if ('serviceWorker' in navigator && import.meta.env.PROD) navigator.serviceWorker.register(`${import.meta.env.BASE_URL}sw.js`).catch(() => undefined);

// acesso para depuração pelo console: pedala.ride
(window as any).pedala = { get ride() { return ride; } };
