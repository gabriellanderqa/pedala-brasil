// Pedala Brasil — intermediário para a API do Strava (roda na Vercel via api/strava.js,
// ou direto no Cloudflare Workers).
//
// O Strava exige o "client secret" para trocar o código de autorização por tokens, e ele
// não pode ficar no site (qualquer um veria). Este worker guarda o segredo e repassa ao
// Strava só as chamadas que o app usa.
//
// Variáveis do worker:
//   STRAVA_CLIENT_ID      número do app em strava.com/settings/api
//   STRAVA_CLIENT_SECRET  segredo do app (cadastrar como "Secret", criptografado)
//   ALLOWED_ORIGINS       sites que podem usar o worker, separados por vírgula,
//                         ex.: https://gabriellanderqa.github.io,http://localhost:5173

const STRAVA = 'https://www.strava.com';
// chamadas da API que o app pode fazer (envio de atividade e ajuste do tipo)
const API_PATHS = /^\/api\/v3\/(uploads|uploads\/\d+|activities\/\d+|athlete)$/;

export default {
  async fetch(req, env) {
    const origin = req.headers.get('Origin') ?? '';
    const allowed = (env.ALLOWED_ORIGINS ?? '').split(',').map((s) => s.trim()).filter(Boolean);
    const ok = allowed.includes(origin);
    const cors = {
      'Access-Control-Allow-Origin': ok ? origin : 'null',
      'Access-Control-Allow-Methods': 'GET, POST, PUT, OPTIONS',
      'Access-Control-Allow-Headers': 'Authorization, Content-Type',
      'Access-Control-Max-Age': '86400',
      Vary: 'Origin',
    };
    const json = (body, status = 200) =>
      new Response(JSON.stringify(body), { status, headers: { ...cors, 'Content-Type': 'application/json' } });

    if (req.method === 'OPTIONS') return new Response(null, { status: ok ? 204 : 403, headers: cors });
    if (!ok) return json({ message: 'Origem não permitida. Confira ALLOWED_ORIGINS no worker.' }, 403);
    const { pathname } = new URL(req.url);

    // troca do código de autorização (ou do refresh token) por tokens de acesso
    if (pathname === '/token' && req.method === 'POST') {
      const body = await req.json().catch(() => ({}));
      const form = new URLSearchParams({ client_id: env.STRAVA_CLIENT_ID, client_secret: env.STRAVA_CLIENT_SECRET });
      if (typeof body.code === 'string') { form.set('grant_type', 'authorization_code'); form.set('code', body.code); }
      else if (typeof body.refresh_token === 'string') { form.set('grant_type', 'refresh_token'); form.set('refresh_token', body.refresh_token); }
      else return json({ message: 'Informe code ou refresh_token.' }, 400);
      const r = await fetch(`${STRAVA}/oauth/token`, { method: 'POST', body: form });
      const t = await r.json().catch(() => ({}));
      if (!r.ok) return json({ message: t.message ?? 'Falha ao obter token do Strava.', errors: t.errors }, r.status);
      const a = t.athlete;
      return json({
        access_token: t.access_token,
        refresh_token: t.refresh_token,
        expires_at: t.expires_at,
        athlete: a ? { id: a.id, firstname: a.firstname, lastname: a.lastname } : undefined,
      });
    }

    // desconectar o app da conta do Strava
    if (pathname === '/deauthorize' && req.method === 'POST') {
      const r = await fetch(`${STRAVA}/oauth/deauthorize`, { method: 'POST', headers: { Authorization: req.headers.get('Authorization') ?? '' } });
      return json(await r.json().catch(() => ({})), r.status);
    }

    // repasse das chamadas permitidas da API, com o token do próprio usuário
    if (API_PATHS.test(pathname) && ['GET', 'POST', 'PUT'].includes(req.method)) {
      const headers = { Authorization: req.headers.get('Authorization') ?? '' };
      const ct = req.headers.get('Content-Type');
      if (ct) headers['Content-Type'] = ct;
      const r = await fetch(`${STRAVA}${pathname}`, {
        method: req.method,
        headers,
        body: req.method === 'GET' ? undefined : await req.arrayBuffer(),
      });
      return new Response(r.body, { status: r.status, headers: { ...cors, 'Content-Type': r.headers.get('Content-Type') ?? 'application/json' } });
    }

    return json({ message: 'Não encontrado.' }, 404);
  },
};
