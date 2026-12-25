'use strict';

const { test } = require('node:test');
const assert = require('node:assert/strict');
const http = require('node:http');
const { setTimeout: sleep } = require('node:timers/promises');
const { createApp } = require('../app');

// Startet die App mit einem Fake-Backend; request() nutzt http.request,
// weil fetch Header wie Host, Origin und Sec-Fetch-Site nicht setzen lässt.
async function start(t, { config, switchSocket } = {}) {
  t.mock.method(console, 'error', () => {});
  const calls = [];
  const app = createApp({
    config,
    switchSocket: async (socket, state) => {
      calls.push([socket, state]);
      await switchSocket?.(socket, state);
    },
  });
  const server = app.listen(0, '127.0.0.1');
  await new Promise((resolve) => server.once('listening', resolve));
  t.after(() => {
    server.closeAllConnections();
    server.close();
  });
  const { port } = server.address();

  const request = (method, path, { headers = {}, body } = {}) =>
    new Promise((resolve, reject) => {
      const req = http.request({ host: '127.0.0.1', port, method, path, headers }, (res) => {
        let text = '';
        res.setEncoding('utf8');
        res.on('data', (chunk) => (text += chunk));
        res.on('end', () => {
          let json;
          try {
            json = JSON.parse(text);
          } catch {}
          resolve({ status: res.statusCode, headers: res.headers, text, json });
        });
      });
      req.on('error', reject);
      req.end(body);
    });
  const post = (body, headers = {}) =>
    request('POST', '/switch', {
      headers: { 'Content-Type': 'application/json', ...headers },
      body: typeof body === 'string' ? body : JSON.stringify(body),
    });
  return { calls, port, request, post };
}

const failFor = (bad) => async (socket) => {
  if (socket === bad) throw new Error('geheimes Detail');
};

test('POST schaltet, normalisiert und entfernt Duplikate', async (t) => {
  const { post, calls } = await start(t);
  const res = await post({ sockets: [' 52a ', '25A', '1b', '11B', 'e'], state: 1 });
  assert.equal(res.status, 200);
  assert.deepEqual(res.json, {
    results: [
      { socket: '25A', state: 1, ok: true },
      { socket: '1B', state: 1, ok: true },
      { socket: 'E', state: 1, ok: true },
    ],
  });
  assert.deepEqual(calls, [['25A', 1], ['1B', 1], ['E', 1]]);
});

test('POST funktioniert mit fetch und charset im Content-Type', async (t) => {
  const { port } = await start(t);
  const res = await fetch(`http://127.0.0.1:${port}/switch`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json; charset=utf-8' },
    body: '{"sockets":["A"],"state":0}',
  });
  assert.equal(res.status, 200);
  assert.deepEqual(await res.json(), { results: [{ socket: 'A', state: 0, ok: true }] });
});

test('POST mit ungültiger Eingabe: 400, nichts wird geschaltet', async (t) => {
  const { post, calls } = await start(t);
  const bodies = [
    '',
    '{kaputt',
    'null',
    '[]',
    {},
    { sockets: [], state: 1 },
    { sockets: '25A', state: 1 },
    { sockets: { 0: '25A' }, state: 1 },
    { sockets: ['25A'] },
    { sockets: ['25A'], state: '1' },
    { sockets: ['25A'], state: true },
    { sockets: ['25A'], state: 2 },
    ...['1F', '6A', '25', '', 'AB', '123451A', '1A;id', '$(id)A', '`id`', '1A && id', '1A\nid', '--help', '../A']
      .map((bad) => ({ sockets: ['25A', bad], state: 1 })),
    ...[null, 1, ['25A'], { a: 1 }].map((bad) => ({ sockets: ['25A', bad], state: 1 })),
  ];
  for (const body of bodies) {
    const res = await post(body);
    assert.equal(res.status, 400, JSON.stringify(body));
    assert.deepEqual(Object.keys(res.json), ['error']);
    assert.doesNotMatch(res.text, /node_modules|SyntaxError|at /);
  }
  assert.deepEqual(calls, []);
});

test('POST: 415 bei anderem Content-Type, 413 bei zu großem Body', async (t) => {
  const { request, post, calls } = await start(t);
  const body = '{"sockets":["25A"],"state":1}';
  for (const type of ['text/plain', 'application/x-www-form-urlencoded', 'text/plain; application/json', undefined]) {
    const headers = type ? { 'Content-Type': type } : {};
    assert.equal((await request('POST', '/switch', { headers, body })).status, 415, String(type));
  }
  assert.equal((await post({ sockets: Array(2000).fill('25A'), state: 1 })).status, 413);
  assert.deepEqual(calls, []);
});

