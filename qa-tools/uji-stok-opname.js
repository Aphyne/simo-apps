// Uji API Stok Opname (docs/spec/stok-opname.md, AC-SO-02,03,05..17). Satu perintah, dari folder qa-tools:
//   node uji-stok-opname.js
// Aman: Postgres lokal sementara (54329, dibuat bersih) + backend uji port 8052. Tidak menyentuh Neon.
// Tidak diuji di sini (butuh browser): AC-SO-01 (menu), AC-SO-04 (form), AC-SO-18 (UI/aksesibilitas).
const { spawn, spawnSync } = require('child_process');
const fs = require('fs');
const path = require('path');
const crypto = require('crypto');
const ROOT = __dirname, REPO = path.join(ROOT, '..'), PG = path.join(ROOT, 'pgenv');
const DB = 'postgresql://qa:qa@localhost:54329/simo_qa';
const PORT = 8052, BASE = `http://localhost:${PORT}`;
const tunggu = (ms) => new Promise((r) => setTimeout(r, ms));
const anak = [];
let lulus = 0, gagal = 0;
function rec(ac, nama, ok, detail) {
  ok ? lulus++ : gagal++;
  console.log(`${ok ? 'LULUS' : 'GAGAL'} | ${ac} | ${nama}${detail ? ' -> ' + detail : ''}`);
}
async function call(m, p, { t, body } = {}) {
  const h = {};
  if (t) h.Authorization = 'Bearer ' + t;
  if (body !== undefined) h['Content-Type'] = 'application/json';
  const r = await fetch(BASE + p, { method: m, headers: h, body: body !== undefined ? JSON.stringify(body) : undefined });
  const txt = await r.text(); let j = null; try { j = JSON.parse(txt); } catch { /* bukan JSON */ }
  return { s: r.status, j, txt };
}
async function bersihkan() {
  for (const p of anak) { try { p.kill(); } catch { /* sudah mati */ } }
  fs.writeFileSync(path.join(PG, 'pg.stop'), '');
  await tunggu(3000);
  for (const f of ['pg.stop', 'pg.ready']) { try { fs.rmSync(path.join(PG, f)); } catch { /* tidak ada */ } }
}

