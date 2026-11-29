// Uji Boundary Value Analysis + skenario black box Bab III (Tabel 3.3 s.d. 3.15) lewat API.
//   node bva/jalankan-bva.js        (dari folder qa-tools)
// Aman: Postgres lokal sementara (port 54329, dibuat bersih) + backend uji port 8042. Tidak menyentuh Neon.
// Hasil: hasil/bva-hasil.md dan hasil/bva-hasil.json
const { spawn, spawnSync } = require('child_process');
const fs = require('fs');
const path = require('path');
const crypto = require('crypto');

const ROOT = path.join(__dirname, '..');
const REPO = path.join(ROOT, '..');
const PG = path.join(ROOT, 'pgenv');
const DB = 'postgresql://qa:qa@localhost:54329/simo_qa';
const PORT = 8042, BASE = `http://localhost:${PORT}`;
const tunggu = (ms) => new Promise((r) => setTimeout(r, ms));
const anak = [];
const hasil = [];

// status: LULUS / GAGAL / TIDAK DIUJI. pesanNaskah: teks pesan yang ditulis di naskah (dibandingkan terpisah).
function rec(tabel, id, skenario, harapan, ok, aktual, pesanNaskah, pesanAktual) {
  const status = ok === null ? 'TIDAK DIUJI' : ok ? 'LULUS' : 'GAGAL';
  let pesanSama = null;
  if (pesanNaskah) pesanSama = !!pesanAktual && pesanAktual.toLowerCase().includes(pesanNaskah.toLowerCase());
  hasil.push({ tabel, id, skenario, harapan, status, aktual, pesanNaskah: pesanNaskah || null, pesanAktual: pesanAktual || null, pesanSama });
  console.log(`${status.padEnd(11)} | ${id} | ${skenario} -> ${aktual}${pesanNaskah ? ` | pesan naskah "${pesanNaskah}" ${pesanSama ? 'SAMA' : 'BEDA'}` : ''}`);
}

async function call(m, p, { t, body } = {}) {
  const h = {};
  if (t) h.Authorization = 'Bearer ' + t;
  if (body !== undefined) h['Content-Type'] = 'application/json';
  const r = await fetch(BASE + p, { method: m, headers: h, body: body !== undefined ? JSON.stringify(body) : undefined });
  const txt = await r.text(); let j = null; try { j = JSON.parse(txt); } catch { /* bukan JSON */ }
  return { s: r.status, j, msg: j?.message || '' };
}
const tgl = (d = 0) => { const x = new Date(Date.now() + 7 * 3600e3 + d * 864e5); return x.toISOString().slice(0, 10); };
const acak = () => Math.random().toString(36).slice(2, 7);

async function bersihkan() {
  for (const p of anak) { try { p.kill(); } catch { /* sudah mati */ } }
  fs.writeFileSync(path.join(PG, 'pg.stop'), '');
  await tunggu(3000);
  for (const f of ['pg.stop', 'pg.ready']) { try { fs.rmSync(path.join(PG, f)); } catch { /* tidak ada */ } }
}

