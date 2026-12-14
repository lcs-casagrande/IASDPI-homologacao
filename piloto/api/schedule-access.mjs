import { createHmac, scrypt, timingSafeEqual } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { promisify } from 'node:util';

const derive = promisify(scrypt);
const source = readFileSync(new URL('../config.js', import.meta.url), 'utf8');
const config = JSON.parse(source.slice(source.indexOf('{'), source.lastIndexOf('}') + 1));
const cookieName = '__Host-iasdpi-schedules';
const sessionDuration = 8 * 60 * 60;
const rememberedDuration = 30 * 24 * 60 * 60;
const attempts = new Map();

function matches(a, b) {
  return a.length === b.length && timingSafeEqual(Buffer.from(a), Buffer.from(b));
}
function signature(secret, expires) {
  return createHmac('sha256', secret).update('schedule-consultation:' + expires).digest('base64url');
}
function activeSession(req, secret) {
  const token = (req.headers.cookie || '').split(';').map(value => value.trim())
    .find(value => value.startsWith(cookieName + '='))?.slice(cookieName.length + 1) || '';
  const match = /^(\d{10})\.([\w-]{43})$/.exec(token);
  const now = Math.floor(Date.now() / 1000);
  return Boolean(match && Number(match[1]) > now && Number(match[1]) <= now + rememberedDuration
    && matches(signature(secret, match[1]), match[2]));
}
function setSession(res, secret, remember = false) {
  const expires = Math.floor(Date.now() / 1000) + (remember ? rememberedDuration : sessionDuration);
  const token = secret ? expires + '.' + signature(secret, expires) : '';
  const maxAge = !secret ? '; Max-Age=0' : remember ? '; Max-Age=' + rememberedDuration : '';
  res.setHeader('Set-Cookie', cookieName + '=' + token + '; Path=/; HttpOnly; Secure; SameSite=Strict' + maxAge);
}
function allowAttempt(req) {
  const now = Date.now();
  for (const [ip, window] of attempts) if (window.until <= now) attempts.delete(ip);
  const ip = (req.headers['x-vercel-forwarded-for'] || req.socket?.remoteAddress || '').split(',')[0].trim();
  const window = attempts.get(ip) || { count: 0, until: now + 15 * 60 * 1000 };
  if (window.count >= 8 || (!attempts.has(ip) && attempts.size >= 2000)) return false;
  window.count += 1;
  attempts.set(ip, window);
  return true;
}

export default async function handler(req, res) {
  res.setHeader('Cache-Control', 'private, no-store');
  res.setHeader('X-Content-Type-Options', 'nosniff');
  const secret = process.env.IASDPI_SCHEDULE_CAPABILITY || '';
  const verifier = /^([a-f0-9]{32}):([a-f0-9]{64})$/.exec(process.env.IASDPI_SCHEDULE_PASSWORD_VERIFIER || '');
  const available = Boolean(/^[\w-]{43}$/.test(secret) && verifier);
  const { searchParams } = new URL(req.url, 'https://schedule.invalid');
  const month = searchParams.get('month');
  const authenticated = available && activeSession(req, secret);
  if (req.method === 'GET' && month === null) return res.status(200).json({ available, authenticated });
  if (!['GET', 'POST', 'DELETE'].includes(req.method)) {
    res.setHeader('Allow', 'GET, POST, DELETE');
    return res.status(405).end();
  }
  if (!available) return res.status(503).json({ error: 'Consulta de escalas indisponível.' });
  if (req.method !== 'GET' && req.headers.origin !== 'https://' + req.headers.host) return res.status(403).end();
  if (req.method === 'DELETE') {
    setSession(res, '');
    return res.status(204).end();
  }
  if (req.method === 'POST') {
    if (!/^application\/json(?:;|$)/i.test(req.headers['content-type'] || '')) return res.status(415).end();
    if (!allowAttempt(req)) return res.status(429).json({ error: 'Muitas tentativas. Aguarde antes de tentar novamente.' });
    const { login, password, remember } = req.body || {};
    if (typeof login !== 'string' || login.length > 64 || typeof password !== 'string' || password.length > 128) return res.status(400).end();
    const digest = Buffer.from(await derive(password, Buffer.from(verifier[1], 'hex'), 32)).toString('hex');
    if (!matches(digest, verifier[2]) || login.trim().toLowerCase() !== 'escala') {
      return res.status(401).json({ error: 'Login ou senha inválidos.' });
    }
    setSession(res, secret, remember === true);
    return res.status(200).json({ authenticated: true });
  }
  if (!authenticated) return res.status(401).end();
  if (!/^\d{4}-(0[1-9]|1[0-2])$/.test(month) || Number(month.slice(0, 4)) < 1000 || Number(month.slice(0, 4)) > 9998) {
    return res.status(400).end();
  }
  try {
    const response = await fetch(config.supabaseUrl + '/rest/v1/rpc/iasdpi_pilot_schedule_consultation', {
      method: 'POST',
      headers: { apikey: config.supabasePublishableKey, 'Content-Type': 'application/json', 'x-iasdpi-church': 'IASD_PI' },
      body: JSON.stringify({ p_month: month + '-01', p_key: secret }),
      signal: AbortSignal.timeout(8000)
    });
    if (!response.ok) throw new Error('Consulta indisponível.');
    const rows = await response.json();
    if (!Array.isArray(rows)) throw new Error('Resposta inválida.');
    return res.status(200).json(rows);
  } catch {
    return res.status(503).json({ error: 'Não foi possível carregar as escalas.' });
  }
}
