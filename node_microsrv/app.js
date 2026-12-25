'use strict';

const { execFile } = require('node:child_process');
const path = require('node:path');
const express = require('express');

const SCRIPT = path.resolve(__dirname, '..', 'readableInput.sh');
const SCRIPT_TIMEOUT_MS = 10000;

// Schaltet eine Steckdose über readableInput.sh. Ohne Shell: Argumente werden nie interpretiert.
function scriptSwitchSocket(socket, state, { script = SCRIPT, timeout = SCRIPT_TIMEOUT_MS } = {}) {
  return new Promise((resolve, reject) => {
    const child = execFile(
      script,
      [socket, String(state)],
      { cwd: path.dirname(script), timeout },
      (error, stdout, stderr) => {
        if (!error) return resolve();
        const reason = error.killed ? `Zeitlimit von ${timeout} ms überschritten` : error.message;
        reject(new Error([reason, stderr].filter(Boolean).join(' - ').trim()));
      }
    );
    // stdin schließen, damit das Skript nie auf Eingaben wartet
    child.stdin?.end();
  });
}

// "  52a " -> "25A"; ungültig -> null
function normalizeSocket(value) {
  if (typeof value !== 'string') return null;
  const match = /^([1-5]{0,5})([A-E])$/.exec(value.trim().toUpperCase());
  return match && [...new Set(match[1])].sort().join('') + match[2];
}

const unique = (list) => [...new Set(list)];

// Arbeitet Aufträge strikt nacheinander ab; ein Fehler hält die Warteschlange nicht an.
function createQueue() {
  let tail = Promise.resolve();
  return (job) => {
    const result = tail.then(job);
    tail = result.catch(() => {});
    return result;
  };
}

/**
 * switchSocket(socket, state): schaltet eine Steckdose (z. B. "25A", 0|1);
 *   eine Exception bzw. ein abgelehntes Promise bedeutet "fehlgeschlagen".
 * config: { allowedOrigins: [], allowedHosts: [], disableGetSwitch: false }
 */
function createApp({ switchSocket = scriptSwitchSocket, config = {} } = {}) {
  const allowedOrigins = new Set(
    (config.allowedOrigins ?? []).map((origin) => origin.toLowerCase().replace(/\/$/, ''))
  );
  const allowedHosts = new Set((config.allowedHosts ?? []).map((host) => host.toLowerCase()));
  const allowedMethods = config.disableGetSwitch ? 'POST' : 'GET, POST';
  const enqueue = createQueue();

  const switchAll = (sockets, state) =>
    Promise.all(
      sockets.map(async (socket) => {
        try {
          await enqueue(() => switchSocket(socket, state));
          return { socket, state, ok: true };
        } catch (error) {
          console.error(`Schalten von ${socket} auf ${state} fehlgeschlagen:`, error?.message ?? error);
          return { socket, state, ok: false };
        }
      })
    );
  const statusOf = (results) => (results.every((result) => result.ok) ? 200 : 502);

  const app = express();
  app.disable('x-powered-by');

  app.use((req, res, next) => {
    res.set({
      'Content-Security-Policy':
        "default-src 'self'; base-uri 'none'; form-action 'self'; frame-ancestors 'self'",
      'X-Content-Type-Options': 'nosniff',
      'Referrer-Policy': 'same-origin',
    });
    // Schutz vor DNS-Rebinding
    const hostname = (req.headers.host ?? '').replace(/:\d+$/, '').toLowerCase();
    if (allowedHosts.size > 0 && !allowedHosts.has(hostname)) {
      return res.status(403).json({ error: 'Host nicht erlaubt' });
    }
    next();
  });

  // Herkunftsprüfung und CORS
  app.use('/switch', (req, res, next) => {
    const { origin } = req.headers;
    res.set('Cache-Control', 'no-store');
    if (allowedOrigins.size > 0) res.vary('Origin');

    if (origin !== undefined && allowedOrigins.has(origin.toLowerCase())) {
      res.set('Access-Control-Allow-Origin', origin);
      if (req.method === 'OPTIONS') {
        res.set({
          'Access-Control-Allow-Methods': allowedMethods,
          'Access-Control-Allow-Headers': 'Content-Type',
        });
        return res.status(204).end();
      }
      return next();
    }
    const crossSite = ['cross-site', 'same-site'].includes(req.headers['sec-fetch-site']);
    if (crossSite || (origin !== undefined && !isOwnOrigin(origin, req.headers.host))) {
      return res.status(403).json({ error: 'Anfrage von fremder Seite nicht erlaubt' });
    }
    next();
  });

  const requireJson = (req, res, next) => {
    const type = (req.headers['content-type'] ?? '').split(';')[0].trim().toLowerCase();
    if (type === 'application/json') return next();
    res.status(415).json({ error: 'Content-Type muss application/json sein' });
  };

  app.post('/switch', requireJson, express.json({ limit: '4kb' }), async (req, res) => {
    const { sockets, state } = req.body ?? {};
    if (!Array.isArray(sockets) || sockets.length === 0) {
      return res.status(400).json({ error: 'sockets muss eine nicht leere Liste sein' });
    }
    if (state !== 0 && state !== 1) {
      return res.status(400).json({ error: 'state muss 0 oder 1 sein' });
    }
    const normalized = sockets.map(normalizeSocket);
    if (normalized.includes(null)) {
      return res.status(400).json({ error: 'Ungültige Steckdose (erwartet z. B. "25A")' });
    }
    const results = await switchAll(unique(normalized), state);
    res.status(statusOf(results)).json({ results });
  });

  // Alte Schnittstelle: /switch?t=25A,1B&s=1
  // HEAD landet bei Express ebenfalls hier, darf aber nichts schalten.
  app.get('/switch', async (req, res, next) => {
    if (config.disableGetSwitch || req.method === 'HEAD') return next();
    const state = req.query.s === '1' ? 1 : 0;
    // ?t=25A&t=1B kommt als Array an
    const parts = [req.query.t].flat().filter((part) => typeof part === 'string');
    const sockets = unique(parts.join(',').split(',').map(normalizeSocket).filter(Boolean));
    if (sockets.length === 0) return res.json(['Kein Kommando angegeben!']);
    const results = await switchAll(sockets, state);
    res.status(statusOf(results)).json(sockets.map((socket) => `Schalte ${socket} auf ${state}`));
  });

  app.all('/switch', (req, res) => {
    res.set('Allow', allowedMethods).status(405).json({ error: 'Methode nicht erlaubt' });
  });

  app.use(express.static(path.join(__dirname, 'public')));

  // Keine Interna an den Client; vier Parameter kennzeichnen den Fehler-Handler
  app.use((error, req, res, next) => {
    if (res.headersSent) return next(error);
    const status = error.status >= 400 && error.status < 500 ? error.status : 500;
    if (status === 500) console.error(error);
    res.status(status).json({ error: status === 500 ? 'Interner Fehler' : 'Ungültige Anfrage' });
  });

  return app;
}

// Nur der Host zählt, damit ein TLS-Proxy davor funktioniert.
function isOwnOrigin(origin, host) {
  if (!host || !URL.canParse(origin)) return false;
  const { protocol, host: originHost } = new URL(origin);
  const own = `${protocol}//${host}`;
  return originHost !== '' && URL.canParse(own) && new URL(own).host === originHost;
}

module.exports = { createApp, scriptSwitchSocket, normalizeSocket };