(async () => {
  let db;
  try {
    console.log('> Postgres lokal sementara…');
    for (const f of ['pg.ready', 'pg.stop']) { try { fs.rmSync(path.join(PG, f)); } catch { /* tidak ada */ } }
    fs.rmSync(path.join(PG, 'data'), { recursive: true, force: true });
    anak.push(spawn(process.execPath, [path.join(PG, 'up.js')], { cwd: PG, stdio: 'ignore' }));
    for (let i = 0; i < 120 && !fs.existsSync(path.join(PG, 'pg.ready')); i++) await tunggu(1000);
    if (!fs.existsSync(path.join(PG, 'pg.ready'))) throw new Error('Postgres lokal tidak siap');
    const fix = spawnSync(process.execPath, [path.join(PG, 'fix.js')], { cwd: PG, encoding: 'utf8' });
    if (fix.status !== 0) throw new Error('fix.js gagal: ' + fix.stderr);

    const { Client } = require('pg');
    const bcrypt = require('bcryptjs');
    db = new Client(DB); await db.connect();
    const q = async (s, p) => (await db.query(s, p)).rows;
    await q(`INSERT INTO users (username, password, nama, role, is_active) VALUES ('akun_nonaktif', $1, 'Akun Nonaktif', 'staf', false)`, [bcrypt.hashSync('password', 10)]);

    console.log('> backend uji (port %d)…', PORT);
    anak.push(spawn(process.execPath, ['-r', path.join(PG, 'preload.js'), 'src/app.js'], {
      cwd: path.join(REPO, 'backend'), stdio: 'ignore',
      env: { ...process.env, NODE_ENV: 'test', PORT: String(PORT), DATABASE_URL: DB, JWT_SECRET: crypto.randomBytes(48).toString('hex'), FRONTEND_URL: 'http://localhost:3010' },
    }));
    let siap = false;
    for (let i = 0; i < 60 && !siap; i++) { try { siap = (await fetch(BASE + '/api/health')).ok; } catch { await tunggu(500); } }
    if (!siap) throw new Error('backend uji tidak siap');

    // ================= Modul Login (Tabel 3.4)
    const T34 = 'Tabel 3.4 Login';
    let r = await call('POST', '/api/auth/login', { body: { username: 'admin', password: 'password' } });
    const ADMIN = r.j?.data?.token;
    rec(T34, 'TC_LOGIN_01', 'Login username + password valid, akun aktif', 'Berhasil, diarahkan sesuai role', r.s === 200 && !!ADMIN && r.j?.data?.user?.role === 'admin', `status ${r.s}, role ${r.j?.data?.user?.role}`);
    r = await call('POST', '/api/auth/login', { body: { username: 'staf1', password: 'password' } });
    const STAF = r.j?.data?.token;
    r = await call('POST', '/api/auth/login', { body: { username: 'admin', password: 'salah123' } });
    rec(T34, 'TC_LOGIN_02', 'Password salah', 'Gagal, "Username atau password salah"', r.s === 401, `status ${r.s}`, 'Username atau password salah', r.msg);
    const pesanSalah = r.msg;
    r = await call('POST', '/api/auth/login', { body: { username: 'tidak_terdaftar_xyz', password: 'password' } });
    rec(T34, 'TC_LOGIN_03', 'Username tidak terdaftar', 'Gagal, pesan sama dengan password salah', r.s === 401 && r.msg === pesanSalah, `status ${r.s}, pesan sama: ${r.msg === pesanSalah}`, 'Username atau password salah', r.msg);
    r = await call('POST', '/api/auth/login', { body: { username: '', password: 'password' } });
    rec(T34, 'TC_LOGIN_04', 'Username dikosongkan', 'Gagal, "Username tidak boleh kosong"', r.s === 400, `status ${r.s} (backend); form di layar: "Username wajib diisi"`, 'Username tidak boleh kosong', r.msg + ' | form: Username wajib diisi');
    r = await call('POST', '/api/auth/login', { body: { username: 'admin', password: '' } });
    rec(T34, 'TC_LOGIN_05', 'Password dikosongkan', 'Gagal, "Password tidak boleh kosong"', r.s === 400, `status ${r.s} (backend); form di layar: "Password wajib diisi"`, 'Password tidak boleh kosong', r.msg + ' | form: Password wajib diisi');
    r = await call('POST', '/api/auth/login', { body: { username: 'akun_nonaktif', password: 'password' } });
    rec(T34, 'TC_LOGIN_06', 'Akun is_active = false, kredensial benar', 'Gagal, "Akun nonaktif, hubungi admin"', r.s === 401, `status ${r.s}`, 'Akun nonaktif, hubungi admin', r.msg);
    rec(T34, 'TC_LOGIN_07', 'Login Google OAuth akun terdaftar', 'Berhasil login', null, 'butuh akun Google asli + domain HTTPS; tidak bisa otomatis di DB lokal (uji manual di app.simoo.online)');
    const s1 = await call('GET', '/api/supplier', { t: STAF });
    const s2 = await call('GET', '/api/users', { t: STAF });
    const s3 = await call('PUT', '/api/pengaturan', { t: STAF, body: { default_service_level: 95 } });
    rec(T34, 'TC_LOGIN_08', 'Staf meminta data halaman admin (Supplier, Manajemen User, Pengaturan)', 'Ditolak backend', s1.s === 403 && s2.s === 403 && s3.s === 403, `supplier ${s1.s}, users ${s2.s}, ubah pengaturan ${s3.s}; Reorder: halaman dijaga di frontend (e2e 02-hak-akses)`);

    // ================= Data master
    const opsi = await call('GET', '/api/obat/opsi', { t: ADMIN });
    const kat = opsi.j?.data?.kategori?.[0]?.nama || opsi.j?.data?.kategori?.[0] || 'Tablet';
    const sat = opsi.j?.data?.satuan?.[0]?.nama || opsi.j?.data?.satuan?.[0] || 'Tablet';
    const buatObat = (extra = {}) => call('POST', '/api/obat', { t: ADMIN, body: { nama: 'Obat BVA ' + acak(), kategori: kat, satuan: sat, satuan_per_dus: 10, harga_beli: 10000, harga_jual: 15000, ...extra } });
    const buatSup = (extra = {}) => call('POST', '/api/supplier', { t: ADMIN, body: { nama: 'PBF BVA ' + acak(), telepon: '0811', lead_time_avg: 2, biaya_pesan: 50000, ...extra } });
    const obatDb = async (id) => (await q('SELECT * FROM obat WHERE id=$1', [id]))[0];

    const T36 = 'Tabel 3.6 BVA Data Master';
    for (const [no, v, valid, ket] of [[1, 0, false, 'BLB'], [2, 1, true, 'LB'], [3, 2, true, 'ALB']]) {
      r = await buatSup({ lead_time_avg: v });
      rec(T36, `BVA-3.6-${no}`, `Lead Time supplier = ${v}`, valid ? 'Valid (diterima)' : 'Invalid (ditolak)', valid ? r.s === 201 || r.s === 200 : r.s === 400, `status ${r.s}${r.s >= 400 ? ', ' + r.msg : ''} (${ket})`);
      if (no === 1) rec('Tabel 3.7 Data Master', 'TC_SUP_01', 'Lead Time supplier = 0', 'Gagal, "Lead Time minimal 1 hari"', r.s === 400, `status ${r.s} (backend); form di layar: "Lead time minimal 1 hari"`, 'Lead Time minimal 1 hari', r.msg + ' | form: Lead time minimal 1 hari');
    }
    for (const [no, v, valid, ket] of [[4, 0, false, 'BLB'], [5, 1, true, 'LB'], [6, 99, true, 'BUB'], [7, 100, true, 'UB'], [8, 101, false, 'AUB']]) {
      r = await call('PUT', '/api/pengaturan', { t: ADMIN, body: { default_service_level: v } });
      rec(T36, `BVA-3.6-${no}`, `Service level = ${v}`, valid ? 'Valid' : 'Invalid', valid ? r.s === 200 : r.s === 400, `status ${r.s}${r.s >= 400 ? ', ' + r.msg : ''} (${ket})`);
      if (no === 8) rec('Tabel 3.7 Data Master', 'TC_SET_01', 'Service level = 101', 'Gagal, "Service level maksimal 100%"', r.s === 400, `status ${r.s}`, 'Service level maksimal 100%', r.msg);
    }
    await call('PUT', '/api/pengaturan', { t: ADMIN, body: { default_service_level: 95 } });
    for (const [no, v, valid, ket] of [[9, 0, false, 'BLB'], [10, 1, true, 'LB']]) {
      r = await buatObat({ satuan_per_dus: v });
      rec(T36, `BVA-3.6-${no}`, `Isi per Dus = ${v}`, valid ? 'Valid' : 'Invalid', valid ? r.s === 201 : r.s === 400, `status ${r.s}${r.s >= 400 ? ', ' + r.msg : ''} (${ket})`);
    }

    const T37 = 'Tabel 3.7 Data Master';
    // Isian sama dengan form Tambah Obat (form tidak punya kolom stok).
    r = await buatObat();
    const ob1 = r.j?.data;
    rec(T37, 'TC_OBAT_01', 'Tambah obat data valid', 'Tersimpan, kode OBT-XXX otomatis', r.s === 201 && /^OBT-\d{3,}$/.test(ob1?.kode || ''), `status ${r.s}, kode ${ob1?.kode}`);
    const r2 = await buatObat({ nama: '' });
    rec(T37, 'TC_OBAT_02', 'Nama obat dikosongkan', 'Gagal, "Nama obat tidak boleh kosong"', r2.s === 400, `status ${r2.s} (backend); form di layar: "Nama obat wajib diisi"`, 'Nama obat tidak boleh kosong', r2.msg + ' | form: Nama obat wajib diisi');
    const stokApi = (await buatObat({ stok: 999 })).j?.data;
    rec(T37, 'TC_OBAT_03', 'Obat baru (isian form, tanpa kolom stok) lalu cek stok awal', 'Stok 0', ob1 && Number((await obatDb(ob1.id)).stok) === 0, `stok tersimpan ${ob1 ? (await obatDb(ob1.id)).stok : '-'}; catatan: bila API dikirim langsung field stok=999, tersimpan ${stokApi ? (await obatDb(stokApi.id)).stok : '-'} (jalur di luar form)`);
    const d1 = await call('GET', `/api/obat/${ob1.id}`, { t: ADMIN });
    const belum = (v) => v == null || Number(v) <= 0; // layar menulis "belum bisa dihitung" bila null atau 0
    rec(T37, 'TC_OBAT_04', 'Obat baru tanpa penjualan', 'EOQ/SS/ROP belum ada, status Aman', belum(d1.j?.data?.eoq) && belum(d1.j?.data?.rop) && belum(d1.j?.data?.safety_stock) && d1.j?.data?.status === 'AMAN', `eoq ${d1.j?.data?.eoq}, ss ${d1.j?.data?.safety_stock}, rop ${d1.j?.data?.rop} (layar: "belum bisa dihitung"), status ${d1.j?.data?.status}`);

    // ================= Data uji transaksi: cut-off 9 hari lalu (jendela 10 hari)
    await call('PUT', '/api/pengaturan', { t: ADMIN, body: { tanggal_cutoff: tgl(-9) } });
    const supA = (await buatSup({ lead_time_avg: 2, biaya_pesan: 50000 })).j?.data;
    let faktur = 0;
    const masuk = (items, extra = {}, t = ADMIN) => call('POST', '/api/barang-masuk/bulk', { t, body: { tanggal: tgl(-9), supplier_id: supA.id, no_faktur: 'FBVA-' + (++faktur) + '-' + acak(), items, ...extra } });
    const item = (obat_id, extra = {}) => ({ obat_id, jumlah_dus: 5, no_batch: 'B' + acak(), expired_batch: tgl(400), harga_beli_dus: 100000, ...extra });
    const obatBaru = async () => (await buatObat()).j?.data;

    // ================= Stok masuk BVA (Tabel 3.9)
    const T39 = 'Tabel 3.9 BVA Stok Masuk';
    const obBM = await obatBaru();
    const bvaBM = [
      [1, { jumlah_dus: 0 }, {}, false, 'Jumlah Dus = 0', 'BLB'], [2, { jumlah_dus: 1 }, {}, true, 'Jumlah Dus = 1', 'LB'], [3, { jumlah_dus: 2 }, {}, true, 'Jumlah Dus = 2', 'ALB'],
      [4, {}, { ppn_pct: -1 }, false, 'PPN = -1', 'BLB'], [5, {}, { ppn_pct: 100 }, true, 'PPN = 100', 'UB'], [6, {}, { ppn_pct: 101 }, false, 'PPN = 101', 'AUB'],
      [7, { biaya_simpan_pct: -1 }, {}, false, 'Biaya Simpan = -1', 'BLB'], [8, { biaya_simpan_pct: 0 }, {}, true, 'Biaya Simpan = 0', 'LB'],
      [9, { biaya_simpan_pct: 100 }, {}, true, 'Biaya Simpan = 100', 'UB'], [10, { biaya_simpan_pct: 101 }, {}, false, 'Biaya Simpan = 101', 'AUB'],
    ];
    for (const [no, it, ext, valid, nama, ket] of bvaBM) {
      const stokAwal = Number((await obatDb(obBM.id)).stok);
      r = await masuk([item(obBM.id, it)], ext);
      const stokAkhir = Number((await obatDb(obBM.id)).stok);
      const ok = valid ? (r.s === 201 || r.s === 200) && stokAkhir > stokAwal : r.s === 400 && stokAkhir === stokAwal;
      rec(T39, `BVA-3.9-${no}`, nama, valid ? 'Valid' : 'Invalid', ok, `status ${r.s}, stok ${stokAwal}->${stokAkhir}${r.s >= 400 ? ', ' + r.msg : ''} (${ket})`);
      if (no === 1) rec('Tabel 3.10 Stok Masuk', 'TC_BM_04', 'Jumlah Dus = 0', 'Gagal, "Jumlah dus minimal 1"', ok, `status ${r.s}`, 'Jumlah dus minimal 1', r.msg);
      if (no === 10) rec('Tabel 3.10 Stok Masuk', 'TC_BM_08', 'Biaya Simpan = 101', 'Gagal, "Biaya simpan harus antara 0 sampai 100"', ok, `status ${r.s}`, 'Biaya simpan harus antara 0 sampai 100', r.msg);
    }

    // ================= Stok masuk skenario (Tabel 3.10)
    const T310 = 'Tabel 3.10 Stok Masuk';
    const obM1 = await obatBaru();
    r = await masuk([item(obM1.id, { jumlah_dus: 3 })]);
    rec(T310, 'TC_BM_01', 'Stok masuk 1 item valid (3 dus x 10)', 'Stok bertambah, transaksi tersimpan', r.s === 201 && Number((await obatDb(obM1.id)).stok) === 30, `status ${r.s}, stok ${(await obatDb(obM1.id)).stok}`);
    const obM2 = await obatBaru(), obM3 = await obatBaru();
    r = await masuk([item(obM2.id, { jumlah_dus: 1 }), item(obM3.id, { jumlah_dus: 2 })]);
    rec(T310, 'TC_BM_02', 'Stok masuk bulk 2 item valid', 'Semua tersimpan, stok tiap obat terupdate', r.s === 201 && Number((await obatDb(obM2.id)).stok) === 10 && Number((await obatDb(obM3.id)).stok) === 20, `status ${r.s}, stok ${(await obatDb(obM2.id)).stok} dan ${(await obatDb(obM3.id)).stok}`);
    const fk = 'FBVA-ROLLBACK-' + acak();
    const stokSblm = Number((await obatDb(obM2.id)).stok);
    r = await call('POST', '/api/barang-masuk/bulk', { t: ADMIN, body: { tanggal: tgl(-9), supplier_id: supA.id, no_faktur: fk, items: [item(obM2.id, { jumlah_dus: 1 }), item(999999, { jumlah_dus: 1 })] } });
    const sisa = (await q('SELECT count(*)::int n FROM barang_masuk WHERE no_faktur=$1', [fk]))[0].n;
    rec(T310, 'TC_BM_03', 'Bulk, satu item tidak valid (obat tidak ada)', 'Seluruh transaksi rollback', r.s >= 400 && sisa === 0 && Number((await obatDb(obM2.id)).stok) === stokSblm, `status ${r.s}, baris tersimpan ${sisa}, stok ${stokSblm}->${(await obatDb(obM2.id)).stok}, ${r.msg}`);
    const obM5 = await obatBaru(); // harga_beli obat 10000 per satuan
    r = await masuk([item(obM5.id, { harga_beli_dus: undefined })]);
    const bm5 = (await q('SELECT harga_beli FROM barang_masuk WHERE obat_id=$1', [obM5.id]))[0];
    const o5 = await obatDb(obM5.id);
    rec(T310, 'TC_BM_05', 'Stok masuk tanpa harga beli', 'Backfill dari harga_beli obat terakhir', r.s === 201 && Number(bm5?.harga_beli) === 10000, `status ${r.s}, harga_beli baris transaksi ${bm5?.harga_beli}; harga_beli obat tetap ${o5.harga_beli} (tidak ditimpa). Sesuai kebijakan 17 Nov (suite HRG-01), beda dengan naskah`);
    const obM6 = await obatBaru();
    await masuk([item(obM6.id, { expired_batch: tgl(500) }), item(obM6.id, { expired_batch: tgl(200) })]);
    const ex6 = (await q("SELECT to_char(expired_terdekat,'YYYY-MM-DD') e FROM obat WHERE id=$1", [obM6.id]))[0].e;
    rec(T310, 'TC_BM_06', 'Stok masuk 2 batch (expired +500 dan +200 hari)', 'expired_terdekat = batch terdekat (FEFO)', ex6 === tgl(200), `expired_terdekat ${ex6}, harapan ${tgl(200)}`);

    // Obat X: data demand lengkap untuk BM_07/09/10 dan modul perhitungan
    const obX = await obatBaru();
    await masuk([item(obX.id, { jumlah_dus: 20 })]); // 200 satuan, harga per satuan 10000, H 20% = 2000
    const jualan = [3, 5, 2, 6, 4, 7, 1, 5, 3, 4];
    for (let i = 0; i < jualan.length; i++) await call('POST', '/api/barang-keluar', { t: ADMIN, body: { tanggal: tgl(-9 + i), obat_id: obX.id, jumlah: jualan[i], keterangan: 'Penjualan' } });
    let X = await obatDb(obX.id);
    const eoqRumus = (o) => { const D = +o.demand_tahunan, S = +o.biaya_pesan, H = +o.biaya_simpan; return D > 0 && S > 0 && H > 0 ? Math.ceil(+Math.sqrt(2 * D * S / H).toFixed(2)) : null; };
    const eoqH20 = Number(X.eoq);

    r = await masuk([item(obX.id, { jumlah_dus: 1, biaya_simpan_pct: 25 })]);
    X = await obatDb(obX.id);
    rec(T310, 'TC_BM_07', 'Biaya Simpan = 25%', 'H dihitung ulang, EOQ diperbarui', r.s === 201 && Math.abs(Number(X.biaya_simpan) - 2500) < 0.01 && Number(X.eoq) === eoqRumus(X) && Number(X.eoq) !== eoqH20, `H ${X.biaya_simpan} (harapan 2500), EOQ ${eoqH20}->${X.eoq}, rumus ${eoqRumus(X)}`);
    r = await masuk([item(obX.id, { jumlah_dus: 1, biaya_simpan_pct: 0 })]);
    X = await obatDb(obX.id);
    rec(T310, 'TC_BM_09', 'Biaya Simpan = 0%', 'Tersimpan, biaya simpan 0, EOQ tidak dihitung', r.s === 201 && Number(X.biaya_simpan) === 0 && X.eoq === null, `status ${r.s}, H ${X.biaya_simpan}, EOQ ${X.eoq}`);
    r = await masuk([item(obX.id, { jumlah_dus: 1 })]);
    X = await obatDb(obX.id);
    rec(T310, 'TC_BM_10', 'Biaya Simpan dikosongkan', 'Tersimpan, memakai 20%', r.s === 201 && Math.abs(Number(X.biaya_simpan) - 2000) < 0.01, `status ${r.s}, H ${X.biaya_simpan} (harapan 2000 = 20% x 10000)`);

    // ================= Modul perhitungan (Tabel 3.14)
    const T314 = 'Tabel 3.14 Perhitungan';
    rec(T314, 'TC_CALC_01', 'EOQ obat dengan D, S, H lengkap', 'EOQ = sqrt(2DS/H)', X.eoq !== null && Number(X.eoq) === eoqRumus(X), `D ${X.demand_tahunan}, S ${X.biaya_pesan}, H ${X.biaya_simpan} -> EOQ sistem ${X.eoq}, rumus ${eoqRumus(X)} (dibulatkan ke atas)`);
    const Z = 1.65, LT = 2;
    const ssRumus = Z * Number(X.std_dev_demand) * Math.sqrt(LT);
    const ropRumus = Math.ceil(+(Number(X.demand_harian) * LT + ssRumus).toFixed(2));
    rec(T314, 'TC_CALC_03', 'Safety stock dan ROP (SL 95%, Z 1,65, LT 2)', 'SS dan ROP sesuai rumus', Math.abs(Number(X.safety_stock) - ssRumus) < 0.01 && Number(X.rop) === ropRumus, `d ${X.demand_harian}, sigma ${X.std_dev_demand}; SS sistem ${X.safety_stock} vs rumus ${ssRumus.toFixed(4)}; ROP sistem ${X.rop} vs rumus ${ropRumus}`);

    const supNol = (await buatSup({ lead_time_avg: 2, biaya_pesan: 0 }));
    rec(T37, 'TC_SUP_02', 'Biaya pesan supplier = 0', 'Supplier tersimpan, EOQ tidak dihitung', supNol.s === 201, `status ${supNol.s} (cek EOQ di TC_CALC_02)`);
    const obZ = await obatBaru();
    await call('POST', '/api/barang-masuk/bulk', { t: ADMIN, body: { tanggal: tgl(-9), supplier_id: supNol.j.data.id, no_faktur: 'FBVA-S0-' + acak(), items: [item(obZ.id, { jumlah_dus: 10 })] } });
    for (let i = 0; i < 5; i++) await call('POST', '/api/barang-keluar', { t: ADMIN, body: { tanggal: tgl(-5 + i), obat_id: obZ.id, jumlah: 2 + i, keterangan: 'Penjualan' } });
    const Zo = await obatDb(obZ.id);
    rec(T314, 'TC_CALC_02', 'EOQ obat dengan biaya pesan S = 0', 'EOQ tidak dihitung; ROP tetap ada untuk saran cadangan', Zo.eoq === null && Number(Zo.rop) > 0, `S ${Zo.biaya_pesan}, EOQ ${Zo.eoq}, ROP ${Zo.rop}`);
    const hz = hasil.find((h) => h.id === 'TC_SUP_02'); if (hz && hz.status === 'LULUS' && Zo.eoq !== null) { hz.status = 'GAGAL'; hz.aktual += ', tetapi EOQ terhitung'; }

    // Status stok (Tabel 3.15): batas tiap status. Stok diset langsung di DB lokal.
    const rop = Math.ceil(Number(X.rop)), dLT = Math.ceil(+(Number(X.demand_harian) * LT).toFixed(2));
    const cekStatus = async (stok) => { await q('UPDATE obat SET stok=$1 WHERE id=$2', [stok, obX.id]); return (await call('GET', `/api/obat/${obX.id}`, { t: ADMIN })).j?.data?.status; };
    const kasus = [[rop - 1, 'HARUS_REORDER'], [rop, 'HARUS_REORDER'], [rop + 1, 'MENDEKATI_ROP'], [rop + dLT, 'MENDEKATI_ROP'], [rop + dLT + 1, 'AMAN']];
    const keluaran = [];
    for (const [s, harap] of kasus) keluaran.push([s, harap, await cekStatus(s)]);
    rec(T314, 'TC_CALC_04', `Status stok di batas (ROP ${rop}, d x LT ${dLT})`, 'Sesuai Tabel 3.15', keluaran.every(([, h, a]) => h === a), keluaran.map(([s, h, a]) => `stok ${s}: ${a}${h === a ? '' : ' (harap ' + h + ')'}`).join('; '));

    // ================= Stok keluar BVA (Tabel 3.12): stok tersedia 50
    const T312 = 'Tabel 3.12 BVA Stok Keluar';
    for (const [no, v, valid, ket] of [[1, 0, false, 'BLB'], [2, 1, true, 'LB'], [3, 49, true, 'BUB'], [4, 50, true, 'UB'], [5, 51, false, 'AUB']]) {
      const ob = await obatBaru();
      await masuk([item(ob.id, { jumlah_dus: 5 })]); // 50 satuan
      r = await call('POST', '/api/barang-keluar', { t: ADMIN, body: { tanggal: tgl(), obat_id: ob.id, jumlah: v, keterangan: 'Penjualan' } });
      const st = Number((await obatDb(ob.id)).stok);
      const ok = valid ? r.s === 201 && st === 50 - v : r.s === 400 && st === 50;
      rec(T312, `BVA-3.12-${no}`, `Jumlah = ${v} (stok 50)`, valid ? 'Valid' : 'Invalid', ok, `status ${r.s}, stok 50->${st}${r.s >= 400 ? ', ' + r.msg : ''} (${ket})`);
      if (no === 5) rec('Tabel 3.13 Stok Keluar', 'TC_BK_02', 'Jumlah melebihi stok (51 dari 50)', 'Gagal, "Stok tidak mencukupi"', ok, `status ${r.s}`, 'Stok tidak mencukupi', r.msg);
    }

    // ================= Stok keluar skenario (Tabel 3.13)
    const T313 = 'Tabel 3.13 Stok Keluar';
    const obK = await obatBaru();
    await masuk([item(obK.id, { jumlah_dus: 10 })]);
    const k0 = await obatDb(obK.id);
    r = await call('POST', '/api/barang-keluar', { t: ADMIN, body: { tanggal: tgl(-1), obat_id: obK.id, jumlah: 8, keterangan: 'Penjualan' } });
    const k1 = await obatDb(obK.id);
    rec(T313, 'TC_BK_01', 'Stok keluar Penjualan', 'Stok berkurang, demand dan EOQ/ROP dihitung ulang', r.s === 201 && Number(k1.stok) === Number(k0.stok) - 8 && Number(k1.demand_harian) > 0 && k1.rop !== null && k1.eoq !== null, `stok ${k0.stok}->${k1.stok}, d ${k0.demand_harian}->${k1.demand_harian}, EOQ ${k1.eoq}, ROP ${k1.rop}`);
    r = await call('POST', '/api/barang-keluar', { t: ADMIN, body: { tanggal: tgl(), obat_id: obK.id, jumlah: 5, keterangan: 'Retur' } });
    const k2 = await obatDb(obK.id);
    rec(T313, 'TC_BK_03', 'Stok keluar Retur', 'Stok berkurang, Retur tidak masuk demand', r.s === 201 && Number(k2.stok) === Number(k1.stok) - 5 && Number(k2.demand_harian) === Number(k1.demand_harian), `stok ${k1.stok}->${k2.stok}, d ${k1.demand_harian}->${k2.demand_harian}`);

    // BK_04 + CALC_05: jual sampai stok <= ROP
    await q('UPDATE obat SET stok=$1 WHERE id=$2', [rop + dLT + 5, obX.id]);
    const jual = (rop + dLT + 5) - rop; // sisa stok = ROP
    r = await call('POST', '/api/barang-keluar', { t: ADMIN, body: { tanggal: tgl(), obat_id: obX.id, jumlah: jual, keterangan: 'Lainnya' } });
    const Xs = await call('GET', `/api/obat/${obX.id}`, { t: ADMIN });
    const ringkas = await call('GET', '/api/dashboard/summary', { t: ADMIN });
    const ra = await call('GET', '/api/obat/reorder-alert', { t: ADMIN });
    const diAlert = JSON.stringify(ra.j?.data || []).includes(`"id":${obX.id},`);
    rec(T313, 'TC_BK_04', 'Stok keluar membuat stok <= ROP', 'Status Harus Reorder tampil di dashboard', r.s === 201 && Xs.j?.data?.status === 'HARUS_REORDER' && JSON.stringify(ringkas.j?.data || {}).length > 2, `stok ${Xs.j?.data?.stok}, ROP ${Xs.j?.data?.rop}, status ${Xs.j?.data?.status}; ringkasan dashboard status ${ringkas.s}`);
    rec(T314, 'TC_CALC_05', 'Stok = ROP', 'Muncul di notifikasi lonceng / Reorder (Harus Reorder)', diAlert && Xs.j?.data?.status === 'HARUS_REORDER', `reorder-alert status ${ra.s}, obat ada di daftar: ${diAlert}`);
    rec(T314, 'TC_CALC_06', 'Admin membuat Surat Pesanan PDF dari keranjang Reorder', 'PDF terbentuk per supplier', null, 'PDF dibuat di browser (frontend), tidak lewat API; perlu uji manual/Playwright');

    // BK_05: admin edit transaksi lampau
    const bkLama = (await q("SELECT id, jumlah FROM barang_keluar WHERE obat_id=$1 AND keterangan='Penjualan' ORDER BY tanggal LIMIT 1", [obK.id]))[0];
    const sk0 = Number((await obatDb(obK.id)).stok);
    r = await call('PUT', `/api/barang-keluar/${bkLama.id}`, { t: ADMIN, body: { tanggal: tgl(-1), jumlah: 3, keterangan: 'Penjualan' } });
    const sk1 = Number((await obatDb(obK.id)).stok);
    rec(T313, 'TC_BK_05', `Admin edit stok keluar lampau (jumlah ${bkLama.jumlah} -> 3)`, 'Efek lama dibalik, efek baru diterapkan', r.s === 200 && sk1 === sk0 + Number(bkLama.jumlah) - 3, `status ${r.s}, stok ${sk0}->${sk1} (harap ${sk0 + Number(bkLama.jumlah) - 3})${r.s >= 400 ? ', ' + r.msg : ''}`);

    // BK_06: hapus stok masuk yang stoknya sudah terpakai
    const obH = await obatBaru();
    await masuk([item(obH.id, { jumlah_dus: 1 })]);
    await call('POST', '/api/barang-keluar', { t: ADMIN, body: { tanggal: tgl(), obat_id: obH.id, jumlah: 8, keterangan: 'Penjualan' } });
    const bmH = (await q('SELECT id FROM barang_masuk WHERE obat_id=$1', [obH.id]))[0];
    const sh0 = Number((await obatDb(obH.id)).stok);
    r = await call('DELETE', `/api/barang-masuk/${bmH.id}`, { t: ADMIN });
    const masihAda = (await q('SELECT count(*)::int n FROM barang_masuk WHERE id=$1', [bmH.id]))[0].n === 1;
    rec(T313, 'TC_BK_06', 'Admin hapus stok masuk yang stoknya sudah terjual (stok jadi minus)', 'Gagal, rollback, pesan sebagian stok terpakai', r.s >= 400 && masihAda && Number((await obatDb(obH.id)).stok) === sh0, `status ${r.s}, baris masih ada ${masihAda}, stok ${sh0}->${(await obatDb(obH.id)).stok}, ${r.msg}`);

    // BK_07 / BK_08: pembatalan staf
    const obS = await obatBaru();
    await masuk([item(obS.id, { jumlah_dus: 2 })]);
    const ks1 = await call('POST', '/api/barang-keluar', { t: STAF, body: { tanggal: tgl(), obat_id: obS.id, jumlah: 4, keterangan: 'Penjualan' } });
    const ss0 = Number((await obatDb(obS.id)).stok);
    r = await call('DELETE', `/api/barang-keluar/${ks1.j?.data?.id}`, { t: STAF });
    const ss1 = Number((await obatDb(obS.id)).stok);
    rec(T313, 'TC_BK_07', 'Staf batalkan stok keluar miliknya < 10 menit', 'Terhapus, stok kembali', r.s === 200 && ss1 === ss0 + 4, `status ${r.s}, stok ${ss0}->${ss1}`);
    const ks2 = await call('POST', '/api/barang-keluar', { t: STAF, body: { tanggal: tgl(), obat_id: obS.id, jumlah: 4, keterangan: 'Penjualan' } });
    await q("UPDATE barang_keluar SET created_at = NOW() - interval '11 minutes' WHERE id=$1", [ks2.j?.data?.id]);
    const ss2 = Number((await obatDb(obS.id)).stok);
    r = await call('DELETE', `/api/barang-keluar/${ks2.j?.data?.id}`, { t: STAF });
    rec(T313, 'TC_BK_08', 'Staf batalkan stok keluar miliknya > 10 menit (11 menit)', 'Gagal, batas waktu sudah lewat', r.s === 403 && Number((await obatDb(obS.id)).stok) === ss2, `status ${r.s}, stok tetap ${ss2}`, 'batas waktu', r.msg);

    // TC_LOGIN_09: staf tidak melihat harga beli/biaya
    const so = await call('GET', `/api/obat/${obX.id}`, { t: STAF });
    const sbm = await call('GET', '/api/barang-masuk', { t: STAF });
    const uang = (o) => Object.keys(o || {}).filter((k) => /harga_beli|biaya|total_biaya|nilai|subtotal/.test(k));
    const k1x = uang(so.j?.data), k2x = [...new Set((sbm.j?.data || []).flatMap(uang))];
    rec(T34, 'TC_LOGIN_09', 'Staf membuka detail obat dan riwayat stok masuk', 'Harga beli dan biaya tidak ditampilkan', so.s === 200 && sbm.s === 200 && k1x.length === 0 && k2x.length === 0, `detail obat status ${so.s}, kolom uang: [${k1x}]; riwayat stok masuk status ${sbm.s}, kolom uang: [${k2x}]`);
  } catch (e) {
    console.error('GAGAL JALAN:', e.stack || e.message);
  } finally {
    try { await db?.end(); } catch { /* sudah tutup */ }
    await bersihkan();
  }

  // ================= Laporan
  const urut = ['Tabel 3.4 Login', 'Tabel 3.6 BVA Data Master', 'Tabel 3.7 Data Master', 'Tabel 3.9 BVA Stok Masuk', 'Tabel 3.10 Stok Masuk', 'Tabel 3.12 BVA Stok Keluar', 'Tabel 3.13 Stok Keluar', 'Tabel 3.14 Perhitungan'];
  const bersih = (s) => String(s ?? '').replace(/\|/g, '/');
  let md = `# Hasil uji BVA dan skenario black box (Bab III)\n\nDijalankan ${new Date().toLocaleString('id-ID', { timeZone: 'Asia/Jakarta' })} WIB, Postgres lokal sementara (bukan Neon), lewat API backend. Uji lewat browser di app.simoo.online: lihat uji-browser-production.md (bukti di bukti-browser/).\n\n`;
  const sp = hasil.filter((h) => h.status === 'LULUS').length, sg = hasil.filter((h) => h.status === 'GAGAL').length, sn = hasil.filter((h) => h.status === 'TIDAK DIUJI').length;
  md += `Ringkas: ${sp} lulus, ${sg} gagal, ${sn} tidak diuji otomatis, dari ${hasil.length}. N = ${sp}/${sp + sg} = ${((sp / Math.max(1, sp + sg)) * 100).toFixed(1)}% (yang dieksekusi).\n\n`;
  for (const t of urut) {
    const rows = hasil.filter((h) => h.tabel === t);
    if (!rows.length) continue;
    md += `## ${t}\n\n| ID | Skenario | Harapan | Hasil aktual | Status | Pesan naskah vs aplikasi |\n|---|---|---|---|---|---|\n`;
    for (const h of rows) md += `| ${h.id} | ${bersih(h.skenario)} | ${bersih(h.harapan)} | ${bersih(h.aktual)} | ${h.status} | ${h.pesanNaskah ? (h.pesanSama ? 'sama' : `BEDA: aplikasi "${bersih(h.pesanAktual)}"`) : '-'} |\n`;
    md += '\n';
  }
  fs.mkdirSync(path.join(ROOT, 'hasil'), { recursive: true });
  fs.writeFileSync(path.join(ROOT, 'hasil', 'bva-hasil.md'), md);
  fs.writeFileSync(path.join(ROOT, 'hasil', 'bva-hasil.json'), JSON.stringify(hasil, null, 2));
  console.log(`\nRINGKAS: ${sp} lulus, ${sg} gagal, ${sn} tidak diuji, dari ${hasil.length}. Laporan: hasil/bva-hasil.md`);
  process.exit(sg ? 1 : 0);
})();
