'use strict';

const { createApp } = require('./app');

const { PORT = 42421, ADDRESS = '127.0.0.1', ALLOWED_ORIGINS, ALLOWED_HOSTS, DISABLE_GET_SWITCH } = process.env;

const list = (value = '') => value.split(',').map((item) => item.trim()).filter(Boolean);

const app = createApp({
  config: {
    allowedOrigins: list(ALLOWED_ORIGINS),
    allowedHosts: list(ALLOWED_HOSTS),
    disableGetSwitch: DISABLE_GET_SWITCH === '1',
  },
});

app.listen(PORT || 42421, ADDRESS || '127.0.0.1', function (error) {
  if (error) {
    console.error(`Start fehlgeschlagen: ${error.message}`);
    process.exit(1);
  }
  const { address, port } = this.address();
  console.log(`Listening on ${address}:${port} ...`);
});
