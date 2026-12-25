'use strict';

const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { spawn } = require('node:child_process');
const { once } = require('node:events');
const { scriptSwitchSocket } = require('../app');

// Ersatzskript in einem temporären Verzeichnis; das echte Skript wird nie ausgeführt.
function fakeScript(t, body) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'fksd-'));
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }));
  const script = path.join(dir, 'skript mit leerzeichen.sh');
  fs.writeFileSync(script, `#!/bin/bash\n${body}\n`, { mode: 0o755 });
  return { script, out: path.join(dir, 'out') };
}

test('Skript erhält Argumente unverändert (keine Shell) und geschlossenes stdin', async (t) => {
  const { script, out } = fakeScript(t, 'cat >/dev/null; printf "[%s]" "$#" "$@" > out');
  await scriptSwitchSocket('$(id);A', 1, { script, timeout: 5000 });
  assert.equal(fs.readFileSync(out, 'utf8'), '[2][$(id);A][1]');
});

test('Exit-Code, fehlendes Skript und Zeitlimit werden als Fehler gemeldet', async (t) => {
  const failing = fakeScript(t, 'echo kaputt >&2; exit 1');
  await assert.rejects(scriptSwitchSocket('A', 1, { script: failing.script }), /kaputt/);
  await assert.rejects(scriptSwitchSocket('A', 1, { script: `${failing.script}.fehlt` }), /ENOENT/);
  const slow = fakeScript(t, 'exec sleep 30');
  await assert.rejects(scriptSwitchSocket('A', 1, { script: slow.script, timeout: 100 }), /Zeitlimit/);
});

test('index.js liest die Umgebungsvariablen und lauscht', async (t) => {
  const child = spawn(process.execPath, [path.join(__dirname, '..', 'index.js')], {
    env: {
      ...process.env,
      PORT: '0',
      ADDRESS: '127.0.0.1',
      ALLOWED_ORIGINS: 'http://a.lan, http://b.lan',
      ALLOWED_HOSTS: '127.0.0.1',
      DISABLE_GET_SWITCH: '1',
    },
    stdio: ['ignore', 'pipe', 'inherit'],
  });
  t.after(() => child.kill());
  const [line] = await once(child.stdout, 'data');
  const url = `http://${/127\.0\.0\.1:\d+/.exec(line)[0]}/switch`;
  assert.equal((await fetch(url)).status, 405);
  const preflight = await fetch(url, { method: 'OPTIONS', headers: { Origin: 'http://b.lan' } });
  assert.equal(preflight.status, 204);
  assert.equal((await fetch(url.replace('127.0.0.1', 'localhost'))).status, 403);
});
