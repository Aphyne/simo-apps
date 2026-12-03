// Uji browser Stok Opname (AC-SO-01, 04, 05, 06, 11, 12, 15, 18). Memakai SERVER DEV yang sudah menyala di port 3000
// (tidak build, tidak menyentuh .next), panggilan API browser dialihkan ke backend uji lokal (port 8039) dengan Postgres
// lokal sementara (54329). Tidak menyentuh Neon/production. Dari folder qa-tools:
//   node jalankan-uji-so-browser.js            -> semua uji di uji-so-browser/
//   node jalankan-uji-so-browser.js -- -g "AC-SO-04"
// Laporan: hasil/uji-browser-stok-opname.md (ditulis bertahap oleh uji-so-browser/lapor.js), bukti: hasil/bukti-browser/stok-opname/
const { spawn, spawnSync } = require('child_process');
const fs = require('fs');
const path = require('path');
const crypto = require('crypto');

const ROOT = __dirname;
const REPO = path.join(ROOT, '..');
const BE_DIR = path.join(REPO, 'backend');
const PG = path.join(ROOT, 'pgenv');
const DB = 'postgresql://qa:qa@localhost:54329/simo_qa';
const BE_PORT = 8039;
const FE_URL = 'http://localhost:3000';

const argv = process.argv.slice(2);
const sep = argv.indexOf('--');
const bawaPW = sep >= 0 ? argv.slice(sep + 1) : [];
const anak = [];
const tunggu = (ms) => new Promise((r) => setTimeout(r, ms));
async function siap(url, label, batasDetik = 60) {
  for (let i = 0; i < batasDetik * 2; i++) {
    try { const r = await fetch(url, { redirect: 'manual' }); if (r.status) return; } catch { /* belum siap */ }
    await tunggu(500);
  }
  throw new Error(`${label} tidak siap dalam ${batasDetik} detik`);
}
async function bersihkan() {
  for (const p of anak) { try { p.kill(); } catch { /* sudah mati */ } }
  fs.writeFileSync(path.join(PG, 'pg.stop'), '');
  await tunggu(3000);
  for (const f of ['pg.stop', 'pg.ready']) { try { fs.rmSync(path.join(PG, f)); } catch { /* tidak ada */ } }
}

(async () => {
  let kode = 1;
  try {
    console.log('> cek server dev frontend di port 3000 (milik Boss, tidak dimatikan)...');
    await siap(`${FE_URL}/login`, 'server dev', 10);

    console.log('> Postgres lokal sementara...');
    for (const f of ['pg.ready', 'pg.stop']) { try { fs.rmSync(path.join(PG, f)); } catch { /* tidak ada */ } }
    fs.rmSync(path.join(PG, 'data'), { recursive: true, force: true });
    anak.push(spawn(process.execPath, [path.join(PG, 'up.js')], { cwd: PG, stdio: 'ignore' }));
    for (let i = 0; i < 120 && !fs.existsSync(path.join(PG, 'pg.ready')); i++) await tunggu(1000);
    if (!fs.existsSync(path.join(PG, 'pg.ready'))) throw new Error('Postgres lokal tidak siap');
    const fix = spawnSync(process.execPath, [path.join(PG, 'fix.js')], { cwd: PG, encoding: 'utf8' });
    if (fix.status !== 0) throw new Error('fix.js gagal: ' + fix.stderr);
    const { Client } = require('pg');
    const c = new Client(DB); await c.connect();
    await c.query("INSERT INTO users (username, password, nama, role, is_active) SELECT 'peneliti', $1, 'Peneliti', 'superadmin', true WHERE NOT EXISTS (SELECT 1 FROM users WHERE username='peneliti')", [require('bcryptjs').hashSync('password', 10)]);
    await c.end();

    console.log('> backend uji (port %d)...', BE_PORT);
    anak.push(spawn(process.execPath, ['-r', path.join(PG, 'preload.js'), 'src/app.js'], {
      cwd: BE_DIR, stdio: 'ignore',
      env: { ...process.env, NODE_ENV: 'development', PORT: String(BE_PORT), DATABASE_URL: DB, JWT_SECRET: crypto.randomBytes(48).toString('hex'), FRONTEND_URL: FE_URL },
    }));
    await siap(`http://localhost:${BE_PORT}/api/health`, 'backend');
    await tunggu(12000); // hitung ulang harian saat start (10 dtk)

    if (!bawaPW.some((a) => /lanjutan/.test(a))) for (const f of ['uji-so-baris.json']) { try { fs.rmSync(path.join(ROOT, 'hasil', f)); } catch { /* tidak ada */ } }
    console.log('> playwright test (uji-so-browser)...\n');
    const pw = spawnSync(process.execPath, [path.join(ROOT, 'node_modules/@playwright/test/cli.js'), 'test', '-c', path.join(ROOT, 'uji-so-browser/playwright.config.js'), ...bawaPW], {
      cwd: ROOT, stdio: 'inherit',
      env: { ...process.env, SIMO_FE_URL: FE_URL, SIMO_BE_URL: `http://localhost:${BE_PORT}`, SIMO_DB: DB },
    });
    kode = pw.status ?? 1;
  } catch (e) {
    console.error('GAGAL:', e.message);
  } finally {
    await bersihkan();
  }
  process.exit(kode);
})();
