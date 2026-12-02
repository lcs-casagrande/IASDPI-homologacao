import { readFileSync } from 'node:fs';
import { createHash } from 'node:crypto';

const configSource = readFileSync(new URL('../config.js', import.meta.url), 'utf8');
const config = JSON.parse(configSource.slice(configSource.indexOf('{'), configSource.lastIndexOf('}') + 1));
const zone = 'America/Sao_Paulo';
const church = 'IASD_PI';
const scopeCodes = ['local', 'distrito', 'apl', 'ucb', 'dsa'];
const kinds = ['weekly', 'monthly'];
const dateTimeFormat = new Intl.DateTimeFormat('sv-SE', {
  timeZone: zone, year: 'numeric', month: '2-digit', day: '2-digit',
  hour: '2-digit', minute: '2-digit', second: '2-digit', hourCycle: 'h23'
});
const localDateTime = date => dateTimeFormat.format(date).replace(' ', 'T');
const currentYear = date => Number(localDateTime(date).slice(0, 4));
const shortId = name => createHash('sha256').update(name).digest('hex').slice(0, 20);
const validDate = value => typeof value === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(value)
  && !Number.isNaN(Date.parse(value)) && new Date(value).toISOString().slice(0, 10) === value;
const dateValue = value => value.replaceAll('-', '');
const addDay = value => new Date(Date.parse(value) + 86400000).toISOString().slice(0, 10);
const utcValue = value => new Date(value).toISOString().replace(/[-:]/g, '').replace(/\.\d{3}Z$/, 'Z');

function utcFromLocal(date, time) {
  const target = Date.parse(date + 'T' + (time.length === 5 ? time + ':00' : time.slice(0, 8)) + 'Z');
  let stamp = target;
  for (let i = 0; i < 3; i++) stamp += target - Date.parse(localDateTime(new Date(stamp)) + 'Z');
  return utcValue(stamp);
}
const validTime = value => typeof value === 'string' && /^(?:[01]\d|2[0-3]):[0-5]\d(?::[0-5]\d(?:\.\d+)?)?$/.test(value);

function readSelection(params) {
  const allowed = ['format', 'full', 'scope', 'department', 'elder', 'person', 'period'];
  for (const key of params.keys()) {
    if (!allowed.includes(key) || params.getAll(key).length !== 1) throw new Error('Filtro inválido.');
  }
  const readList = (key, pattern, max) => {
    const values = params.has(key) ? params.get(key).split(',') : [];
    if (values.length > max || values.some(value => !pattern.test(value))) throw new Error('Filtro inválido.');
    return new Set(values);
  };
  const format = params.get('format') ?? 'ics';
  const period = params.get('period') ?? 'all';
  const full = params.get('full');
  if (!['options', 'ics'].includes(format) || !['all', 'current', 'next'].includes(period)
    || (full !== null && full !== '1')) throw new Error('Filtro inválido.');
  return {
    format, period, full: full === '1' || [...params.keys()].every(key => key === 'period' || key === 'format'),
    scopes: readList('scope', /^(local|distrito|apl|ucb|dsa)$/, scopeCodes.length),
    departments: readList('department', /^(all|[a-f0-9]{20})$/, 50),
    elders: readList('elder', /^(weekly|monthly)$/, kinds.length),
    people: readList('person', /^[a-f0-9]{20}$/, 50)
  };
}

async function rpc(name, body) {
  const response = await fetch(config.supabaseUrl + '/rest/v1/rpc/iasdpi_pilot_' + name, {
    method: 'POST', headers: {
      apikey: config.supabasePublishableKey, 'Content-Type': 'application/json', 'x-iasdpi-church': church
    }, body: JSON.stringify(body), signal: AbortSignal.timeout(7500)
  });
  if (!response.ok) {
    const error = new Error('Consulta pública indisponível.');
    error.status = response.status;
    throw error;
  }
  return response.json();
}

const publicEvent = row => row && row.status === 'published' && row.is_restricted === false
  && ['approved', 'not_required', undefined].includes(row.approval_status)
  && typeof row.id === 'string' && row.id && typeof row.title === 'string' && row.title.trim()
  && validDate(row.date) && validDate(row.end_date) && row.date <= row.end_date;
const publicElder = row => row && row.department === 'Ancionato' && kinds.includes(row.kind)
  && row.origin === 'Escala publicada no sistema' && typeof row.id === 'string' && row.id
  && validDate(row.date) && validDate(row.startDate) && validDate(row.endDate) && row.startDate <= row.endDate;
