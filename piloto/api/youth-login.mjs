import { readFileSync } from 'node:fs';

const source = readFileSync(new URL('../config.js', import.meta.url), 'utf8');
const config = JSON.parse(source.slice(source.indexOf('{'), source.lastIndexOf('}') + 1));

export default async function handler(req, res) {
  res.setHeader('Cache-Control', 'private, no-store');
  if (req.method !== 'POST') {
    res.setHeader('Allow', 'POST');
    return res.status(405).end();
  }
  if (!req.headers.host || req.headers.origin !== 'https://' + req.headers.host) return res.status(403).end();
  if (!/^application\/json(?:;|$)/i.test(req.headers['content-type'] || '')) return res.status(415).end();

  const { login, password } = req.body || {};
  const invalid = () => res.status(401).json({ error: 'Confira o usuário e a senha.' });
  if (typeof login !== 'string' || login.trim().toLowerCase() !== 'jovens'
      || typeof password !== 'string' || !password || password.length > 1024) return invalid();

  const email = process.env.IASDPI_YOUTH_AUTH_EMAIL;
  if (!email) return res.status(503).json({ error: 'A conta Jovens ainda não está disponível.' });
  try {
    const response = await fetch(new URL('/auth/v1/token?grant_type=password', config.supabaseUrl), {
      method: 'POST',
      headers: { apikey: config.supabasePublishableKey, 'Content-Type': 'application/json' },
      body: JSON.stringify({ email, password }),
      redirect: 'error',
      signal: AbortSignal.timeout(8000)
    });
    if (response.status === 429) return res.status(429).json({ error: 'Muitas tentativas. Aguarde e tente novamente.' });
    if (response.status === 400 || response.status === 401) return invalid();
    if (!response.ok) throw Error('Auth indisponível');
    const { access_token, refresh_token } = await response.json();
    if (typeof access_token !== 'string' || !access_token || typeof refresh_token !== 'string' || !refresh_token) throw Error('Sessão inválida');
    return res.status(200).json({ access_token, refresh_token });
  } catch {
    return res.status(503).json({ error: 'Não foi possível conectar. Tente novamente mais tarde.' });
  }
}
