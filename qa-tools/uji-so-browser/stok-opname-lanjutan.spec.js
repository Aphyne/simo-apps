// Uji lanjutan browser Stok Opname (3 Des 2026): (1) HP 390px + tablet 768px, (2) banner 409 di UI, (3) perilaku form
// (Enter, sessionStorage, Kosongkan isian, toast ROP, saringan Belum dihitung), (4) bukti ulang 04-selisih-118.
// Dasar: docs/spec/stok-opname.md bagian 8 dan 10, docs/design/halaman/stok-opname.md.
// Dijalankan: node jalankan-uji-so-browser.js -- uji-so-browser/stok-opname-lanjutan.spec.js  (dari folder qa-tools).
// Data uji ditulis HANYA ke Postgres lokal sementara; server dev port 3000 dipakai apa adanya.
const path = require('path');
const { test, expect, BE, masukAPI, db } = require('../uji-peran/_bantu');
const { skenario } = require('./lapor-lanjutan');

const BUKTI_DIR = path.join(__dirname, '..', 'hasil', 'bukti-browser', 'stok-opname');
const bukti = (nama) => path.join(BUKTI_DIR, nama);
const bukti_rel = (nama) => `qa-tools/hasil/bukti-browser/stok-opname/${nama}`;
const KUNCI = 'simo-stok-opname-isian';
const B1 = 'Butir 1: HP 390px dan tablet 768px';
const B2 = 'Butir 2: banner 409 (AC-SO-09 sisi UI)';
const B3 = 'Butir 3: perilaku form';
const B4 = 'Butir 4: bukti ulang 04-selisih-118';

const OBAT = {
  A: { nama: 'Opname Uji A', kategori: 'Analgesik', satuan: 'tablet', stok: 120 },
  B: { nama: 'Opname Uji B', kategori: 'Antibiotik', satuan: 'kapsul', stok: 40 },
  C: { nama: 'Opname Uji C', kategori: 'Vitamin', satuan: 'strip', stok: 15 },
  D: { nama: 'Opname Uji D', kategori: 'Vitamin', satuan: 'tablet', stok: 8 },
  E: { nama: 'Opname Uji E', kategori: 'Analgesik', satuan: 'tablet', stok: 0 },
};
// Obat pengisi supaya daftar cukup panjang untuk menguji bilah Simpan yang menempel dan guliran halaman.
for (let i = 1; i <= 22; i++) OBAT['F' + String(i).padStart(2, '0')] = { nama: `Opname Isi ${String(i).padStart(2, '0')}`, kategori: 'Vitamin', satuan: 'tablet', stok: 10 };
const ID = {};

async function tokenAdmin() {
  const r = await fetch(`${BE}/api/auth/login`, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ username: 'admin', password: 'password' }) });
  return (await r.json()).data.token;
}

