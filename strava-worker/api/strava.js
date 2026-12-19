// Adaptador para a Vercel: repassa as requisições ao mesmo código do worker.js.
// O vercel.json manda todos os caminhos para cá, com o caminho original em ?path=.
import worker from '../worker.js';

async function handler(request) {
  const url = new URL(request.url);
  const path = url.searchParams.get('path') ?? url.pathname;
  const method = request.method;
  const req = new Request(new URL(path, url.origin), {
    method,
    headers: request.headers,
    body: method === 'GET' || method === 'HEAD' || method === 'OPTIONS' ? undefined : await request.arrayBuffer(),
  });
  return worker.fetch(req, process.env);
}

export { handler as GET, handler as POST, handler as PUT, handler as OPTIONS };
