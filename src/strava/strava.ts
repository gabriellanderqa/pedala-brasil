// Envio de atividades ao Strava (OAuth + upload de TCX), via o worker em strava-worker/.

/** Número do app em strava.com/settings/api (é público, pode ficar no código). */
const CLIENT_ID: string = import.meta.env.VITE_STRAVA_CLIENT_ID || '273338';
/** Endereço do worker que guarda o segredo do app, ex.: https://pedala-brasil-strava.<conta>.workers.dev */
const PROXY: string = (import.meta.env.VITE_STRAVA_PROXY || 'https://pedala-brasil-strava.vercel.app').replace(/\/$/, '');

const TOKENS_KEY = 'pedala.strava';
const PENDING_KEY = 'pedala.strava.pending';
const STATE_KEY = 'pedala.strava.state';

interface Tokens {
  access_token: string;
  refresh_token: string;
  expires_at: number; // epoch s
  athlete?: { id: number; firstname?: string; lastname?: string };
}

export interface PendingUpload { tcx: string; name: string; description: string }
export interface UploadResult { activityId?: number; url: string; duplicate?: boolean }

const store = {
  get<T>(k: string, s: Storage = localStorage): T | null {
    try { return JSON.parse(s.getItem(k) ?? 'null') as T; } catch { return null; }
  },
  set(k: string, v: unknown, s: Storage = localStorage) {
    try { if (v === null) s.removeItem(k); else s.setItem(k, JSON.stringify(v)); } catch { /* sem storage */ }
  },
};

export const stravaConfigured = () => Boolean(CLIENT_ID && PROXY);
export const stravaConnected = () => Boolean(store.get<Tokens>(TOKENS_KEY));
export const stravaAthleteName = () => store.get<Tokens>(TOKENS_KEY)?.athlete?.firstname ?? '';

const redirectUri = () => new URL(import.meta.env.BASE_URL, location.origin).href;

/**
 * Leva o usuário à página de autorização do Strava. Se houver uma atividade a enviar,
 * ela fica guardada e é enviada assim que ele voltar.
 */
export function connectStrava(pending?: PendingUpload) {
  if (!stravaConfigured()) throw new Error('Envio ao Strava ainda não configurado neste site.');
  if (pending) store.set(PENDING_KEY, pending);
  const state = Math.random().toString(36).slice(2) + Date.now().toString(36);
  store.set(STATE_KEY, state, sessionStorage);
  const q = new URLSearchParams({
    client_id: CLIENT_ID,
    redirect_uri: redirectUri(),
    response_type: 'code',
    approval_prompt: 'auto',
    // inclui as permissões de leitura para não reduzir o acesso de outro projeto que use o mesmo app do Strava
    scope: 'read,activity:read_all,profile:read_all,activity:write',
    state,
  });
  location.assign(`https://www.strava.com/oauth/authorize?${q}`);
}

async function call<T>(path: string, init: RequestInit = {}): Promise<T> {
  let r: Response;
  try { r = await fetch(`${PROXY}${path}`, init); }
  catch { throw new Error('Sem conexão com o Strava. Verifique a internet.'); }
  const body = await r.json().catch(() => ({}));
  if (!r.ok) {
    if (r.status === 401) store.set(TOKENS_KEY, null);
    const detail = Array.isArray(body.errors) && body.errors.length ? ` (${body.errors.map((e: { field?: string; code?: string }) => `${e.field ?? ''} ${e.code ?? ''}`.trim()).join(', ')})` : '';
    throw new Error(r.status === 401 ? 'Autorização do Strava expirou. Conecte de novo.' : `${body.message ?? `Erro ${r.status} do Strava`}${detail}`);
  }
  return body as T;
}

/**
 * Trata a volta da página do Strava (?code=…&state=…). Retorna null se a página não
 * veio de lá, ou o resultado da conexão.
 */