test.beforeAll(async () => {
  const t = await tokenAdmin();
  for (const [k, o] of Object.entries(OBAT)) {
    let r = await db('select id from obat where nama=$1', [o.nama]);
    if (!r.length) {
      const res = await fetch(`${BE}/api/obat`, {
        method: 'POST', headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${t}` },
        body: JSON.stringify({ nama: o.nama, kategori: o.kategori, satuan: o.satuan, satuan_per_dus: 10, harga_beli: 1000, harga_jual: 1500, stok: o.stok, biaya_pesan: 50000, biaya_simpan: 100, lead_time: 3, service_level: 95 }),
      });
      const j = await res.json();
      if (!j?.data?.id) throw new Error(`gagal membuat obat uji ${o.nama}: ${res.status} ${j?.message}`);
      r = [{ id: j.data.id }];
    }
    ID[k] = r[0].id;
  }
});

async function reset() {
  await db('delete from penyesuaian_stok');
  await db("delete from log_aktivitas where deskripsi='Menyimpan stok opname'");
  await db('update obat set rop=NULL, demand_harian=0 where id = any($1)', [Object.values(ID)]);
  for (const k of Object.keys(OBAT)) await db('update obat set stok=$1 where id=$2', [OBAT[k].stok, ID[k]]);
}

async function seedRiwayat() {
  await db('delete from penyesuaian_stok');
  const adminId = (await db("select id from users where username='admin'"))[0].id;
  const alasan = ['Rusak', 'Hilang', 'Salah catat', 'Lainnya'];
  for (let i = 1; i <= 25; i++) {
    const hari = i <= 10 ? 10 : i <= 20 ? 5 : 2;
    const a = alasan[i % 4];
    const sel = (a === 'Rusak' || a === 'Hilang') ? -((i % 5) + 1) : ((i % 4) + 1);
    await db(
      `INSERT INTO penyesuaian_stok (tanggal, obat_id, stok_sebelum, stok_sesudah, selisih, alasan, catatan, user_id, created_at)
       VALUES (CURRENT_DATE - $1::int, $2, 100, $3, $4, $5, $6, $7, (CURRENT_DATE - $1::int) + ($8 || ' minutes')::interval + interval '9 hours')`,
      [hari, i % 2 ? ID.D : ID.E, 100 + sel, sel, a, `seed-${String(i).padStart(2, '0')} catatan agak panjang untuk menguji bungkus teks di layar sempit`, adminId, String(i)]);
  }
}

async function bukaOpname(page, qs = '') {
  await page.goto('/stok-opname' + qs);
  await expect(page.getByRole('heading', { name: 'Stok Opname' })).toBeVisible();
}
const fisik = (page, k) => page.getByLabel(`Stok fisik ${OBAT[k].nama}, dalam ${OBAT[k].satuan}`);
async function tungguHitung(page) { await expect(fisik(page, 'A')).toBeVisible(); }
const baris = (page, k) => page.locator(`#opname-${ID[k]}`);
const selisihSel = (page, k) => baris(page, k).locator('td').nth(3);
const btnSimpan = (page) => page.getByRole('button', { name: 'Simpan opname' });
const btnKosongkan = (page) => page.getByRole('button', { name: 'Kosongkan isian' });
const bilah = (page) => page.locator('div.sticky').filter({ hasText: /Dihitung \d+ dari/ });
async function pilihAlasan(page, k, nama) {
  await baris(page, k).getByRole('combobox', { name: /Alasan selisih/ }).click();
  await page.getByRole('option', { name: nama, exact: true }).click();
}
async function isi(page, k, nilai, alasan, catatan) {
  await fisik(page, k).fill(String(nilai));
  if (alasan) await pilihAlasan(page, k, alasan);
  if (catatan) await baris(page, k).getByLabel(new RegExp(`Catatan ${OBAT[k].nama}`)).filter({ visible: true }).fill(catatan);
}
const sebut = (page) => page.url().replace(/^https?:\/\/[^/]+/, '');
const simpanKeSS = (page) => page.evaluate((k) => window.sessionStorage.getItem(k), KUNCI);
function pantauPost(page) {
  const daftar = [];
  page.on('request', (r) => { if (r.method() === 'POST' && /\/api\/stok-opname(\?|$)/.test(r.url())) daftar.push(r.url()); });
  return daftar;
}

// Geser horizontal HALAMAN: tinjau dokumen dan <main>, plus elemen yang melewati tepi kanan layar di luar wadah gulir sendiri
// (main memakai overflow-x-clip sehingga luapan bisa tersembunyi dari scrollWidth dokumen).
async function geser(page) {
  return page.evaluate(() => {
    const de = document.documentElement;
    const main = document.querySelector('main');
    const lebar = innerWidth;
    const keluar = [];
    const wadah = (el) => {
      for (let p = el.parentElement; p && p !== main; p = p.parentElement) {
        const o = getComputedStyle(p).overflowX;
        if (['auto', 'scroll', 'hidden', 'clip'].includes(o)) return true;
      }
      return false;
    };
    for (const el of main ? main.querySelectorAll('*') : []) {
      const r = el.getBoundingClientRect();
      if (r.width === 0 || r.height === 0) continue;
      if (getComputedStyle(el).position === 'fixed') continue;
      if ((r.right > lebar + 1 || r.left < -1) && !wadah(el)) keluar.push(`${el.tagName.toLowerCase()}${el.className ? '.' + String(el.className).split(' ').slice(0, 3).join('.') : ''} (${Math.round(r.left)}..${Math.round(r.right)})`);
    }
    return { lebar, docLebih: de.scrollWidth - de.clientWidth, mainLebih: main ? main.scrollWidth - main.clientWidth : 0, keluar: keluar.slice(0, 4), nKeluar: keluar.length };
  });
}
// Lebar guliran dalam tabel (wadah overflow-x-auto) = perlu geser di dalam panel, bukan geser halaman.
const gulirTabel = (page) => page.evaluate(() => {
  const w = document.querySelector('main .overflow-x-auto');
  return w ? { isi: w.scrollWidth, lihat: w.clientWidth } : null;
});
// Keadaan elemen yang sedang fokus: tertutup sesuatu (terutama bilah Simpan), atau di luar layar.
async function keadaanFokus(page) {
  return page.evaluate(() => {
    const el = document.activeElement;
    if (!el || el === document.body) return { ada: false };
    const r = el.getBoundingClientRect();
    const b = [...document.querySelectorAll('div.sticky')].find((d) => /Dihitung \d+ dari/.test(d.textContent));
    const br = b ? b.getBoundingClientRect() : null;
    const atas = document.elementFromPoint(r.left + r.width / 2, r.top + r.height / 2);
    const tertutup = !!atas && atas !== el && !el.contains(atas);
    return {
      ada: true, label: el.getAttribute('aria-label'),
      tertutup, olehBilah: tertutup && !!b && b.contains(atas),
      penutup: tertutup ? `${atas.tagName.toLowerCase()}.${String(atas.className).split(' ').slice(0, 3).join('.')}` : null,
      luarLayar: r.bottom > innerHeight || r.top < 0,
      jarakKeBilah: br ? Math.round(br.top - r.bottom) : null,
    };
  });
}
const kotak = (loc) => loc.evaluate((e) => { const r = e.getBoundingClientRect(); return { l: r.left, r: r.right, t: r.top, b: r.bottom, w: r.width, h: r.height }; });

// ---------------------------------------------------------------------------------------------------------------
test.describe('Butir 1 HP 390px', () => {
  test.use({ viewport: { width: 390, height: 844 } });

  test('Hitung stok di 390px: tanpa geser halaman, isi dan simpan bisa dikerjakan', async ({ page }) => {
    await skenario({
      ac: B1, skenario: 'Hitung stok 390x844: tanpa geser horizontal halaman, bilah Simpan dan dialog ringkasan muat, simpan berhasil',
      langkah: 'Login admin, buka /stok-opname di 390px; ukur luapan halaman; isi A=118 (Rusak, catatan), B=40, C=18 (Salah catat); lihat bilah Simpan; Simpan, baca dialog, konfirmasi',
      diharapkan: 'Luapan halaman 0 (geser hanya di dalam tabel); bilah Simpan di dalam layar dengan kedua tombol terlihat; dialog di dalam layar dengan tombol terlihat; POST 201; DB 2 baris',
      bukti: `${bukti_rel('L1-hp-hitung.png')}, ${bukti_rel('L1-hp-dialog.png')}`,
    }, async () => {
      await reset();
      await masukAPI(page, 'admin');
      await bukaOpname(page); await tungguHitung(page);
      const ket = [];
      let g = await geser(page);
      expect(g.docLebih, 'dokumen meluap').toBeLessThanOrEqual(1);
      expect(g.mainLebih, 'main meluap').toBeLessThanOrEqual(1);
      expect(g.nKeluar, `elemen keluar layar: ${g.keluar.join('; ')}`).toBe(0);
      const gt = await gulirTabel(page);
      ket.push(`halaman tidak meluap (dokumen ${g.docLebih}, main ${g.mainLebih}, elemen di luar layar ${g.nKeluar}); tabel punya guliran sendiri ${gt.isi}px dalam wadah ${gt.lihat}px`);
      await expect(page.getByRole('heading', { name: 'Stok Opname' })).toBeInViewport();
      const posts = pantauPost(page);
      let respons = null;
      page.on('response', (r) => { if (r.request().method() === 'POST' && /\/api\/stok-opname(\?|$)/.test(r.url())) respons = r.status(); });
      await isi(page, 'A', 118, 'Rusak', 'pecah di rak');
      await isi(page, 'B', 40);
      await isi(page, 'C', 18, 'Salah catat');
      // alasan dan catatan terjangkau tanpa menggeser tabel?
      const alasanA = baris(page, 'A').getByRole('combobox', { name: /Alasan selisih/ });
      const kA = await kotak(alasanA);
      const dalam = kA.l >= 0 && kA.r <= 390;
      ket.push(`kolom Alasan baris A ${dalam ? 'langsung terlihat' : `berada di luar layar tanpa menggeser tabel (kiri ${Math.round(kA.l)}..kanan ${Math.round(kA.r)}); harus menggeser tabel ke samping`}`);
      // bilah
      await expect(page.getByText(/Dihitung 3 dari/)).toBeVisible();
      await bilah(page).scrollIntoViewIfNeeded();
      const kb = await kotak(bilah(page));
      expect(kb.l).toBeGreaterThanOrEqual(0); expect(kb.r).toBeLessThanOrEqual(390); expect(kb.b).toBeLessThanOrEqual(844);
      for (const t of [btnKosongkan(page), btnSimpan(page)]) { const k = await kotak(t); expect(k.l).toBeGreaterThanOrEqual(0); expect(k.r).toBeLessThanOrEqual(390); expect(k.b).toBeLessThanOrEqual(844); }
      const ks = await kotak(btnSimpan(page)); const kk = await kotak(btnKosongkan(page));
      ket.push(`bilah Simpan dalam layar (tinggi ${Math.round(kb.h)}px, ${kb.h > 70 ? 'tombol disusun dua baris' : 'satu baris'}); tombol Simpan ${Math.round(ks.w)}x${Math.round(ks.h)}, Kosongkan ${Math.round(kk.w)}x${Math.round(kk.h)}`);
      await page.screenshot({ path: bukti('L1-hp-hitung.png') });
      await btnSimpan(page).click();
      const dlg = page.getByRole('alertdialog');
      await expect(dlg).toBeVisible();
      await page.waitForTimeout(700);
      const kd = await kotak(dlg);
      expect(kd.l).toBeGreaterThanOrEqual(0); expect(kd.r).toBeLessThanOrEqual(390); expect(kd.t).toBeGreaterThanOrEqual(0); expect(kd.b).toBeLessThanOrEqual(844);
      const tombol = dlg.getByRole('button', { name: 'Simpan 2 penyesuaian' });
      const kt = await kotak(tombol);
      expect(kt.b).toBeLessThanOrEqual(844); expect(kt.r).toBeLessThanOrEqual(390);
      await expect(dlg.getByRole('button', { name: 'Periksa lagi' })).toBeInViewport();
      await expect(tombol).toBeInViewport();
      const luapDlg = await dlg.evaluate((e) => e.scrollWidth - e.clientWidth);
      ket.push(`dialog ${Math.round(kd.w)}x${Math.round(kd.h)} di dalam layar 390x844 (kiri ${Math.round(kd.l)}, kanan ${Math.round(kd.r)}), luapan isi ${luapDlg}px, kedua tombol terlihat`);
      await page.screenshot({ path: bukti('L1-hp-dialog.png') });
      await tombol.click();
      await expect(page.getByText('2 obat disesuaikan').first()).toBeVisible();
      expect(respons).toBe(201);
      expect(posts.length).toBe(1);
      const n = (await db('select count(*)::int n from penyesuaian_stok'))[0].n;
      expect(n).toBe(2);
      ket.push('simpan berhasil: POST 201, 2 baris di DB');
      return ket.join('; ');
    });
  });

  test('Dialog ringkasan dengan banyak baris (8 obat) di 390px tetap muat dan tombol terjangkau', async ({ page }) => {
    await skenario({
      ac: B1, skenario: 'Dialog ringkasan 8 baris + catatan panjang di 390x844',
      langkah: 'Isi 8 obat berselisih (A, B, C, D, dan 4 obat pengisi) dengan alasan Salah catat; catatan panjang pada A; tekan Simpan opname; ukur dialog; tidak disimpan (Periksa lagi)',
      diharapkan: 'Dialog tidak lebih tinggi dari layar; daftar baris menggulir di dalam dialog; tombol "Periksa lagi" dan "Simpan 8 penyesuaian" terlihat dan bisa ditekan; tanpa luapan horizontal',
      bukti: bukti_rel('L1-hp-dialog-8.png'),
    }, async () => {
      await reset();
      await masukAPI(page, 'admin');
      await bukaOpname(page); await tungguHitung(page);
      const daftar = ['A', 'B', 'C', 'D', 'F01', 'F02', 'F03', 'F04'];
      for (const k of daftar) await isi(page, k, OBAT[k].stok + 3, 'Salah catat', k === 'A' ? 'catatan yang sengaja dibuat panjang sekali untuk melihat apakah teks di dialog dibungkus atau meluap ke samping layar' : undefined);
      await expect(page.getByText(/, 8 berselisih/)).toBeVisible();
      await btnSimpan(page).click();
      const dlg = page.getByRole('alertdialog');
      await expect(dlg).toBeVisible();
      await page.waitForTimeout(700);
      const kd = await kotak(dlg);
      expect(kd.t).toBeGreaterThanOrEqual(0); expect(kd.b).toBeLessThanOrEqual(844); expect(kd.l).toBeGreaterThanOrEqual(0); expect(kd.r).toBeLessThanOrEqual(390);
      const tombol = dlg.getByRole('button', { name: 'Simpan 8 penyesuaian' });
      await expect(tombol).toBeInViewport();
      await expect(dlg.getByRole('button', { name: 'Periksa lagi' })).toBeInViewport();
      const luap = await dlg.evaluate((e) => ({ x: e.scrollWidth - e.clientWidth, daftar: (() => { const u = e.querySelector('ul'); return u ? { isi: u.scrollHeight, lihat: u.clientHeight } : null; })() }));
      expect(luap.x).toBeLessThanOrEqual(1);
      await page.screenshot({ path: bukti('L1-hp-dialog-8.png') });
      await dlg.getByRole('button', { name: 'Periksa lagi' }).click();
      await expect(dlg).toHaveCount(0);
      expect((await db('select count(*)::int n from penyesuaian_stok'))[0].n).toBe(0);
      return `dialog ${Math.round(kd.w)}x${Math.round(kd.h)} (layar 390x844), daftar ${luap.daftar.isi}px isi dalam ${luap.daftar.lihat}px (${luap.daftar.isi > luap.daftar.lihat ? 'menggulir di dalam dialog' : 'muat tanpa gulir'}), luapan horizontal ${luap.x}px, kedua tombol terlihat; Periksa lagi menutup tanpa menyimpan (DB 0 baris)`;
    });
  });

  test('Riwayat di 390px: tanpa geser halaman, filter dan paginasi terjangkau', async ({ page }) => {
    await skenario({
      ac: B1, skenario: 'Riwayat 390x844 (25 baris contoh): tanpa geser halaman, filter dan paginasi bisa dipakai',
      langkah: 'Seed 25 baris (SQL lokal); buka ?tampil=riwayat di 390px; ukur luapan; isi cari "Uji D"; pilih alasan; klik halaman 2; lihat isi sel Obat',
      diharapkan: 'Luapan halaman 0; kontrol filter dan paginasi di dalam layar dan bisa ditekan; baris memuat nama obat + info ringkas; saringan bekerja',
      bukti: bukti_rel('L1-hp-riwayat.png'),
    }, async () => {
      await seedRiwayat();
      await masukAPI(page, 'admin');
      await bukaOpname(page, '?tampil=riwayat');
      await expect(page.locator('tbody tr')).toHaveCount(20);
      const ket = [];
      const g = await geser(page);
      expect(g.docLebih).toBeLessThanOrEqual(1); expect(g.mainLebih).toBeLessThanOrEqual(1);
      expect(g.nKeluar, `elemen keluar layar: ${g.keluar.join('; ')}`).toBe(0);
      const gt = await gulirTabel(page);
      ket.push(`halaman tidak meluap (dokumen ${g.docLebih}, main ${g.mainLebih}, elemen di luar layar ${g.nKeluar}); tabel ${gt ? `${gt.isi}px dalam wadah ${gt.lihat}px${gt.isi > gt.lihat ? ' (geser di dalam panel)' : ' (muat tanpa geser)'}` : 'tanpa wadah gulir'}`);
      const kepala = await page.locator('thead th').filter({ visible: true }).allTextContents();
      ket.push(`kolom terlihat: [${kepala.map((x) => x.trim()).join(', ')}]`);
      const sel1 = (await page.locator('tbody tr').first().locator('td').filter({ visible: true }).allInnerTexts()).map((x) => x.replace(/\s+/g, ' ').trim());
      ket.push(`baris pertama: ${JSON.stringify(sel1)}`);
      // filter
      const cari = page.getByRole('searchbox').or(page.getByPlaceholder(/Cari/)).first();
      await cari.fill('Uji D');
      await expect(page).toHaveURL(/q=Uji/);
      await expect(page.locator('tbody tr').first()).toBeVisible();
      const kc = await kotak(cari); expect(kc.r).toBeLessThanOrEqual(390);
      await cari.fill('');
      await expect(page).not.toHaveURL(/q=/);
      await expect(page.locator('tbody tr')).toHaveCount(20);
      // paginasi
      // Di 390px nomor halaman disembunyikan (Pagination.tsx: `hidden sm:flex`); yang ada "Halaman X dari Y" + tombol "Halaman berikutnya".
      await expect(page.getByText('Halaman 1 dari 2')).toBeVisible();
      await expect(page.getByRole('button', { name: 'Halaman 2' })).toHaveCount(0);
      const hal2 = page.getByRole('button', { name: 'Halaman berikutnya' });
      await hal2.scrollIntoViewIfNeeded();
      const kh = await kotak(hal2);
      expect(kh.r).toBeLessThanOrEqual(390); expect(kh.l).toBeGreaterThanOrEqual(0);
      ket.push(`tombol Halaman berikutnya ${Math.round(kh.w)}x${Math.round(kh.h)}px (target sentuh ${kh.w >= 44 && kh.h >= 44 ? '>= 44px' : kh.w >= 32 && kh.h >= 32 ? '32-43px' : '< 32px'})`);
      await hal2.click();
      await expect(page).toHaveURL(/hal=2/);
      await expect(page.locator('tbody tr')).toHaveCount(5);
      const g2 = await geser(page);
      expect(g2.docLebih).toBeLessThanOrEqual(1); expect(g2.nKeluar).toBe(0);
      await page.screenshot({ path: bukti('L1-hp-riwayat.png') });
      return ket.join('; ');
    });
  });

  test('Tombol/isian tidak tertutup bilah Simpan saat pindah baris dengan Enter di 390px', async ({ page }) => {
    await skenario({
      ac: B1, skenario: 'Fokus isian tidak tertutup bilah Simpan (Enter berantai dari baris pertama sampai terakhir) di 390x844',
      langkah: 'Buka Hitung stok di 390px; fokus ke Stok fisik baris pertama; tekan Enter berulang sampai baris terakhir; di tiap baris periksa apakah isian terfokus tertutup bilah Simpan atau elemen lain',
      diharapkan: 'Isian terfokus selalu terlihat penuh (tidak tertimpa bilah Simpan atau header)',
      bukti: '-',
    }, async () => {
      await reset();
      await masukAPI(page, 'admin');
      await bukaOpname(page); await tungguHitung(page);
      const n = await page.locator('[data-fisik]').count();
      await page.locator('[data-fisik]').first().focus();
      const bermasalah = [];
      let diperiksa = 0;
      for (let i = 0; i < n; i++) {
        await page.waitForTimeout(60);
        const s = await keadaanFokus(page);
        diperiksa++;
        if (s.tertutup || s.luarLayar) bermasalah.push(`baris ke-${i + 1} (${s.label}): tertutup=${s.tertutup}${s.penutup ? ' oleh ' + s.penutup : ''}, luar layar=${s.luarLayar}, jarak ke bilah ${s.jarakKeBilah}px`);
        if (i < n - 1) await page.keyboard.press('Enter');
      }
      expect(bermasalah, bermasalah.slice(0, 3).join(' | ')).toEqual([]);
      return `${diperiksa} dari ${n} baris diperiksa dengan Enter berantai: tidak ada isian terfokus yang tertutup bilah Simpan atau berada di luar layar`;
    });
  });
});

// ---------------------------------------------------------------------------------------------------------------
test.describe('Butir 1 tablet 768px', () => {
  test.use({ viewport: { width: 768, height: 1024 } });

  test('Hitung stok dan Riwayat di 768px: tanpa geser halaman, bilah dan isian bisa dipakai', async ({ page }) => {
    await skenario({
      ac: B1, skenario: 'Tablet 768x1024: Hitung stok dan Riwayat (cek sekilas)',
      langkah: 'Seed 25 baris; buka Hitung stok di 768px, isi A=118 Rusak; periksa luapan, bilah, Alasan; buka Riwayat; periksa luapan dan kolom',
      diharapkan: 'Luapan halaman 0 di kedua tampilan; bilah Simpan di dalam layar; kolom Alasan terjangkau; tabel Riwayat terbaca',
      bukti: `${bukti_rel('L1-tablet-hitung.png')}, ${bukti_rel('L1-tablet-riwayat.png')}`,
    }, async () => {
      await reset(); await seedRiwayat();
      await masukAPI(page, 'admin');
      await bukaOpname(page); await tungguHitung(page);
      const ket = [];
      let g = await geser(page);
      expect(g.docLebih).toBeLessThanOrEqual(1); expect(g.mainLebih).toBeLessThanOrEqual(1); expect(g.nKeluar, g.keluar.join('; ')).toBe(0);
      const gt = await gulirTabel(page);
      ket.push(`Hitung: halaman tidak meluap; tabel ${gt.isi}px dalam wadah ${gt.lihat}px${gt.isi > gt.lihat ? ' (geser di dalam panel)' : ' (muat tanpa geser)'}`);
      await isi(page, 'A', 118, 'Rusak', 'pecah');
      const kA = await kotak(baris(page, 'A').getByRole('combobox', { name: /Alasan selisih/ }));
      ket.push(`Alasan ${kA.l >= 0 && kA.r <= 768 ? 'langsung terlihat' : 'di luar layar (perlu geser tabel)'}`);
      const kb = await kotak(bilah(page));
      expect(kb.r).toBeLessThanOrEqual(768); expect(kb.b).toBeLessThanOrEqual(1024);
      await expect(btnSimpan(page)).toBeInViewport();
      await page.screenshot({ path: bukti('L1-tablet-hitung.png') });
      await bukaOpname(page, '?tampil=riwayat');
      await expect(page.locator('tbody tr')).toHaveCount(20);
      g = await geser(page);
      expect(g.docLebih).toBeLessThanOrEqual(1); expect(g.mainLebih).toBeLessThanOrEqual(1); expect(g.nKeluar, g.keluar.join('; ')).toBe(0);
      const gr = await gulirTabel(page);
      const kepala = (await page.locator('thead th').filter({ visible: true }).allTextContents()).map((x) => x.trim());
      ket.push(`Riwayat: halaman tidak meluap; tabel ${gr ? `${gr.isi}px dalam ${gr.lihat}px` : 'tanpa wadah gulir'}; kolom terlihat [${kepala.join(', ')}]`);
      await page.screenshot({ path: bukti('L1-tablet-riwayat.png') });
      return ket.join('; ');
    });
  });
});

// ---------------------------------------------------------------------------------------------------------------
test.describe('Butir 2 banner 409', () => {
  test('stok A berubah di tengah jalan lalu Simpan: banner, stok sistem dimuat ulang, isian tetap, tanpa riwayat baru', async ({ page }) => {
    await skenario({
      ac: B2, skenario: 'AC-SO-09 sisi UI: stok A diubah dari sesi lain (120 -> 110) lalu Simpan; lalu simpan ulang setelah koreksi',
      langkah: 'Buka Hitung stok (A=120); isi A=118 Rusak dan C=18 Salah catat; ubah stok A jadi 110 lewat SQL lokal; Simpan opname -> "Simpan 2 penyesuaian"; baca banner, baris A, DB; Tutup banner; Simpan lagi; ganti alasan A; simpan lagi',
      diharapkan: 'POST 409; banner alert "Stok 1 obat berubah sejak halaman dibuka" + "Opname Uji A: 120 menjadi 110"; stok sistem A tampil 110; isian fisik A=118, C=18 tetap; selisih A dihitung ulang (+8); DB: 0 baris penyesuaian_stok, stok A 110, C 15; tombol Tutup menutup banner',
      bukti: `${bukti_rel('L2-banner-409.png')}, ${bukti_rel('L2-setelah-koreksi.png')}`,
    }, async () => {
      await reset();
      await masukAPI(page, 'admin');
      await bukaOpname(page); await tungguHitung(page);
      const ket = [];
      await isi(page, 'A', 118, 'Rusak');
      await isi(page, 'C', 18, 'Salah catat');
      await db('update obat set stok=110 where id=$1', [ID.A]);
      let respons = null;
      page.on('response', (r) => { if (r.request().method() === 'POST' && /\/api\/stok-opname(\?|$)/.test(r.url())) respons = r.status(); });
      await btnSimpan(page).click();
      const dlg = page.getByRole('alertdialog');
      await expect(dlg).toBeVisible();
      await expect(dlg.getByText('120 → 118')).toBeVisible(); // tampilan lama masih memakai 120
      await dlg.getByRole('button', { name: 'Simpan 2 penyesuaian' }).click();
      const banner = page.getByRole('alert').filter({ hasText: 'berubah sejak halaman dibuka' });
      await expect(banner).toBeVisible();
      expect(respons).toBe(409);
      await expect(dlg).toHaveCount(0);
      const teksBanner = (await banner.innerText()).replace(/\s+/g, ' ');
      expect(teksBanner).toContain('Stok 1 obat berubah sejak halaman dibuka');
      expect(teksBanner).toContain('Opname Uji A: 120 menjadi 110');
      expect(teksBanner).not.toContain('Opname Uji C');
      ket.push(`POST 409; banner: "${teksBanner.slice(0, 220)}"`);
      // stok sistem dimuat ulang
      await expect(baris(page, 'A').locator('td').nth(1)).toContainText('110');
      await expect(baris(page, 'C').locator('td').nth(1)).toContainText('15');
      // isian tetap
      await expect(fisik(page, 'A')).toHaveValue('118');
      await expect(fisik(page, 'C')).toHaveValue('18');
      const sA = (await selisihSel(page, 'A').innerText()).replace(/\s+/g, ' ');
      expect(sA).toMatch(/\+8|plus 8/);
      ket.push(`stok sistem A dimuat ulang jadi 110, C tetap 15; isian A=118 dan C=18 tetap; selisih A dihitung ulang: "${sA}"`);
      // DB tidak berubah
      expect((await db('select count(*)::int n from penyesuaian_stok'))[0].n).toBe(0);
      const st = Object.fromEntries((await db('select id, stok from obat where id = any($1)', [[ID.A, ID.C]])).map((x) => [x.id, x.stok]));
      expect([st[ID.A], st[ID.C]]).toEqual([110, 15]);
      ket.push('DB: 0 baris penyesuaian_stok, stok A=110 (nilai dari sesi lain), C=15');
      expect(await simpanKeSS(page)).toContain('118');
      await page.screenshot({ path: bukti('L2-banner-409.png') });
      // Tutup banner
      await banner.getByRole('button', { name: 'Tutup' }).click();
      await expect(banner).toHaveCount(0);
      ket.push('tombol Tutup menutup banner');
      // Simpan lagi: alasan Rusak tidak berlaku pada selisih plus -> ditolak di form (tanpa POST baru)
      const posts = pantauPost(page);
      await btnSimpan(page).click();
      await expect(baris(page, 'A').getByText(/hanya untuk stok fisik yang lebih sedikit/)).toBeVisible();
      await expect(dlg).toHaveCount(0);
      expect(posts.length).toBe(0);
      ket.push('simpan ulang: alasan "Rusak" pada selisih yang kini +8 ditolak di form dengan pesan di baris A (tanpa POST)');
      await pilihAlasan(page, 'A', 'Salah catat');
      await btnSimpan(page).click();
      await expect(dlg).toBeVisible();
      await expect(dlg.getByText('110 → 118')).toBeVisible();
      await dlg.getByRole('button', { name: 'Simpan 2 penyesuaian' }).click();
      await expect(page.getByText('2 obat disesuaikan').first()).toBeVisible();
      const ps = await db('select obat_id, stok_sebelum, stok_sesudah, selisih, alasan from penyesuaian_stok order by obat_id');
      const pa = ps.find((x) => x.obat_id === ID.A);
      expect([pa.stok_sebelum, pa.stok_sesudah, pa.selisih, pa.alasan]).toEqual([110, 118, 8, 'Salah catat']);
      expect(ps.length).toBe(2);
      await page.screenshot({ path: bukti('L2-setelah-koreksi.png') });
      ket.push('setelah alasan diganti Salah catat: dialog memuat "110 → 118", simpan sukses; DB A 110/118/+8 Salah catat (2 baris total)');
      return ket.join('; ');
    });
  });
});

// ---------------------------------------------------------------------------------------------------------------
test.describe('Butir 3 perilaku form', () => {
  test('Enter di Stok fisik pindah ke baris berikutnya', async ({ page }) => {
    await skenario({
      ac: B3, skenario: 'Enter di Stok fisik memindahkan fokus ke Stok fisik baris berikutnya; tidak menyimpan',
      langkah: 'Fokus Stok fisik A, ketik 118, Enter; ketik 40 di B, Enter; kosong di C, Enter; sampai baris terakhir; pantau POST',
      diharapkan: 'Setiap Enter memindahkan fokus ke baris berikutnya sesuai urutan tampilan; di baris terakhir fokus tetap; tanpa POST dan tanpa membuka dialog; isian tidak hilang',
      bukti: '-',
    }, async () => {
      await reset();
      await masukAPI(page, 'admin');
      await bukaOpname(page); await tungguHitung(page);
      const posts = pantauPost(page);
      const urutan = await page.locator('[data-fisik]').evaluateAll((els) => els.map((e) => ({ id: e.getAttribute('data-fisik'), label: e.getAttribute('aria-label') })));
      const n = urutan.length;
      const iA = urutan.findIndex((x) => x.id === String(ID.A));
      await fisik(page, 'A').focus();
      await page.keyboard.type('118');
      await page.keyboard.press('Enter');
      const aktif = async () => page.evaluate(() => document.activeElement?.getAttribute('data-fisik'));
      expect(await aktif()).toBe(urutan[iA + 1].id); // B
      await page.keyboard.type('40');
      await page.keyboard.press('Enter');
      expect(await aktif()).toBe(urutan[iA + 2].id); // C (dilewati kosong)
      await page.keyboard.press('Enter');
      expect(await aktif()).toBe(urutan[iA + 3].id);
      // terus sampai baris terakhir
      for (let i = iA + 4; i < n; i++) { await page.keyboard.press('Enter'); expect(await aktif()).toBe(urutan[i].id); }
      await page.keyboard.press('Enter'); // di baris terakhir
      expect(await aktif()).toBe(urutan[n - 1].id);
      expect(posts.length).toBe(0);
      await expect(page.getByRole('alertdialog')).toHaveCount(0);
      await expect(fisik(page, 'A')).toHaveValue('118');
      await expect(fisik(page, 'B')).toHaveValue('40');
      return `Enter berpindah berurutan melintasi ${n - iA} baris dari A sampai baris terakhir (${urutan[n - 1].label}); di baris terakhir fokus tetap; 0 POST, tanpa dialog; isian A=118 dan B=40 utuh`;
    });
  });

  test('isian bertahan setelah reload dan pindah halaman; hilang setelah simpan sukses', async ({ page }) => {
    await skenario({
      ac: B3, skenario: 'Isian disimpan di sessionStorage: bertahan setelah reload dan pindah menu, hilang setelah simpan sukses',
      langkah: 'Isi A=118 Rusak + catatan, C=18 Salah catat; baca sessionStorage; reload; pindah ke tab Riwayat lalu kembali; buka /dashboard lalu kembali; Simpan sukses; baca sessionStorage; reload',
      diharapkan: 'Isian (fisik, alasan, catatan) kembali utuh setelah reload dan setelah pindah; kunci simo-stok-opname-isian ada selama belum disimpan; setelah simpan sukses kunci dihapus, kolom kosong, dan reload tidak memulihkan apa pun; tanpa dialog "tinggalkan halaman"',
      bukti: '-',
    }, async () => {
      await reset();
      await masukAPI(page, 'admin');
      await bukaOpname(page); await tungguHitung(page);
      const ket = [];
      const dialogBawaan = [];
      page.on('dialog', (d) => { dialogBawaan.push(d.message()); d.accept(); });
      await isi(page, 'A', 118, 'Rusak', 'pecah di rak');
      await isi(page, 'C', 18, 'Salah catat');
      await expect.poll(() => simpanKeSS(page)).not.toBeNull();
      const mentah = JSON.parse(await simpanKeSS(page));
      expect(mentah[ID.A]).toMatchObject({ fisik: '118', alasan: 'Rusak', catatan: 'pecah di rak' });
      expect(mentah[ID.C]).toMatchObject({ fisik: '18', alasan: 'Salah catat' });
      ket.push(`sessionStorage terisi (${Object.keys(mentah).length} obat: fisik/alasan/catatan)`);
      const periksaUtuh = async (label) => {
        await tungguHitung(page);
        await expect(fisik(page, 'A')).toHaveValue('118');
        await expect(fisik(page, 'C')).toHaveValue('18');
        await expect(baris(page, 'A').getByRole('combobox', { name: /Alasan selisih/ })).toContainText('Rusak');
        await expect(baris(page, 'C').getByRole('combobox', { name: /Alasan selisih/ })).toContainText('Salah catat');
        await expect(baris(page, 'A').getByLabel(/Catatan Opname Uji A/).filter({ visible: true })).toHaveValue('pecah di rak');
        await expect(page.getByText(/Dihitung 2 dari/)).toBeVisible();
        ket.push(`${label}: isian utuh`);
      };
      await page.reload();
      await periksaUtuh('setelah reload');
      await page.getByRole('radio', { name: 'Riwayat' }).click();
      await expect(page).toHaveURL(/tampil=riwayat/);
      await page.getByRole('radio', { name: 'Hitung stok' }).click();
      await periksaUtuh('setelah ke Riwayat lalu kembali');
      await page.goto('/dashboard');
      await expect(page).toHaveURL(/dashboard/);
      await page.goto('/stok-opname');
      await periksaUtuh('setelah ke /dashboard lalu kembali');
      // simpan sukses
      await btnSimpan(page).click();
      await page.getByRole('alertdialog').getByRole('button', { name: 'Simpan 2 penyesuaian' }).click();
      await expect(page.getByText('2 obat disesuaikan').first()).toBeVisible();
      await expect(fisik(page, 'A')).toHaveValue('');
      await expect(fisik(page, 'C')).toHaveValue('');
      await expect.poll(() => simpanKeSS(page)).toBeNull();
      ket.push('setelah simpan sukses: kolom kosong dan kunci sessionStorage dihapus');
      await page.reload();
      await tungguHitung(page);
      await expect(fisik(page, 'A')).toHaveValue('');
      await expect(fisik(page, 'C')).toHaveValue('');
      expect(await simpanKeSS(page)).toBeNull();
      ket.push('reload sesudah simpan: tidak ada isian yang dipulihkan');
      expect(dialogBawaan, 'dialog bawaan browser (tinggalkan halaman)').toEqual([]);
      ket.push('tidak ada dialog "tinggalkan halaman" saat reload/pindah');
      return ket.join('; ');
    });
  });

  test('dialog "Kosongkan isian": batal tidak menghapus, konfirmasi menghapus', async ({ page }) => {
    await skenario({
      ac: B3, skenario: 'Kosongkan isian: Batal mempertahankan isian, "Kosongkan" menghapus (1 isian dan 3 isian)',
      langkah: 'Tanpa isian: periksa tombol; isi A=118; klik Kosongkan isian -> Batal; klik lagi -> Kosongkan; ulangi dengan A, B, C terisi; periksa sessionStorage dan DB',
      diharapkan: 'Tombol nonaktif bila tidak ada isian; dialog "Kosongkan semua isian?" dengan jumlah obat; Batal: dialog menutup, isian + sessionStorage tetap; Kosongkan: semua kolom kosong, sessionStorage dihapus, tombol nonaktif lagi; stok di DB tidak berubah',
      bukti: bukti_rel('L3-kosongkan-dialog.png'),
    }, async () => {
      await reset();
      await masukAPI(page, 'admin');
      await bukaOpname(page); await tungguHitung(page);
      const ket = [];
      await expect(btnKosongkan(page)).toBeDisabled();
      ket.push('tanpa isian tombol Kosongkan nonaktif');
      await isi(page, 'A', 118, 'Rusak');
      await expect(btnKosongkan(page)).toBeEnabled();
      await btnKosongkan(page).click();
      const dlg = page.getByRole('alertdialog');
      await expect(dlg.getByText('Kosongkan semua isian?')).toBeVisible();
      await expect(dlg).toContainText('Hitungan 1 obat');
      await expect(dlg).toContainText('Stok di sistem tidak berubah');
      await page.waitForTimeout(500);
      await page.screenshot({ path: bukti('L3-kosongkan-dialog.png') });
      await dlg.getByRole('button', { name: 'Batal' }).click();
      await expect(dlg).toHaveCount(0);
      await expect(fisik(page, 'A')).toHaveValue('118');
      await expect(baris(page, 'A').getByRole('combobox', { name: /Alasan selisih/ })).toContainText('Rusak');
      expect(await simpanKeSS(page)).not.toBeNull();
      ket.push('1 isian: dialog tampil (konfirmasi tetap diminta walau hanya 1 isian), Batal menutup dan isian + sessionStorage utuh');
      await btnKosongkan(page).click();
      await dlg.getByRole('button', { name: 'Kosongkan', exact: true }).click();
      await expect(dlg).toHaveCount(0);
      await expect(fisik(page, 'A')).toHaveValue('');
      await expect.poll(() => simpanKeSS(page)).toBeNull();
      await expect(btnKosongkan(page)).toBeDisabled();
      ket.push('Kosongkan: kolom kosong, sessionStorage dihapus, tombol nonaktif lagi');
      // tiga isian
      await isi(page, 'A', 118, 'Rusak'); await isi(page, 'B', 40); await isi(page, 'C', 18, 'Salah catat');
      await btnKosongkan(page).click();
      await expect(dlg).toContainText('Hitungan 3 obat');
      await dlg.getByRole('button', { name: 'Batal' }).click();
      await expect(fisik(page, 'B')).toHaveValue('40');
      await btnKosongkan(page).click();
      await dlg.getByRole('button', { name: 'Kosongkan', exact: true }).click();
      for (const k of ['A', 'B', 'C']) await expect(fisik(page, k)).toHaveValue('');
      await expect(page.getByText(/Dihitung 0 dari/)).toBeVisible();
      const st = Object.fromEntries((await db('select id, stok from obat where id = any($1)', [[ID.A, ID.B, ID.C]])).map((x) => [x.id, x.stok]));
      expect([st[ID.A], st[ID.B], st[ID.C]]).toEqual([120, 40, 15]);
      expect((await db('select count(*)::int n from penyesuaian_stok'))[0].n).toBe(0);
      ket.push('3 isian: dialog menyebut "Hitungan 3 obat", Batal mempertahankan, Kosongkan menghapus semua; stok DB tidak berubah (120/40/15), 0 baris penyesuaian');
      return ket.join('; ');
    });
  });

  test('toast peringatan ROP muncul bila opname menurunkan stok A <= ROP', async ({ page }) => {
    await skenario({
      ac: B3, skenario: 'AC-SO-14 sisi UI: toast ROP muncul hanya untuk obat yang jatuh <= ROP; status A di Data Obat',
      langkah: 'Set demand_harian A=35 lewat SQL lokal (ROP dihitung backend = 105; C tanpa demand, ROP 0). Opname C=18 saja -> simpan; lalu A=90 Rusak -> simpan; baca toast; klik "Lihat riwayat"; buka Data Obat A',
      diharapkan: 'Simpan C: hanya toast sukses, tanpa toast ROP; simpan A: toast sukses + toast peringatan "1 obat kini di bawah titik pesan ulang (ROP): Opname Uji A."; "Lihat riwayat" membuka tab Riwayat; Data Obat menampilkan A berstatus Stok menipis (HARUS_REORDER)',
      bukti: bukti_rel('L3-toast-rop.png'),
    }, async () => {
      await reset();
      // ROP tidak boleh di-set langsung: hitungUlangObat (dipanggil setelah simpan) menghitung ulang ROP dari demand_harian,
      // lead time dan safety stock. Maka yang di-set adalah demand_harian: ROP = 35 x 3 hari + 0 = 105 (A diopname ke 90 <= 105).
      await db('update obat set demand_harian=35 where id=$1', [ID.A]);
      await masukAPI(page, 'admin');
      await bukaOpname(page); await tungguHitung(page);
      const ket = [];
      const toastRop = page.getByText(/di bawah titik pesan ulang/);
      // kontrol negatif: C tidak punya ROP
      await isi(page, 'C', 18, 'Salah catat');
      await btnSimpan(page).click();
      await page.getByRole('alertdialog').getByRole('button', { name: 'Simpan 1 penyesuaian' }).click();
      await expect(page.getByText('1 obat disesuaikan').first()).toBeVisible();
      await page.waitForTimeout(1200);
      expect(await toastRop.count()).toBe(0);
      ket.push('simpan C (tanpa ROP): hanya toast sukses, tanpa toast ROP');
      // Aksi "Lihat riwayat" diuji di sini, saat toast sukses masih sendirian. Pada simpan A toast peringatan ROP tampil
      // bersamaan dan (Sonner, tumpukan terlipat) menutupi aksi di toast sukses sampai toast diperluas dengan hover.
      await page.getByRole('button', { name: 'Lihat riwayat' }).first().click();
      await expect(page).toHaveURL(/tampil=riwayat/);
      ket.push('aksi "Lihat riwayat" pada toast sukses membuka tab Riwayat');
      await bukaOpname(page); await tungguHitung(page);
      // A turun ke 90 (<= ROP 105)
      await isi(page, 'A', 90, 'Rusak');
      await btnSimpan(page).click();
      await page.getByRole('alertdialog').getByRole('button', { name: 'Simpan 1 penyesuaian' }).click();
      await expect(toastRop.first()).toBeVisible();
      const teks = (await toastRop.first().innerText()).replace(/\s+/g, ' ');
      expect(teks).toContain('1 obat kini di bawah titik pesan ulang (ROP): Opname Uji A');
      await page.screenshot({ path: bukti('L3-toast-rop.png') });
      ket.push(`simpan A=90 (ROP 105): toast peringatan "${teks}"`);
      // Data Obat
      await page.goto('/obat?q=' + encodeURIComponent('Opname Uji A'));
      const rowA = page.locator('tbody tr').filter({ hasText: 'Opname Uji A' }).first();
      await expect(rowA).toBeVisible();
      const teksA = (await rowA.innerText()).replace(/\s+/g, ' ');
      // Label badge status HARUS_REORDER kini "Stok menipis" (StatusBadge.tsx, revisi 3 Des); "Harus reorder" hanya nama opsi filter.
      expect(teksA).toMatch(/Stok menipis/i);
      ket.push(`Data Obat A: "${teksA.slice(-60)}"`);
      return ket.join('; ');
    });
  });

  test('saringan "Belum dihitung": daftar menyusut, baris yang diisi tidak hilang, sampai "Semua obat sudah dihitung"', async ({ page }) => {
    await skenario({
      ac: B3, skenario: 'Saringan Belum dihitung sampai muncul "Semua obat sudah dihitung"',
      langkah: 'Pilih segmen "Belum dihitung" (semua baris tampil); isi satu baris dan periksa baris tidak lenyap (daftar dibekukan); pindah segmen dan kembali -> baris terisi hilang dari daftar; isi semua obat lewat Enter berantai; pilih Belum dihitung; kombinasi dengan cari',
      diharapkan: 'Segmen menulis ?saring=belum; saat mengisi baris tetap di tempat; sesudah segarkan saringan baris yang terisi tidak ada; setelah semua terisi tampil "Semua obat sudah dihitung"; dengan cari tanpa hasil tampil "Tidak ada obat yang cocok"; Atur ulang memulihkan daftar',
      bukti: bukti_rel('L3-semua-sudah-dihitung.png'),
    }, async () => {
      await reset();
      await masukAPI(page, 'admin');
      await bukaOpname(page); await tungguHitung(page);
      const ket = [];
      const total = await page.locator('[data-fisik]').count();
      await page.getByRole('radio', { name: 'Belum dihitung' }).click();
      await expect(page).toHaveURL(/saring=belum/);
      await expect(page.locator('[data-fisik]')).toHaveCount(total);
      // isi satu baris: tidak lenyap
      await isi(page, 'B', 40);
      await expect(page.locator('[data-fisik]')).toHaveCount(total);
      await expect(fisik(page, 'B')).toBeVisible();
      ket.push(`Belum dihitung: ${total} baris; setelah mengisi B baris tetap ada (daftar dibekukan)`);
      // segarkan saringan
      await page.getByRole('radio', { name: 'Semua' }).click();
      await page.getByRole('radio', { name: 'Belum dihitung' }).click();
      await expect(page.locator('[data-fisik]')).toHaveCount(total - 1);
      await expect(fisik(page, 'B')).toHaveCount(0);
      ket.push(`setelah pindah segmen dan kembali: ${total - 1} baris, B hilang dari daftar`);
      // isi semuanya lewat Enter berantai (sambil menguji alur menghitung dari atas)
      await page.getByRole('radio', { name: 'Semua' }).click();
      await expect(page).not.toHaveURL(/saring=/);
      const stokDb = Object.fromEntries((await db('select id, stok from obat')).map((x) => [String(x.id), x.stok]));
      const ids = await page.locator('[data-fisik]').evaluateAll((els) => els.map((e) => e.getAttribute('data-fisik')));
      await page.locator('[data-fisik]').first().focus();
      for (let i = 0; i < ids.length; i++) {
        const sudah = await page.evaluate((id) => document.querySelector(`[data-fisik="${id}"]`).value, ids[i]);
        if (sudah === '') await page.keyboard.type(String(stokDb[ids[i]]));
        if (i < ids.length - 1) await page.keyboard.press('Enter');
      }
      await expect(page.getByText(new RegExp(`Dihitung ${total} dari ${total} obat`))).toBeVisible();
      await expect(page.getByText(/berselisih/).first()).toHaveCount(0);
      await page.getByRole('radio', { name: 'Belum dihitung' }).click();
      await expect(page.getByText('Semua obat sudah dihitung')).toBeVisible();
      await expect(page.locator('[data-fisik]')).toHaveCount(0);
      await page.screenshot({ path: bukti('L3-semua-sudah-dihitung.png') });
      ket.push(`setelah ${total} obat diisi (sama dengan stok sistem): "Semua obat sudah dihitung", bilah "Dihitung ${total} dari ${total} obat"`);
      // kombinasi dengan cari
      await page.getByPlaceholder('Cari nama atau kode obat').fill('zzz-tidak-ada');
      await expect(page.getByText('Tidak ada obat yang cocok')).toBeVisible();
      await page.getByRole('button', { name: 'Atur ulang' }).click();
      await expect(page.getByText('Semua obat sudah dihitung')).toHaveCount(0);
      await expect(page.locator('[data-fisik]')).toHaveCount(total);
      ket.push('dengan cari tanpa hasil: "Tidak ada obat yang cocok"; Atur ulang memulihkan seluruh daftar');
      return ket.join('; ');
    });
  });
});

// ---------------------------------------------------------------------------------------------------------------
test.describe('Butir 3b fokus dan bilah di layar laptop', () => {
  test('Enter berantai di 1366x768: isian terfokus tidak tertutup bilah Simpan', async ({ page }) => {
    await skenario({
      ac: B3, skenario: 'Fokus isian tidak tertutup bilah Simpan di 1366x768 (Enter berantai)',
      langkah: 'Buka Hitung stok 1366x768; fokus baris pertama; Enter berantai sampai terakhir; periksa tiap isian terfokus',
      diharapkan: 'Isian terfokus selalu terlihat penuh',
      bukti: '-',
    }, async () => {
      await reset();
      await masukAPI(page, 'admin');
      await bukaOpname(page); await tungguHitung(page);
      const n = await page.locator('[data-fisik]').count();
      await page.locator('[data-fisik]').first().focus();
      const bermasalah = [];
      for (let i = 0; i < n; i++) {
        await page.waitForTimeout(60);
        const s = await keadaanFokus(page);
        if (s.tertutup || s.luarLayar) bermasalah.push(`baris ke-${i + 1} (${s.label}): tertutup=${s.tertutup}${s.penutup ? ' oleh ' + s.penutup : ''}, luar layar=${s.luarLayar}, jarak ke bilah ${s.jarakKeBilah}px`);
        if (i < n - 1) await page.keyboard.press('Enter');
      }
      expect(bermasalah, bermasalah.slice(0, 3).join(' | ')).toEqual([]);
      return `${n} baris diperiksa: tidak ada isian terfokus yang tertutup bilah Simpan atau di luar layar`;
    });
  });
});

// ---------------------------------------------------------------------------------------------------------------
test.describe('Butir 4 bukti ulang', () => {
  test('04-selisih-118.png: baris A terlihat penuh, tidak tertutup bilah Simpan', async ({ page }) => {
    await skenario({
      ac: B4, skenario: 'Ambil ulang bukti 04-selisih-118.png dengan baris A terlihat penuh',
      langkah: 'Buka Hitung stok 1366x768, isi A=118, gulirkan baris A ke tengah layar (ruang di atas dan di bawah), pastikan kotak baris tidak beririsan dengan bilah Simpan, ambil SS',
      diharapkan: 'Baris A (nama, stok sistem 120, isian 118, selisih −2) terlihat utuh; tidak beririsan dengan bilah Simpan',
      bukti: bukti_rel('04-selisih-118.png'),
    }, async () => {
      await reset();
      await masukAPI(page, 'admin');
      await bukaOpname(page); await tungguHitung(page);
      await fisik(page, 'A').fill('118');
      await baris(page, 'A').evaluate((e) => e.scrollIntoView({ block: 'center' }));
      await page.waitForTimeout(400);
      const kr = await kotak(baris(page, 'A'));
      const kb = await kotak(bilah(page));
      expect(kr.t).toBeGreaterThanOrEqual(0);
      expect(kr.b).toBeLessThan(kb.t - 8); // ada ruang di antara baris dan bilah
      const s = await selisihSel(page, 'A').innerText();
      expect(s.replace(/\s+/g, ' ')).toMatch(/minus 2/);
      await page.screenshot({ path: bukti('04-selisih-118.png') });
      return `baris A: atas ${Math.round(kr.t)}px, bawah ${Math.round(kr.b)}px; bilah Simpan mulai ${Math.round(kb.t)}px (jarak ${Math.round(kb.t - kr.b)}px); selisih "−2" terbaca; SS diambil ulang`;
    });
  });
});