(async () => {
  let db, kode = 1;
  try {
    for (const f of ['pg.ready', 'pg.stop']) { try { fs.rmSync(path.join(PG, f)); } catch { /* tidak ada */ } }
    fs.rmSync(path.join(PG, 'data'), { recursive: true, force: true });
    anak.push(spawn(process.execPath, [path.join(PG, 'up.js')], { cwd: PG, stdio: 'ignore' }));
    for (let i = 0; i < 120 && !fs.existsSync(path.join(PG, 'pg.ready')); i++) await tunggu(1000);
    if (!fs.existsSync(path.join(PG, 'pg.ready'))) throw new Error('Postgres lokal tidak siap');
    const fix = spawnSync(process.execPath, [path.join(PG, 'fix.js')], { cwd: PG, encoding: 'utf8' });
    if (fix.status !== 0) throw new Error('fix.js gagal');
    const { Client } = require('pg');
    db = new Client(DB); await db.connect();
    const q = async (s, p) => (await db.query(s, p)).rows;
    await q("INSERT INTO users (username, password, nama, role, is_active) SELECT 'peneliti', $1, 'Peneliti', 'superadmin', true WHERE NOT EXISTS (SELECT 1 FROM users WHERE username='peneliti')", [require('bcryptjs').hashSync('password', 10)]);
    anak.push(spawn(process.execPath, ['-r', path.join(PG, 'preload.js'), 'src/app.js'], {
      cwd: path.join(REPO, 'backend'), stdio: 'ignore',
      env: { ...process.env, NODE_ENV: 'test', PORT: String(PORT), DATABASE_URL: DB, JWT_SECRET: crypto.randomBytes(48).toString('hex'), FRONTEND_URL: 'http://localhost:3010' },
    }));
    let siap = false;
    for (let i = 0; i < 60 && !siap; i++) { try { siap = (await fetch(BASE + '/api/health')).ok; } catch { await tunggu(500); } }
    if (!siap) throw new Error('backend uji tidak siap');

    const tok = async (u) => (await call('POST', '/api/auth/login', { body: { username: u, password: 'password' } })).j?.data?.token;
    const ADMIN = await tok('admin'), STAF = await tok('staf1'), SUPER = await tok('peneliti');
    if (!ADMIN || !STAF || !SUPER) throw new Error('login uji gagal: admin=' + !!ADMIN + ' staf=' + !!STAF + ' peneliti=' + !!SUPER);
    const adminId = (await q("select id from users where username='admin'"))[0].id;

    const buatObat = async (nama, stok) => {
      const r = await call('POST', '/api/obat', { t: ADMIN, body: { nama: `Opname ${nama} ${crypto.randomBytes(2).toString('hex')}`, kategori: 'Uji', satuan: 'tablet', satuan_per_dus: 10, harga_beli: 1000, harga_jual: 1500, stok, biaya_pesan: 50000, biaya_simpan: 100, lead_time: 3, service_level: 95 } });
      const id = r.j?.data?.id;
      await q('update obat set stok=$1 where id=$2', [stok, id]); // pastikan stok tepat
      return id;
    };
    const stokDb = async (id) => (await q('select stok from obat where id=$1', [id]))[0].stok;
    const nPs = async () => (await q('select count(*)::int n from penyesuaian_stok'))[0].n;
    const nLog = async () => (await q("select count(*)::int n from log_aktivitas where deskripsi='Menyimpan stok opname'"))[0].n;
    const post = (items, t = ADMIN) => call('POST', '/api/stok-opname', { t, body: { items } });

    const A = await buatObat('A', 120), B = await buatObat('B', 40), C = await buatObat('C', 15);

    // AC-SO-02 hak akses
    const sebelum = [await stokDb(A), await nPs()];
    const cek = [];
    for (const [nama, t] of [['staf', STAF], ['superadmin', SUPER]]) {
      cek.push(`${nama}:` + [(await call('GET', '/api/stok-opname/obat', { t })).s, (await call('GET', '/api/stok-opname', { t })).s, (await post([{ obat_id: A, stok_sistem: 120, stok_fisik: 118, alasan: 'Rusak' }], t)).s].join('/'));
    }
    const sTanpa = [(await call('GET', '/api/stok-opname/obat')).s, (await post([{ obat_id: A, stok_sistem: 120, stok_fisik: 118, alasan: 'Rusak' }], null)).s];
    rec('AC-SO-02', 'staf & superadmin 403, tanpa token 401, stok tidak berubah',
      cek.every((c) => c.split(':')[1] === '403/403/403') && sTanpa.every((s) => s === 401) && (await stokDb(A)) === sebelum[0] && (await nPs()) === sebelum[1], cek.join(' ') + ' tanpa-token:' + sTanpa.join('/'));

    // AC-SO-03 + AC-SO-17 (uang)
    let r = await call('GET', '/api/stok-opname/obat', { t: ADMIN });
    const semua = (await q('select count(*)::int n from obat'))[0].n;
    const rowA = r.j?.data?.find((o) => o.id === A);
    rec('AC-SO-03', 'GET /obat memuat semua obat, stok = obat.stok', r.s === 200 && r.j.data.length === semua && rowA?.stok === 120, `status ${r.s}, ${r.j?.data?.length}/${semua} obat, stokA=${rowA?.stok}`);
    const kunci = Object.keys(rowA || {}).sort().join(',');
    const uangRe = /harga|biaya|pendapatan|nilai|rupiah|rp_/i;

    // AC-SO-05 validasi alasan
    const v = async (nama, item, st = 400) => { const x = await post([{ obat_id: A, stok_sistem: 120, ...item }]); rec('AC-SO-05', nama, x.s === st, `status ${x.s}: ${x.j?.message}`); };
    await v('minus tanpa alasan -> 400', { stok_fisik: 118 });
    await v('alasan Rusak pada selisih plus -> 400', { stok_fisik: 125, alasan: 'Rusak' });
    await v('alasan Hilang pada selisih plus -> 400', { stok_fisik: 125, alasan: 'Hilang' });
    await v('alasan Lainnya tanpa catatan -> 400', { stok_fisik: 118, alasan: 'Lainnya' });
    await v('alasan Lainnya catatan spasi saja -> 400', { stok_fisik: 118, alasan: 'Lainnya', catatan: '   ' });
    await v('alasan di luar daftar -> 400', { stok_fisik: 118, alasan: 'Curi' });
    await v('stok fisik negatif -> 400 (stok tidak boleh negatif)', { stok_fisik: -1, alasan: 'Rusak' });
    await v('stok fisik desimal 1.5 -> 400', { stok_fisik: 1.5, alasan: 'Rusak' });
    await v('stok fisik huruf -> 400', { stok_fisik: 'abc', alasan: 'Rusak' });
    await v('stok fisik string desimal "1,5" -> 400', { stok_fisik: '1,5', alasan: 'Rusak' });
    await v('catatan > 500 karakter -> 400', { stok_fisik: 118, alasan: 'Lainnya', catatan: 'x'.repeat(501) });
    await v('catatan bukan string -> 400', { stok_fisik: 118, alasan: 'Salah catat', catatan: 5 });
    await v('Salah catat plus tanpa catatan boleh (cek di AC-06)', { stok_fisik: 118, alasan: 'Salah catat', catatan: undefined }, 201); // ini SUKSES: A 120->118, dikoreksi di bawah
    await q('update obat set stok=120 where id=$1', [A]); await q('delete from penyesuaian_stok'); await q("delete from log_aktivitas where deskripsi='Menyimpan stok opname'");

    // AC-SO-07
    r = await post([{ obat_id: A, stok_sistem: 120, stok_fisik: 120, alasan: 'Rusak' }]); const s1 = r.s;
    r = await post([]); const s2 = r.s;
    r = await call('POST', '/api/stok-opname', { t: ADMIN, body: {} }); const s2b = r.s;
    r = await post(Array.from({ length: 201 }, () => ({ obat_id: A, stok_sistem: 120, stok_fisik: 118, alasan: 'Rusak' }))); const s3 = r.s;
    r = await post([{ obat_id: A, stok_sistem: 120, stok_fisik: 118, alasan: 'Rusak' }, { obat_id: A, stok_sistem: 120, stok_fisik: 110, alasan: 'Rusak' }]); const s4 = r.s;
    rec('AC-SO-07', 'selisih 0, items kosong/tanpa items, >200 baris, obat_id ganda -> semua 400', [s1, s2, s2b, s3, s4].every((s) => s === 400) && (await nPs()) === 0, [s1, s2, s2b, s3, s4].join('/'));

    // AC-SO-08 atomik
    r = await post([{ obat_id: A, stok_sistem: 120, stok_fisik: 118, alasan: 'Rusak' }, { obat_id: 99999999, stok_sistem: 5, stok_fisik: 3, alasan: 'Rusak' }]);
    rec('AC-SO-08', 'item kedua obat tidak ada -> 404, item pertama tidak tersimpan', r.s === 404 && (await stokDb(A)) === 120 && (await nPs()) === 0, `status ${r.s}, stokA=${await stokDb(A)}, baris=${await nPs()}`);

    // snapshot demand + barang_masuk/keluar untuk AC-13
    const snapDemand = async () => JSON.stringify(await q('select id,demand_harian,std_dev_demand,demand_tahunan from obat where id in ($1,$2,$3) order by id', [A, B, C]));
    const snapTrx = async () => JSON.stringify([await q('select * from barang_masuk order by id'), await q('select * from barang_keluar order by id')]);
    const d0 = await snapDemand(), t0 = await snapTrx(), logSebelum = await nLog();

    // AC-SO-06 + AC-SO-16
    r = await post([{ obat_id: A, stok_sistem: 120, stok_fisik: 118, alasan: 'Rusak', catatan: 'pecah' }, { obat_id: C, stok_sistem: 15, stok_fisik: 18, alasan: 'Salah catat' }]);
    const ps = await q('select obat_id,stok_sebelum,stok_sesudah,selisih,alasan,catatan,user_id,tanggal from penyesuaian_stok order by obat_id');
    const okAC6 = r.s === 201 && ps.length === 2
      && ps[0].obat_id === A && ps[0].stok_sebelum === 120 && ps[0].stok_sesudah === 118 && ps[0].selisih === -2 && ps[0].alasan === 'Rusak' && ps[0].user_id === adminId
      && ps[1].obat_id === C && ps[1].stok_sebelum === 15 && ps[1].stok_sesudah === 18 && ps[1].selisih === 3
      && (await stokDb(A)) === 118 && (await stokDb(B)) === 40 && (await stokDb(C)) === 18;
    rec('AC-SO-06', 'A=118 Rusak, B sama (tak dikirim), C=18: 2 baris, stok A/B/C = 118/40/18', okAC6, `status ${r.s}, baris=${ps.length}, stok=${await stokDb(A)}/${await stokDb(B)}/${await stokDb(C)}, msg=${r.j?.message}`);
    const tglWib = (await q("select (now() at time zone 'Asia/Jakarta')::date::text d"))[0].d;
    rec('AC-SO-06b', 'tanggal baris = hari ini WIB (K5)', String(ps[0]?.tanggal instanceof Date ? ps[0].tanggal.toLocaleDateString('sv') : ps[0]?.tanggal).slice(0, 10) === tglWib, `tanggal=${ps[0]?.tanggal}, WIB=${tglWib}`);
    // log: 1 entri sukses, tidak bertambah saat 4xx
    const logSukses = await nLog();
    await post([{ obat_id: A, stok_sistem: 118, stok_fisik: 118, alasan: 'Rusak' }]);
    await tunggu(500);
    const baris = await q("select * from log_aktivitas where deskripsi='Menyimpan stok opname'");
    rec('AC-SO-16', 'sukses -> +1 entri "Menyimpan stok opname" milik admin; 4xx tidak mencatat', logSukses - logSebelum === 1 && (await nLog()) === logSukses && baris.some((b) => JSON.stringify(b).includes(`"${adminId}"`) || b.user_id === adminId || /admin/.test(JSON.stringify(b))), `entri baru=${logSukses - logSebelum}, setelah 4xx=${(await nLog()) - logSukses}`);

    // AC-SO-13
    rec('AC-SO-13', 'barang_masuk/barang_keluar dan demand tidak berubah setelah opname', (await snapTrx()) === t0 && (await snapDemand()) === d0, 'isi tabel transaksi + demand identik');

    // AC-SO-15 kartu stok
    r = await call('GET', `/api/laporan/kartu-stok?obat_id=${A}`, { t: ADMIN });
    const kA = (r.j?.data || []).filter((x) => x.jenis === 'Penyesuaian');
    const rc = await call('GET', `/api/laporan/kartu-stok?obat_id=${C}`, { t: ADMIN });
    const kC = (rc.j?.data || []).filter((x) => x.jenis === 'Penyesuaian');
    rec('AC-SO-15', 'kartu stok: A keluar 2 sisa 118 "Opname: Rusak"; C masuk 3', kA.length === 1 && Number(kA[0].keluar) === 2 && Number(kA[0].masuk) === 0 && Number(kA[0].sisa) === 118 && kA[0].keterangan === 'Opname: Rusak' && kC.length === 1 && Number(kC[0].masuk) === 3 && Number(kC[0].sisa) === 18, `A=${JSON.stringify(kA[0] && { m: kA[0].masuk, k: kA[0].keluar, s: kA[0].sisa, ket: kA[0].keterangan })} C=${JSON.stringify(kC[0] && { m: kC[0].masuk, s: kC[0].sisa })}`);

    // AC-SO-09 konflik
    await q('update obat set stok=110 where id=$1', [B]); // simulasi penjualan -10 dari sesi lain (B 120->110 diwakili: B dari 40 jadi 30)
    await q('update obat set stok=40 where id=$1', [B]);
    await q('update obat set stok=30 where id=$1', [B]); // B: dilihat 40, kini 30
    const psSblm = await nPs();
    r = await post([{ obat_id: B, stok_sistem: 40, stok_fisik: 38, alasan: 'Hilang' }, { obat_id: C, stok_sistem: 18, stok_fisik: 17, alasan: 'Rusak' }]);
    const bb = r.j?.data?.berubah;
    rec('AC-SO-09', 'stok berubah sejak dilihat -> 409 + daftar (40 vs 30), tidak ada baris/ubahan, baris lain ikut batal', r.s === 409 && bb?.length === 1 && bb[0].obat_id === B && bb[0].stok_dikirim === 40 && bb[0].stok_sekarang === 30 && (await nPs()) === psSblm && (await stokDb(B)) === 30 && (await stokDb(C)) === 18, `status ${r.s}, daftar=${JSON.stringify(bb)}`);
    await q('update obat set stok=40 where id=$1', [B]);

    // AC-SO-10 paralel urutan terbalik
    const rr = await Promise.all([
      post([{ obat_id: B, stok_sistem: 40, stok_fisik: 35, alasan: 'Rusak' }, { obat_id: C, stok_sistem: 18, stok_fisik: 10, alasan: 'Rusak' }]),
      post([{ obat_id: C, stok_sistem: 18, stok_fisik: 10, alasan: 'Hilang' }, { obat_id: B, stok_sistem: 40, stok_fisik: 36, alasan: 'Hilang' }]),
    ]);
    const st = rr.map((x) => x.s).sort();
    rec('AC-SO-10', 'dua simpan paralel urutan terbalik: tanpa deadlock/500, tepat satu 201 dan satu 409', st[0] === 201 && st[1] === 409, `status ${rr.map((x) => x.s).join(',')}`);

    // AC-SO-14 reorder alert
    await q('update obat set demand_harian=10, std_dev_demand=2, demand_tahunan=3650, stok=500 where id=$1', [A]);
    r = await post([{ obat_id: A, stok_sistem: 500, stok_fisik: 5, alasan: 'Hilang' }]);
    const ropA = (await q('select rop from obat where id=$1', [A]))[0].rop;
    rec('AC-SO-14', 'opname menurunkan stok A <= ROP -> A ada di reorder_alerts', r.s === 201 && (r.j?.reorder_alerts || []).some((x) => x.obat_id === A), `status ${r.s}, rop=${ropA}, alerts=${JSON.stringify(r.j?.reorder_alerts)}`);

    // AC-SO-11 riwayat
    const total = await nPs();
    r = await call('GET', '/api/stok-opname?limit=2', { t: ADMIN });
    const hal2 = await call('GET', '/api/stok-opname?limit=2&page=2', { t: ADMIN });
    const urut = (r.j?.data || []).every((x, i, a) => i === 0 || new Date(a[i - 1].created_at) >= new Date(x.created_at));
    const kolom = ['tanggal', 'created_at', 'nama_obat', 'kode_obat', 'stok_sebelum', 'stok_sesudah', 'selisih', 'alasan', 'catatan', 'nama_user'].every((k) => r.j?.data?.[0] && k in r.j.data[0]);
    const namaA = (await q('select nama,kode from obat where id=$1', [A]))[0];
    const fq = await call('GET', `/api/stok-opname?q=${encodeURIComponent(namaA.nama)}`, { t: ADMIN });
    const fa = await call('GET', '/api/stok-opname?alasan=Hilang', { t: ADMIN });
    const fd0 = await call('GET', '/api/stok-opname?dari=2000-01-01&sampai=2000-01-02', { t: ADMIN });
    const fd1 = await call('GET', `/api/stok-opname?dari=${tglWib}&sampai=${tglWib}`, { t: ADMIN });
    const hanyaHilang = fa.j?.data?.length > 0 && fa.j.data.every((x) => x.alasan === 'Hilang');
    rec('AC-SO-11', 'riwayat: kolom lengkap, terbaru dulu, paginasi server, cari nama, filter alasan & tanggal',
      r.s === 200 && kolom && urut && r.j.data.length === 2 && hal2.j?.data?.length > 0 && (r.j.meta?.total ?? r.j.meta?.totalItems ?? total) === total && fq.j?.data?.length > 0 && fq.j.data.every((x) => x.obat_id === A) && hanyaHilang && fd0.j?.data?.length === 0 && fd1.j?.data?.length === total,
      `total=${total} meta=${JSON.stringify(r.j?.meta)} cari=${fq.j?.data?.length} hilang=${fa.j?.data?.length} 2000=${fd0.j?.data?.length} hariIni=${fd1.j?.data?.length}`);

    // AC-SO-12
    const m = [];
    for (const me of ['PUT', 'DELETE', 'PATCH']) m.push((await call(me, '/api/stok-opname/1', { t: ADMIN, body: me === 'DELETE' ? undefined : {} })).s);
    rec('AC-SO-12', 'PUT/DELETE/PATCH /api/stok-opname/:id -> 404', m.every((s) => s === 404) && (await nPs()) === total, m.join('/'));

    // AC-SO-17
    const resp = [rowA && kunci, JSON.stringify((await call('GET', '/api/stok-opname', { t: ADMIN })).j), (await call('POST', '/api/stok-opname', { t: ADMIN, body: { items: [{ obat_id: C, stok_sistem: 10, stok_fisik: 12, alasan: 'Salah catat' }] } })).txt, kunci].join(' ');
    const kunciUang = JSON.stringify(Object.keys(rowA || {})) + resp.match(/"[a-z_]+":/g)?.join('');
    rec('AC-SO-17', 'respons GET obat, riwayat, simpan tanpa bidang uang', !uangRe.test(kunciUang), 'kunci GET obat: ' + kunci);

    // stok tidak boleh negatif di level DB (jaring pengaman)
    let dbTolak = false;
    try { await q('insert into penyesuaian_stok(tanggal,obat_id,stok_sebelum,stok_sesudah,selisih,alasan) values (now(),$1,5,-1,-6,$2)', [A, 'Rusak']); } catch { dbTolak = true; }
    let dbTolak0 = false;
    try { await q('insert into penyesuaian_stok(tanggal,obat_id,stok_sebelum,stok_sesudah,selisih,alasan) values (now(),$1,5,5,0,$2)', [A, 'Rusak']); } catch { dbTolak0 = true; }
    rec('AC-SO-05c', 'CHECK database menolak stok_sesudah negatif dan selisih 0', dbTolak && dbTolak0, `negatif ditolak=${dbTolak}, nol ditolak=${dbTolak0}`);

    console.log(`\nRINGKAS: ${lulus} lulus, ${gagal} gagal dari ${lulus + gagal}`);
    kode = gagal ? 1 : 0;
  } catch (e) {
    console.error('GAGAL SETUP/JALAN:', e.message);
  } finally {
    try { await db?.end(); } catch { /* sudah putus */ }
    await bersihkan();
  }
  process.exit(kode);
})();
