import assert from 'node:assert/strict';
import { randomBytes, scryptSync } from 'node:crypto';
import test from 'node:test';
import handler from '../piloto/api/schedule-access.mjs';

test('schedule access requires a same-origin login and exposes a read-only session', async t => {
  const capability = randomBytes(32).toString('base64url'), salt = randomBytes(16), password = 'senha-isolada';
  process.env.IASDPI_SCHEDULE_CAPABILITY = capability;
  process.env.IASDPI_SCHEDULE_PASSWORD_VERIFIER = salt.toString('hex') + ':' + scryptSync(password, salt, 32).toString('hex');
  t.after(() => {
    delete process.env.IASDPI_SCHEDULE_CAPABILITY;
    delete process.env.IASDPI_SCHEDULE_PASSWORD_VERIFIER;
  });
  let calls = 0;
  t.mock.method(globalThis,'fetch',async (url, options) => {
    calls++;
    assert.match(url,/\/rpc\/iasdpi_pilot_schedule_consultation$/);
    assert.equal(options.headers.Authorization, undefined);
    assert.deepEqual(JSON.parse(options.body),{p_month:'2027-02-01',p_key:capability});
    return Response.json([{department:'Música'}]);
  });
  const request = async (method, query='', headers={}, body) => {
    const result = { headers: {} };
    const res = {
      setHeader(name,value){result.headers[name]=value;},
      status(status){result.status=status;return this;},
      end(){},json(value){result.body=value;}
    };
    await handler({
      method,url:'/api/schedule-access'+query,
      headers:{host:'example.test',origin:'https://example.test','content-type':'application/json',...headers},body
    },res);
    return result;
  };
  assert.deepEqual((await request('GET')).body,{available:true,authenticated:false});
  assert.equal((await request('GET','?month=2027-02')).status,401);
  assert.equal((await request('POST','',{origin:'https://other.test'},{login:'Escala',password})).status,403);
  assert.equal((await request('POST','',{}, {login:'Escala',password:'errada'})).status,401);
  assert.equal((await request('POST','',{}, {login:'Admin',password})).status,401);
  const login = await request('POST','',{}, {login:'Escala',password});
  assert.equal(login.status,200);
  assert.match(login.headers['Set-Cookie'],/HttpOnly; Secure; SameSite=Strict/);
  assert.doesNotMatch(login.headers['Set-Cookie'],/Max-Age/);
  const remembered=await request('POST','',{}, {login:'Escala',password,remember:true});
  assert.match(remembered.headers['Set-Cookie'],/Max-Age=2592000/);
  const cookie=remembered.headers['Set-Cookie'].split(';')[0];
  assert.equal((await request('GET','?month=2027-99',{cookie})).status,400);
  assert.equal((await request('GET','?month=2027-02',{cookie:cookie+'x'})).status,401);
  const result=await request('GET','?month=2027-02',{cookie});
  assert.deepEqual(result.body,[{department:'Música'}]);
  assert.equal(result.headers['Cache-Control'],'private, no-store');
  assert.equal((await request('PUT','?month=2027-02',{cookie})).status,405);
  const logout=await request('DELETE','',{cookie});
  assert.match(logout.headers['Set-Cookie'],/Max-Age=0/);
  assert.equal(calls,1);
});