export async function handleStravaRedirect(): Promise<{ ok: boolean; error?: string } | null> {
  const url = new URL(location.href);
  const code = url.searchParams.get('code');
  const error = url.searchParams.get('error');
  const state = url.searchParams.get('state');
  const scope = url.searchParams.get('scope') ?? '';
  if (!code && !error) return null;
  for (const k of ['code', 'error', 'state', 'scope']) url.searchParams.delete(k);
  history.replaceState(null, '', url.href);

  const expected = store.get<string>(STATE_KEY, sessionStorage);
  store.set(STATE_KEY, null, sessionStorage);
  if (error) { store.set(PENDING_KEY, null); return { ok: false, error: 'Autorização cancelada no Strava.' }; }
  if (!expected || state !== expected) return { ok: false, error: 'Resposta do Strava inválida. Tente conectar de novo.' };
  if (!scope.split(',').includes('activity:write')) {
    store.set(PENDING_KEY, null);
    return { ok: false, error: 'Para enviar os pedais, deixe marcada a permissão de enviar atividades no Strava.' };
  }
  try {
    const t = await call<Tokens>('/token', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ code }) });
    store.set(TOKENS_KEY, t);
    return { ok: true };
  } catch (e) {
    return { ok: false, error: (e as Error).message };
  }
}

/** Atividade que ficou esperando a autorização, se houver (e a remove da fila). */
export function takePendingUpload(): PendingUpload | null {
  const p = store.get<PendingUpload>(PENDING_KEY);
  store.set(PENDING_KEY, null);
  return p;
}

async function accessToken(): Promise<string> {
  const t = store.get<Tokens>(TOKENS_KEY);
  if (!t) throw new Error('Strava não conectado.');
  if (t.expires_at - 300 > Date.now() / 1000) return t.access_token;
  const n = await call<Tokens>('/token', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ refresh_token: t.refresh_token }) });
  store.set(TOKENS_KEY, { ...n, athlete: n.athlete ?? t.athlete });
  return n.access_token;
}

interface UploadStatus { id: number; error: string | null; status: string; activity_id: number | null }

/** Envia o TCX, espera o Strava processar e marca a atividade como pedal virtual. */
export async function uploadToStrava(p: PendingUpload, onStatus: (msg: string) => void = () => undefined): Promise<UploadResult> {
  const auth = { Authorization: `Bearer ${await accessToken()}` };
  const form = new FormData();
  form.append('file', new Blob([p.tcx], { type: 'application/vnd.garmin.tcx+xml' }), 'pedala-brasil.tcx');
  form.append('data_type', 'tcx');
  form.append('name', p.name);
  form.append('description', p.description);
  form.append('trainer', '1');
  onStatus('Enviando ao Strava…');
  let up = await call<UploadStatus>('/api/v3/uploads', { method: 'POST', headers: auth, body: form });

  // o Strava processa o arquivo em segundo plano; consulta até virar atividade
  const t0 = Date.now();
  while (!up.activity_id && !up.error && Date.now() - t0 < 90_000) {
    onStatus('Strava processando a atividade…');
    await new Promise((r) => setTimeout(r, 2000));
    up = await call<UploadStatus>(`/api/v3/uploads/${up.id}`, { headers: auth });
  }
  if (up.error) {
    const m = /duplicate of .*?(\d+)/i.exec(up.error);
    if (m) return { activityId: Number(m[1]), url: `https://www.strava.com/activities/${m[1]}`, duplicate: true };
    throw new Error(`O Strava recusou o arquivo: ${up.error.replace(/<[^>]+>/g, '')}`);
  }
  if (!up.activity_id) return { url: 'https://www.strava.com/athlete/training' }; // ainda processando; aparece em instantes

  // TCX de ciclismo entra como "Pedal"; troca para "Pedal virtual" (não conta recordes de segmentos)
  await call(`/api/v3/activities/${up.activity_id}`, {
    method: 'PUT',
    headers: { ...auth, 'Content-Type': 'application/json' },
    body: JSON.stringify({ sport_type: 'VirtualRide', trainer: true }),
  }).catch(() => undefined);
  return { activityId: up.activity_id, url: `https://www.strava.com/activities/${up.activity_id}` };
}

/** Desconecta o app da conta do Strava. */
export async function disconnectStrava() {
  const t = store.get<Tokens>(TOKENS_KEY);
  store.set(TOKENS_KEY, null);
  if (t) await fetch(`${PROXY}/deauthorize`, { method: 'POST', headers: { Authorization: `Bearer ${t.access_token}` } }).catch(() => undefined);
}