test('POST: 502 bei Teilfehler, übrige Steckdosen und Warteschlange laufen weiter', async (t) => {
  const { post, calls } = await start(t, { switchSocket: failFor('1B') });
  const res = await post({ sockets: ['A', '1B', 'C'], state: 0 });
  assert.equal(res.status, 502);
  assert.deepEqual(res.json.results.map((r) => r.ok), [true, false, true]);
  assert.doesNotMatch(res.text, /geheim/);
  assert.equal((await post({ sockets: ['D'], state: 1 })).status, 200);
  assert.deepEqual(calls.map(([socket]) => socket), ['A', '1B', 'C', 'D']);
});

test('Synchron werfendes Backend führt zu 502', async (t) => {
  t.mock.method(console, 'error', () => {});
  const app = createApp({ switchSocket: () => { throw new Error('x'); } });
  const server = app.listen(0, '127.0.0.1');
  await new Promise((resolve) => server.once('listening', resolve));
  t.after(() => { server.closeAllConnections(); server.close(); });
  const res = await fetch(`http://127.0.0.1:${server.address().port}/switch?t=A&s=1`);
  assert.equal(res.status, 502);
});

test('Parallele Anfragen werden strikt nacheinander geschaltet', async (t) => {
  let running = 0;
  let max = 0;
  const { post, request, calls } = await start(t, {
    switchSocket: async () => {
      max = Math.max(max, ++running);
      await sleep(15);
      running--;
    },
  });
  const first = post({ sockets: ['A', 'B', 'C'], state: 1 });
  while (calls.length === 0) await sleep(1);
  await Promise.all([first, request('GET', '/switch?t=D,E&s=0')]);
  assert.equal(max, 1);
  assert.deepEqual(calls, [['A', 1], ['B', 1], ['C', 1], ['D', 0], ['E', 0]]);
});

test('GET (alt): Meldungen wie bisher, Ungültiges wird ignoriert', async (t) => {
  const { request, calls } = await start(t);
  const get = async (query) => {
    const res = await request('GET', `/switch${query}`);
    assert.equal(res.status, 200, query);
    return res.json;
  };
  assert.deepEqual(await get('?t=25A,1b,9Z,25a&s=1'), ['Schalte 25A auf 1', 'Schalte 1B auf 1']);
  assert.deepEqual(await get('?t=A&s=an'), ['Schalte A auf 0']);
  assert.deepEqual(await get('?t=A&t=B&s=1&s=1'), ['Schalte A auf 0', 'Schalte B auf 0']);
  calls.length = 0;
  for (const query of ['', '?t=', '?t[a]=25A', '?t[]=25A', '?t=25A;id&s=1', '?t=$(id)A', '?t=%00A', '?t=%E0%A4']) {
    assert.deepEqual(await get(query), ['Kein Kommando angegeben!'], query);
  }
  assert.deepEqual(calls, []);
});

test('GET (alt): 502 bei Fehler', async (t) => {
  const { request } = await start(t, { switchSocket: failFor('A') });
  const res = await request('GET', '/switch?t=A,B&s=1');
  assert.equal(res.status, 502);
  assert.deepEqual(res.json, ['Schalte A auf 1', 'Schalte B auf 1']);
});

test('405 für andere Methoden, HEAD und abgeschaltetes GET', async (t) => {
  const on = await start(t);
  for (const method of ['PUT', 'DELETE', 'HEAD', 'OPTIONS']) {
    const res = await on.request(method, '/switch?t=25A&s=1');
    assert.equal(res.status, 405, method);
    assert.equal(res.headers.allow, 'GET, POST');
  }
  const off = await start(t, { config: { disableGetSwitch: true } });
  const res = await off.request('GET', '/switch?t=25A&s=1');
  assert.equal(res.status, 405);
  assert.equal(res.headers.allow, 'POST');
  assert.equal((await off.post({ sockets: ['A'], state: 1 })).status, 200);
  assert.deepEqual([...on.calls, ...off.calls], [['A', 1]]);
});