const namesFromEvent = (row, departments) => [
  row.department_name, departments.get(row.department_id), departments.get(row.organizer_department_id)
].filter(name => typeof name === 'string' && name.trim());

const monthCache = new Map();
function monthly(name, month) {
  const key = name + month, cached = monthCache.get(key);
  if (cached && cached.until > Date.now()) return cached.data;
  const data = rpc(name, { p_month: month }).catch(error => {
    if (monthCache.get(key)?.data === data) monthCache.delete(key);
    throw error;
  });
  monthCache.set(key, { data, until: Date.now() + 60000 });
  for (const [entry, value] of monthCache) if (value.until <= Date.now()) monthCache.delete(entry);
  return data;
}

async function loadRecords(selection, now) {
  const year = currentYear(now), configured = config.publishedElderYears?.[church] ?? [];
  const needsMetadata = selection.format === 'options' || selection.period === 'all' || selection.departments.size;
  const metadata = needsMetadata ? await monthly('calendar_subscription_metadata', undefined).catch(error => {
    if (error.status === 404) return null;
    throw error;
  }) : null;
  if (metadata && (!Array.isArray(metadata.departments) || !Array.isArray(metadata.years)
    || metadata.years.some(value => !Number.isInteger(value) || value < 1000 || value > 9998))) {
    throw new Error('Metadados públicos inválidos.');
  }
  const departments = new Map(metadata?.departments.map(row => [row.id, row.name]) ?? []);
  const first = Math.min(year, ...configured), last = Math.max(year + 1, ...configured);
  const years = selection.period === 'all'
    ? metadata?.years ?? Array.from({ length: last - first + 1 }, (_, i) => first + i)
    : [year + Number(selection.period === 'next')];
  const getEvents = selection.format === 'options' ? !metadata : selection.full || selection.scopes.size || selection.departments.size;
  const getElders = selection.full || selection.format === 'options' || selection.elders.size;
  const requests = [];
  for (const y of years) for (let m = 1; m <= 12; m++) {
    const month = y + '-' + String(m).padStart(2, '0') + '-01';
    if (getEvents) requests.push(['events_published', month]);
    if (getElders) requests.push(['schedule_published', month]);
  }
  const events = new Map(), elders = new Map();
  const registryRequest = selection.format === 'options' && !metadata ? monthly('registry_public', undefined) : Promise.resolve(null);
  const dataRequest = async () => {
    let cursor = 0;
    await Promise.all(Array.from({ length: Math.min(requests.length, 12) }, async () => {
      while (cursor < requests.length) {
        const [name, month] = requests[cursor++];
        const data = await monthly(name, month);
        const isEvent = name === 'events_published';
        const rows = isEvent ? data?.events : data;
        if (!Array.isArray(rows)) throw new Error('Resposta pública inválida.');
        const byId = isEvent ? events : elders;
        for (const row of rows) {
          if (!(isEvent ? publicEvent(row) : publicElder(row))) continue;
          if (!byId.has(row.id) || Number(row.version ?? 0) > Number(byId.get(row.id).version ?? 0)) byId.set(row.id, row);
        }
      }
    }));
  };
  const [registry] = await Promise.all([registryRequest, dataRequest()]);
  const ordered = entries => [...entries.values()].sort((a, b) => a.date.localeCompare(b.date) || a.id.localeCompare(b.id));
  return { events: ordered(events), elders: ordered(elders), registry, departments, metadataAvailable: Boolean(metadata) };
}

const optionNames = names => [...new Set(names.filter(name => typeof name === 'string' && name.trim()))]
  .sort((a, b) => a.localeCompare(b, 'pt-BR')).map(name => ({ id: shortId(name), name }));

function escapeText(value) {
  return String(value).replace(/[\u0000-\u0008\u000b-\u000c\u000e-\u001f\u007f]/g, '')
    .replaceAll('\\', '\\\\').replace(/\r\n|\n|\r/g, '\\n').replaceAll(',', '\\,').replaceAll(';', '\\;');
}

function fold(line) {
  let folded = '', bytes = 0;
  for (const char of line) {
    const length = Buffer.byteLength(char);
    if (bytes + length > 75) {
      folded += '\r\n ';
      bytes = 1;
    }
    folded += char;
    bytes += length;
  }
  return folded;
}

