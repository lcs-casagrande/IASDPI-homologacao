const portalOrigin = 'https://local.iasdparadainglesa.com.br'
const headers = {
  'Access-Control-Allow-Origin': portalOrigin,
  'Access-Control-Allow-Methods': 'POST, OPTIONS',
  'Access-Control-Allow-Headers': 'content-type',
  'Cache-Control': 'no-store',
  'Content-Type': 'application/json',
}
const maxBodyBytes = 8192

export function cleanNickname(value: unknown) {
  if (typeof value !== 'string') return null
  const nickname = value.normalize('NFC').trim().replace(/\s+/gu, ' ')
  if (!/^[\p{L}\p{N}][\p{L}\p{M}\p{N} _.-]{1,39}$/u.test(nickname)) return null
  const key = nickname.normalize('NFKD').replace(/\p{M}+/gu, '').toLowerCase()
  return { nickname, key }
}

export function readProgress(value: unknown) {
  if (!value || typeof value !== 'object' || Array.isArray(value)) return null
  const entries = Object.entries(value)
  if (entries.length > 45) return null
  const progress = []
  for (const [key, item] of entries) {
    const position = /^(1[0-5]|[1-9]):([0-2])$/.exec(key)
    if (!position || !item || !Number.isInteger(item.best) || item.best < 1 || item.best > 3 ||
        !Number.isInteger(item.plays) || item.plays < 1 || item.plays > 2147483647) return null
    if (item.bestScore != null && (!Number.isInteger(item.bestScore) || item.bestScore < 100 || item.bestScore > 1100)) return null
    progress.push({ stage: Number(position[1]), challenge: Number(position[2]) + 1,
      stars: item.best, plays: item.plays, score: item.bestScore ?? null })
  }
  return progress
}

const reply = (data: unknown, status = 200) => new Response(JSON.stringify(data), { headers, status })

Deno.serve(async request => {
  if (request.headers.get('origin') !== portalOrigin) return reply({ error: 'origin' }, 403)
  if (request.method === 'OPTIONS') return new Response(null, { headers, status: 204 })
  if (request.method !== 'POST') return reply({ error: 'method' }, 405)
  let payload
  try {
    const reader = request.body?.getReader()
    if (!reader) return reply({ error: 'bad_request' }, 400)
    const decoder = new TextDecoder()
    let body = ''
    let bytes = 0
    while (true) {
      const { done, value } = await reader.read()
      if (done) break
      bytes += value.byteLength
      if (bytes > maxBodyBytes) {
        await reader.cancel()
        return reply({ error: 'bad_request' }, 413)
      }
      body += decoder.decode(value, { stream: true })
    }
    payload = JSON.parse(body + decoder.decode())
  } catch {
    return reply({ error: 'bad_request' }, 400)
  }
  if (!payload || typeof payload.token !== 'string' || !/^[a-f0-9]{64}$/.test(payload.token)) return reply({ error: 'bad_request' }, 400)
  const name = payload.nickname == null ? null : cleanNickname(payload.nickname)
  if (payload.nickname != null && !name) return reply({ error: 'bad_nickname' }, 400)
  const progress = readProgress(payload.progress)
  if (!progress) return reply({ error: 'bad_progress' }, 400)

  // Possession of the random browser token is required to read or update a profile.
  const hash = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(payload.token))
  const deviceHash = Array.from(new Uint8Array(hash), byte => byte.toString(16).padStart(2, '0')).join('')
  try {
    const key = Deno.env.get('SUPABASE_SERVICE_ROLE_KEY')!
    const result = await fetch(`${Deno.env.get('SUPABASE_URL')}/rest/v1/rpc/bem_journey_sync`, {
      method: 'POST',
      headers: { apikey: key, Authorization: `Bearer ${key}`, 'Content-Type': 'application/json' },
      body: JSON.stringify({ p_device_hash: deviceHash, p_nickname: name?.nickname ?? null, p_nickname_key: name?.key ?? null, p_progress: progress }),
    })
    if (!result.ok) {
      console.error('Journey database status', result.status)
      return reply({ error: 'unavailable' }, 503)
    }
    const data = await result.json()
    return reply(data, data.error === 'nickname_taken' ? 409 : data.error === 'missing_profile' ? 404 : 200)
  } catch {
    return reply({ error: 'unavailable' }, 503)
  }
})