test('Fremde Browser-Anfragen: 403, eigene und headerlose funktionieren', async (t) => {
  const { request, post, port, calls } = await start(t);
  const body = { sockets: ['A'], state: 1 };
  const foreign = [
    { 'Sec-Fetch-Site': 'cross-site' },
    { 'Sec-Fetch-Site': 'same-site' },
    { Origin: 'http://evil.example' },
    { Origin: 'http://127.0.0.1:1' },
    { Origin: 'null' },
    { Origin: '' },
    { Origin: 'file://' },
  ];
  for (const headers of foreign) {
    for (const res of [await post(body, headers), await request('GET', '/switch?t=A&s=1', { headers })]) {
      assert.equal(res.status, 403, JSON.stringify(headers));
      assert.equal(res.headers['access-control-allow-origin'], undefined);
    }
  }
  assert.deepEqual(calls, []);
  const own = [
    { Origin: `http://127.0.0.1:${port}`, 'Sec-Fetch-Site': 'same-origin' },
    { Origin: 'http://licht.lan', Host: 'licht.lan' },
    { Origin: 'https://licht.lan', Host: 'Licht.lan' },
    { 'Sec-Fetch-Site': 'none' },
    {},
  ];
  for (const headers of own) {
    assert.equal((await post(body, headers)).status, 200, JSON.stringify(headers));
  }
});

test('CORS nur für ALLOWED_ORIGINS, auch bei Sec-Fetch-Site cross-site', async (t) => {
  const origin = 'http://haus.lan:8123';
  const { request, post, calls } = await start(t, { config: { allowedOrigins: [`${origin}/`] } });

  const preflight = await request('OPTIONS', '/switch', {
    headers: { Origin: origin, 'Sec-Fetch-Site': 'cross-site', 'Access-Control-Request-Method': 'POST' },
  });
  assert.equal(preflight.status, 204);
  assert.equal(preflight.headers['access-control-allow-origin'], origin);
  assert.equal(preflight.headers['access-control-allow-methods'], 'GET, POST');
  assert.equal(preflight.headers['access-control-allow-headers'], 'Content-Type');
  assert.match(preflight.headers.vary, /Origin/);
  assert.deepEqual(calls, []);

  const headers = { Origin: origin, 'Sec-Fetch-Site': 'cross-site' };
  const ok = await post({ sockets: ['A'], state: 1 }, headers);
  assert.equal(ok.status, 200);
  assert.equal(ok.headers['access-control-allow-origin'], origin);
  const invalid = await post('{', headers);
  assert.equal(invalid.status, 400);
  assert.equal(invalid.headers['access-control-allow-origin'], origin);

  const evil = await request('OPTIONS', '/switch', { headers: { Origin: `${origin}.evil.example` } });
  assert.equal(evil.status, 403);
  assert.equal(evil.headers['access-control-allow-origin'], undefined);
});

test('ALLOWED_HOSTS schützt alle Pfade', async (t) => {
  const { request, calls } = await start(t, { config: { allowedHosts: ['Licht.lan', '[::1]'] } });
  const get = async (path, Host) => (await request('GET', path, { headers: { Host } })).status;
  assert.equal(await get('/switch?t=A', 'evil.example'), 403);
  assert.equal(await get('/', 'evil.example:42421'), 403);
  assert.equal(await get('/switch?t=A', 'licht.lan.evil.example'), 403);
  assert.deepEqual(calls, []);
  assert.equal(await get('/switch?t=A', 'licht.lan'), 200);
  assert.equal(await get('/switch?t=A', 'LICHT.lan:42421'), 200);
  assert.equal(await get('/switch?t=A', '[::1]:42421'), 200);
});

test('Sicherheits-Header, statische Seite und Fehler ohne Interna', async (t) => {
  const { request } = await start(t);
  const page = await request('GET', '/');
  assert.equal(page.status, 200);
  assert.match(page.headers['content-type'], /text\/html/);
  assert.match(page.headers['content-security-policy'], /^default-src 'self'/);
  assert.doesNotMatch(page.headers['content-security-policy'], /unsafe|upgrade-insecure-requests/);
  assert.equal(page.headers['x-content-type-options'], 'nosniff');
  assert.equal(page.headers['x-powered-by'], undefined);
  assert.equal(page.headers['access-control-allow-origin'], undefined);
  for (const path of ['/%E0%A4%A', '/%2e%2e/app.js', '/app.js%00']) {
    const res = await request('GET', path);
    assert.ok(res.status >= 400 && res.status < 500, `${path}: ${res.status}`);
    assert.doesNotMatch(res.text, /node_modules|createApp/);
  }
});
