'use strict';

// DIP-Schalter 1 bis 5 (optional), gefolgt von genau einem Buchstaben A bis E
const SOCKET_PATTERN = /^[1-5]{0,5}[A-E]$/;

const form = document.querySelector('#switcher');
const button = document.querySelector('#schalten');
const messageBox = document.querySelector('#dialog div');
let hideTimer;

// Ohne seconds bleibt die Meldung bis zur nächsten stehen.
const showMessage = (text, { error = false, seconds } = {}) => {
  clearTimeout(hideTimer);
  messageBox.textContent = text;
  messageBox.classList.toggle('error', error);
  messageBox.classList.remove('hide');
  if (seconds) {
    hideTimer = setTimeout(() => {
      messageBox.textContent = '';
      messageBox.classList.add('hide');
    }, seconds * 1000);
  }
};

const showSuccess = (text) => showMessage(text, { seconds: 5 });
const showError = (text) => showMessage(text, { error: true, seconds: 10 });

const switchSockets = async (sockets, state) => {
  let response;
  let body;
  try {
    response = await fetch('switch', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ sockets, state }),
    });
    body = await response.text();
  } catch (err) {
    console.error(err);
    showError('Fehler bei der Kommunikation zum Backend.');
    return;
  }

  let data = null;
  try {
    data = JSON.parse(body);
  } catch {
    // z.B. HTML-Fehlerseite eines Reverse Proxys, wird unten gemeldet
  }

  const results = data?.results;
  if (!Array.isArray(results) || results.length === 0) {
    showError(`Fehler: ${data?.error || `Unerwartete Antwort vom Server (HTTP ${response.status})`}`);
    return;
  }

  const names = (list) => list.map((r) => r.socket).join(', ');
  const switched = results.filter((r) => r.ok === true);
  const failed = results.filter((r) => r.ok !== true);
  const status = state ? 'on' : 'off';

  if (failed.length > 0) {
    const rest = switched.length > 0 ? ` Geschaltet auf Status ${status}: ${names(switched)}.` : '';
    showError(`Schalten fehlgeschlagen: ${names(failed)}.${rest}`);
  } else if (!response.ok) {
    showError(`Fehler: Unerwartete Antwort vom Server (HTTP ${response.status})`);
  } else {
    showSuccess(`${names(switched)} auf Status ${status} geschaltet.`);
  }
};

form.addEventListener('submit', async (event) => {
  event.preventDefault();

  const sockets = document.querySelector('#dosen').value
    .split(',')
    .map((x) => x.trim().toUpperCase())
    .filter(Boolean);
  const state = document.querySelector('#status').checked ? 1 : 0;

  if (sockets.length === 0) {
    showError('Keine Steckdose angegeben.');
    return;
  }
  const invalid = sockets.filter((x) => !SOCKET_PATTERN.test(x));
  if (invalid.length > 0) {
    showError(`Ungültige Steckdosen: ${invalid.join(', ')} (erlaubt: Ziffern 1-5, dann ein Buchstabe A-E, z.B. 25A)`);
    return;
  }

  button.disabled = true;
  showMessage(`Schalte ${sockets.join(', ')} ...`);
  try {
    await switchSockets(sockets, state);
  } finally {
    button.disabled = false;
  }
});
