import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import test from 'node:test';
import handler from '../piloto/api/calendar.mjs';

const id = name => createHash('sha256').update(name).digest('hex').slice(0, 20);
const year = new Intl.DateTimeFormat('en', { year: 'numeric', timeZone: 'America/Sao_Paulo' }).format(new Date());
const day = value => year + '-' + value;
const base = {
  date: day('01-28'), end_date: day('02-01'), status: 'published',
  is_restricted: false, scope_code: 'local', department_name: 'Música',
  title: 'Culto; música, oração\\\n' + 'á'.repeat(80), all_day: true, version: 1
};
const schedule = {
  id: 'elder:1', date: day('01-26'), startDate: day('01-26'), endDate: day('02-01'),
  department: 'Ancionato', kind: 'weekly', person: 'Maria', origin: 'Escala publicada no sistema'
};
function request(url, method = 'GET') {
  const result = { headers: {} };
  const res = {
    setHeader(key, value) { result.headers[key] = value; },
    status(code) { result.code = code; return this; },
    end(body) { result.body = body; },
    json(body) { result.body = body; }
  };
  return handler({ method, url }, res).then(() => result);
}
function entries(body) {
  return [...body.replace(/\r\n /g, '').matchAll(/BEGIN:VEVENT\r\n([\s\S]*?)END:VEVENT/g)].map(match => match[1]);
}

test('iCal uses public data, preserves dates and UIDs, and filters independently', async t => {
  let changed = false;
  const now = Date.now;
  t.mock.method(Date, 'now', () => now() + (changed ? 61000 : 0));
  t.mock.method(globalThis, 'fetch', async (url, { headers, body }) => {
    assert.equal(headers.Authorization, undefined);
    assert.equal(headers['x-iasdpi-church'], 'IASD_PI');
    const month = JSON.parse(body).p_month;
    const relevant = [day('01-01'), day('02-01')].includes(month);
    if (url.endsWith('calendar_subscription_metadata')) return new Response(null, { status: 404 });
    if (url.endsWith('registry_public')) return Response.json({ heads: [{ department: 'Ação Social' }, { department: 'Música' }] });
    if (url.endsWith('schedule_published')) {
      return Response.json(relevant ? [schedule, { ...schedule, id: 'elder:2', kind: 'monthly', person: 'João' }] : []);
    }
    assert.match(url, /events_published$/);
    const rows = [
      { ...base, id: 'stable', ...(changed ? { date: day('01-29'), location: 'Novo local', responsible_name: 'Pessoa responsável', version: 2 } : {}) },
      { ...base, id: 'timed', title: 'Horário local', date: day('01-28'), end_date: day('01-28'), all_day: false, start_time: '17:00', end_time: '18:30', scope_code: 'apl' },
      { ...base, id: 'series-1', series_id: 'serie', title: 'Ocorrência A' },
      { ...base, id: 'series-2', series_id: 'serie', title: 'Ocorrência B', department_name: 'Outro' },
      { ...base, id: 'cancel', title: 'Cancelado depois', status: changed ? 'cancelled' : 'published' },
      { ...base, id: 'restricted', title: 'RESTRITO', is_restricted: true },
      { ...base, id: 'draft', title: 'RASCUNHO', status: 'draft' },
      { ...base, id: 'pending', title: 'PENDENTE', approval_status: 'pending' }
    ];
    return Response.json({ events: relevant ? rows : [] });
  });
  const all = await request('/api/calendar.ics?full=1&period=current');
  assert.equal(all.code, 200);
  assert.match(all.headers['Content-Type'], /^text\/calendar/);
  assert.ok(all.body.split('\r\n').every(line => Buffer.byteLength(line) <= 75));
  const list = entries(all.body);
  assert.equal(list.length, 7);
  assert.ok(!/RESTRITO|RASCUNHO|PENDENTE/.test(all.body));
  assert.match(list[0], /UID:[^\s]+@iasdparadainglesa\.com\.br/);
  const event = list.find(item => item.includes('UID:event-' + id('stable')));
  assert.ok(event.includes('DTEND;VALUE=DATE:' + year + '0202'));
  assert.ok(event.includes('SUMMARY:Culto\\; música\\, oração\\\\\\n'));
  assert.match(all.body, /DTSTART:\d{8}T200000Z/);
  assert.match(all.body, /DTEND:\d{8}T213000Z/);
  assert.ok(list.find(item => item.includes('UID:elder-' + id('elder:1'))).includes('DTEND;VALUE=DATE:' + year + '0202'));
  const filtered = entries((await request('/api/calendar.ics?scope=local,apl&department=' + id('Música') + '&elder=weekly&person=' + id('Maria') + '&period=current')).body);
  assert.equal(filtered.length, 5);
  assert.ok(!filtered.some(item => /Ocorrência B|João/.test(item)));
  const onlyElders = entries((await request('/api/calendar.ics?elder=monthly&period=current')).body);
  assert.equal(onlyElders.length, 1);
  assert.match(onlyElders[0], /João/);
  assert.equal(entries((await request('/api/calendar.ics?period=next')).body).length, 0);
  const options = JSON.parse((await request('/api/calendar.ics?format=options')).body);
  assert.ok(options.departments.some(item => item.name === 'Ação Social'));
  assert.equal(options.people.length, 2);
  for (const query of ['scope=other', 'scope=local&scope=apl', 'period=1900', 'person=Maria', 'draft=1']) {
    assert.equal((await request('/api/calendar.ics?' + query)).code, 400);
  }
  assert.equal((await request('/api/calendar.ics', 'POST')).code, 405);
  changed = true;
  const updated = entries((await request('/api/calendar.ics?full=1&period=current')).body);
  assert.equal(updated.length, 6);
  assert.ok(!updated.some(item => item.includes('Cancelado depois')));
  const revision = updated.find(item => item.includes('UID:event-' + id('stable')));
  assert.match(revision, /SEQUENCE:2/);
  assert.match(revision, /LOCATION:Novo local/);
  assert.match(revision, /DESCRIPTION:Responsável: Pessoa responsável/);
});

test('metadata discovers future years and active departments without querying private feeds', async t => {
  const future = Number(year) + 3;
  const event = {
    ...base, id: 'future', date: future + '-02-01', end_date: future + '-02-01',
    department_name: null, organizer_department_id: 'dept-id', title: 'Evento futuro'
  };
  t.mock.method(Date, 'now', () => Date.parse('2090-01-01'));
  t.mock.method(globalThis, 'fetch', async (url, { body }) => {
    if (url.endsWith('calendar_subscription_metadata')) {
      assert.deepEqual(JSON.parse(body), {});
      return Response.json({ years: [future], departments: [{ id: 'dept-id', name: 'Departamento ativo' }] });
    }
    if (url.endsWith('schedule_published')) return Response.json([]);
    assert.match(url, /events_published$/);
    return Response.json({ events: JSON.parse(body).p_month === event.date ? [event] : [] });
  });
  const options = JSON.parse((await request('/api/calendar.ics?format=options')).body);
  assert.ok(options.metadataAvailable);
  assert.deepEqual(options.departments, [{ id: id('Departamento ativo'), name: 'Departamento ativo' }]);
  const events = entries((await request('/api/calendar.ics?department=' + id('Departamento ativo'))).body);
  assert.equal(events.length, 1);
  assert.match(events[0], /SUMMARY:Evento futuro/);
});
