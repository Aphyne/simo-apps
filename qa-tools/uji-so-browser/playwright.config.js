// Uji browser Stok Opname. Dijalankan lewat `node jalankan-uji-so-browser.js` (qa-tools). Satu worker, urutan berkas.
const path = require('path');
const { defineConfig } = require('@playwright/test');

module.exports = defineConfig({
  testDir: __dirname,
  testMatch: /\.spec\.js$/,
  outputDir: path.join(__dirname, '..', 'hasil', 'so-playwright'),
  reporter: [['list']],
  timeout: 60_000,
  expect: { timeout: 20_000 },
  workers: 1,
  fullyParallel: false,
  use: {
    channel: process.env.SIMO_PW_CHANNEL || 'chrome',
    baseURL: process.env.SIMO_FE_URL || 'http://localhost:3000',
    headless: true,
    viewport: { width: 1366, height: 768 },
    navigationTimeout: 90_000,
  },
});