function component(row, elder) {
  const start = elder ? row.startDate : row.date;
  const end = elder ? row.endDate : row.end_date;
  const title = elder ? (row.kind === 'weekly' ? 'Ancião da semana' : 'Ancião do mês') + ' — ' + (row.person || 'A definir') : row.title;
  const modified = [row.updated_at, row.published_at, row.created_at].find(value => typeof value === 'string' && Number.isFinite(Date.parse(value))) || start + 'T00:00:00Z';
  const sequence = Number.isSafeInteger(row.version) && row.version >= 0 ? row.version : 0;
  const lines = [
    'BEGIN:VEVENT', 'UID:' + (elder ? 'elder-' : 'event-') + shortId(row.id) + '@iasdparadainglesa.com.br',
    'DTSTAMP:' + utcValue(modified), 'LAST-MODIFIED:' + utcValue(modified), 'SEQUENCE:' + sequence,
    'SUMMARY:' + escapeText(title)
  ];
  if (elder || row.all_day || !validTime(row.start_time)) {
    lines.push('DTSTART;VALUE=DATE:' + dateValue(start), 'DTEND;VALUE=DATE:' + dateValue(addDay(end)));
  } else {
    const startTime = utcFromLocal(start, row.start_time);
    const endTime = validTime(row.end_time) ? utcFromLocal(end, row.end_time) : end > start ? utcFromLocal(addDay(end), '00:00:00') : '';
    lines.push('DTSTART:' + startTime);
    if (endTime > startTime) lines.push('DTEND:' + endTime);
  }
  if (!elder) {
    const location = (Array.isArray(row.space_names) ? row.space_names.filter(v => typeof v === 'string').join(' · ') : '') || row.location;
    if (typeof location === 'string' && location) lines.push('LOCATION:' + escapeText(location));
    if (typeof row.responsible_name === 'string' && row.responsible_name) {
      lines.push('DESCRIPTION:' + escapeText('Responsável: ' + row.responsible_name));
    }
  }
  lines.push('END:VEVENT');
  return lines;
}

function calendar(selection, records) {
  const hasEventFilter = selection.scopes.size || selection.departments.size;
  const events = records.events.filter(row => selection.full || (hasEventFilter
    && (!selection.scopes.size || selection.scopes.has(row.scope_code || 'local'))
    && (!selection.departments.size || selection.departments.has('all')
      || namesFromEvent(row, records.departments).some(name => selection.departments.has(shortId(name))))));
  const elders = records.elders.filter(row => selection.full || (selection.elders.has(row.kind)
    && (!selection.people.size || (row.person && selection.people.has(shortId(row.person))))));
  return [
    'BEGIN:VCALENDAR', 'VERSION:2.0', 'PRODID:-//IASDPI//Calendario publicado//PT-BR', 'CALSCALE:GREGORIAN',
    'X-WR-CALNAME:Calendário IASDPI', 'X-WR-TIMEZONE:' + zone,
    ...events.flatMap(row => component(row, false)), ...elders.flatMap(row => component(row, true)), 'END:VCALENDAR'
  ].map(fold).join('\r\n') + '\r\n';
}

export default async function handler(req, res) {
  if (!['GET', 'HEAD'].includes(req.method)) {
    res.setHeader('Allow', 'GET, HEAD');
    return res.status(405).end();
  }
  let selection;
  try {
    if (req.url.length > 4096) throw new Error('Filtro inválido.');
    selection = readSelection(new URL(req.url, 'https://calendar.invalid').searchParams);
  } catch {
    return res.status(400).json({ error: 'Filtros de calendário inválidos.' });
  }
  try {
    const records = await loadRecords(selection, new Date());
    const body = selection.format === 'options'
      ? JSON.stringify({
        departments: optionNames(records.metadataAvailable ? [...records.departments.values()] : [
          ...(Array.isArray(records.registry?.heads) ? records.registry.heads.map(head => head.department) : []),
          ...records.events.flatMap(row => namesFromEvent(row, records.departments))
        ]),
        metadataAvailable: records.metadataAvailable,
        people: optionNames(records.elders.map(row => row.person))
      })
      : calendar(selection, records);
    res.setHeader('Cache-Control', 'public, max-age=0, s-maxage=120');
    res.setHeader('X-Content-Type-Options', 'nosniff');
    res.setHeader('Content-Type', selection.format === 'options' ? 'application/json; charset=utf-8' : 'text/calendar; charset=utf-8');
    return res.status(200).end(req.method === 'HEAD' ? undefined : body);
  } catch {
    return res.status(503).json({ error: 'Calendário temporariamente indisponível. Tente novamente.' });
  }
}
