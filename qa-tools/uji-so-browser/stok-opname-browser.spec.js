// Uji browser Stok Opname (docs/spec/stok-opname.md bagian 8 dan 10). Yang diuji: hanya yang butuh browser
// (AC-SO-01, 04, 05 sisi form, 06 sisi UI, 11, 12 sisi UI, 15, 18). Uji API sudah selesai di qa-tools/uji-stok-opname.js.
// Dijalankan lewat `node jalankan-uji-so-browser.js` (qa-tools): server dev port 3000, API dialihkan ke backend uji lokal,
// Postgres lokal sementara. Data uji ditulis HANYA ke Postgres lokal itu.
const path = require('path');
const { test, expect, BE, masukAPI, db } = require('../uji-peran/_bantu');
const { skenario } = require('./lapor');

const BUKTI_DIR = path.join(__dirname, '..', 'hasil', 'bukti-browser', 'stok-opname');
const bukti = (nama) => path.join(BUKTI_DIR, nama);
const bukti_rel = (nama) => `qa-tools/hasil/bukti-browser/stok-opname/${nama}`;
const MINUS = '−'; // tanda minus sungguhan yang dipakai UI

const OBAT = {
  A: { nama: 'Opname Uji A', kategori: 'Analgesik', satuan: 'tablet', stok: 120 },
  B: { nama: 'Opname Uji B', kategori: 'Antibiotik', satuan: 'kapsul', stok: 40 },
  C: { nama: 'Opname Uji C', kategori: 'Vitamin', satuan: 'strip', stok: 15 },
  D: { nama: 'Opname Uji D', kategori: 'Vitamin', satuan: 'tablet', stok: 8 },
  E: { nama: 'Opname Uji E', kategori: 'Analgesik', satuan: 'tablet', stok: 0 },
};
const ID = {};

async function tokenAdmin() {
  const r = await fetch(`${BE}/api/auth/login`, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ username: 'admin', password: 'password' }) });
  return (await r.json()).data.token;
}

// Idempoten (worker Playwright dimulai ulang setelah tes gagal): obat dibuat sekali.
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

// Keadaan awal: stok A/B/C/D/E kembali ke angka contoh dan riwayat opname kosong (hanya Postgres lokal).
async function reset() {
  await db('delete from penyesuaian_stok');
  await db("delete from log_aktivitas where deskripsi='Menyimpan stok opname'");
  for (const k of Object.keys(OBAT)) await db('update obat set stok=$1 where id=$2', [OBAT[k].stok, ID[k]]);
}

// 25 baris riwayat contoh (ditulis lewat SQL ke DB lokal, untuk uji paginasi dan filter): 10 baris 10 hari lalu,
// 10 baris 5 hari lalu, 5 baris 2 hari lalu. created_at menaik terhadap nomor baris. Obat D dan E bergantian.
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
      [hari, i % 2 ? ID.D : ID.E, 100 + sel, sel, a, `seed-${String(i).padStart(2, '0')}`, adminId, String(i)]);
  }
}

const sebut = (page) => page.url().replace(/^https?:\/\/[^/]+/, '');

async function bukaOpname(page, qs = '') {
  await page.goto('/stok-opname' + qs);
  await expect(page.getByRole('heading', { name: 'Stok Opname' })).toBeVisible();
}
async function tungguHitung(page) {
  await expect(page.getByLabel(`Stok fisik ${OBAT.A.nama}, dalam tablet`)).toBeVisible();
}
const fisik = (page, k) => page.getByLabel(`Stok fisik ${OBAT[k].nama}, dalam ${OBAT[k].satuan}`);
const baris = (page, k) => page.locator(`#opname-${ID[k]}`);
const selisihSel = (page, k) => baris(page, k).locator('td').nth(3);
const btnSimpan = (page) => page.getByRole('button', { name: 'Simpan opname' });
async function pilihAlasan(page, k, nama) {
  await baris(page, k).getByRole('combobox', { name: /Alasan selisih/ }).click();
  await page.getByRole('option', { name: nama, exact: true }).click();
}
async function teksSelisih(page, k) {
  return selisihSel(page, k).evaluate((td) => ({
    tampil: td.querySelector('[aria-hidden="true"]')?.textContent.trim() ?? null,
    sr: td.querySelector('.sr-only')?.textContent.trim() ?? null,
    semua: td.innerText.trim(),
  }));
}
// Hitung permintaan POST /api/stok-opname yang keluar dari browser (untuk memastikan penolakan terjadi di form).
function pantauPost(page) {
  const daftar = [];
  page.on('request', (r) => { if (r.method() === 'POST' && /\/api\/stok-opname(\?|$)/.test(r.url())) daftar.push(r.url()); });
  return daftar;
}

// ---------------------------------------------------------------------------------------------------------------
test.describe('AC-SO-01 menu per peran', () => {
  test('admin: menu tampil di bawah Stok Keluar dan halaman terbuka', async ({ page }) => {
    await skenario({
      ac: 'AC-SO-01', skenario: 'Admin: menu "Stok Opname" tampil dan halaman terbuka',
      langkah: 'Login admin, buka /dashboard, lihat sidebar, klik "Stok Opname"',
      diharapkan: 'Menu tampil tepat di bawah "Stok Keluar"; klik membuka /stok-opname dengan judul "Stok Opname"',
      bukti: bukti_rel('01-admin-menu.png'),
    }, async () => {
      await masukAPI(page, 'admin');
      await page.goto('/dashboard');
      const link = page.getByRole('link', { name: 'Stok Opname', exact: true });
      await expect(link.first()).toBeVisible();
      const nama = await page.locator('aside a, nav a').evaluateAll((els) => els.map((e) => e.textContent.trim()).filter(Boolean));
      const i = nama.indexOf('Stok Opname');
      expect(nama[i - 1]).toBe('Stok Keluar');
      await page.screenshot({ path: bukti('01-admin-menu.png') });
      await link.first().click();
      await expect(page).toHaveURL(/\/stok-opname/);
      await expect(page.getByRole('heading', { name: 'Stok Opname' })).toBeVisible();
      await tungguHitung(page);
      return `menu ada, urutan sidebar: ...${nama[i - 1]} > Stok Opname > ${nama[i + 1]}; halaman terbuka di ${sebut(page)}`;
    });
  });

  for (const [user, tujuan] of [['staf1', 'staf'], ['peneliti', 'superadmin']]) {
    test(`${tujuan}: menu tidak tampil, akses langsung dialihkan`, async ({ page }) => {
      await skenario({
        ac: 'AC-SO-01', skenario: `${tujuan === 'staf' ? 'Staf' : 'Superadmin (peneliti)'}: menu tidak tampil dan /stok-opname dialihkan`,
        langkah: `Login ${user}, lihat sidebar, buka langsung /stok-opname, pantau permintaan ke /api/stok-opname`,
        diharapkan: 'Tidak ada tautan "Stok Opname"; halaman Stok Opname tidak tampil (dialihkan); tidak ada permintaan data opname dari browser',
        bukti: bukti_rel(`01-${tujuan}-dialihkan.png`),
      }, async () => {
        const dataOpname = [];
        page.on('request', (r) => { if (/\/api\/stok-opname/.test(r.url())) dataOpname.push(r.method() + ' ' + r.url()); });
        await masukAPI(page, user);
        await page.goto('/dashboard');
        await page.waitForLoadState('networkidle');
        await page.waitForTimeout(1500);
        const adaMenu = await page.getByRole('link', { name: 'Stok Opname' }).count();
        expect(adaMenu).toBe(0);
        await page.goto('/stok-opname');
        await page.waitForURL((u) => !u.pathname.startsWith('/stok-opname'), { timeout: 30_000 });
        await page.waitForLoadState('networkidle');
        await expect(page.getByRole('heading', { name: 'Stok Opname' })).toHaveCount(0);
        await expect(page.getByLabel(/Stok fisik/)).toHaveCount(0);
        expect(dataOpname).toEqual([]);
        await page.screenshot({ path: bukti(`01-${tujuan}-dialihkan.png`) });
        return `menu 0 tautan; /stok-opname dialihkan ke ${sebut(page)}; permintaan /api/stok-opname dari browser: ${dataOpname.length}`;
      });
    });
  }

  test('tanpa login: /stok-opname dialihkan ke login', async ({ page }) => {
    await skenario({
      ac: 'AC-SO-01', skenario: 'Tanpa login: /stok-opname dialihkan ke /login',
      langkah: 'Buka /stok-opname tanpa sesi', diharapkan: 'Dialihkan ke /login, tanpa isi halaman opname', bukti: '-',
    }, async () => {
      await page.goto('/stok-opname');
      await page.waitForURL(/\/login/, { timeout: 30_000 });
      await expect(page.getByLabel(/Stok fisik/)).toHaveCount(0);
      return `dialihkan ke ${sebut(page)}`;
    });
  });
});

// ---------------------------------------------------------------------------------------------------------------
test.describe('AC-SO-04 selisih otomatis', () => {
  test('selisih -2, +5, kosong, sama', async ({ page }) => {
    await skenario({
      ac: 'AC-SO-04', skenario: 'Selisih otomatis tanpa muat ulang: 118 -> -2, 125 -> +5, kosong -> "-", 120 -> "Sama"',
      langkah: 'Admin buka Hitung stok; pada obat A (stok sistem 120) isi 118, lalu 125, lalu kosongkan, lalu 120; obat B isi 40',
      diharapkan: 'Selisih tampil "-2" (dibaca "minus 2"), "+5" ("plus 5"), "-" dan A tidak ikut terhitung; tanpa navigasi/muat ulang',
      bukti: bukti_rel('04-selisih-118.png'),
    }, async () => {
      await reset();
      await masukAPI(page, 'admin');
      await bukaOpname(page); await tungguHitung(page);
      let navigasi = 0;
      page.on('framenavigated', (f) => { if (f === page.mainFrame()) navigasi++; });
      const ket = [];
      await expect(await teksSelisih(page, 'A')).toMatchObject({ tampil: '-' });
      await fisik(page, 'A').fill('118');
      let s = await teksSelisih(page, 'A');
      expect(s.tampil).toBe(`${MINUS}2`); expect(s.sr).toBe('minus 2'); ket.push(`118 -> "${s.tampil}" / sr "${s.sr}"`);
      await page.screenshot({ path: bukti('04-selisih-118.png') });
      await fisik(page, 'A').fill('125');
      s = await teksSelisih(page, 'A');
      expect(s.tampil).toBe('+5'); expect(s.sr).toBe('plus 5'); ket.push(`125 -> "${s.tampil}" / sr "${s.sr}"`);
      await fisik(page, 'A').fill('');
      s = await teksSelisih(page, 'A');
      expect(s.tampil).toBe('-'); ket.push('kosong -> "-"');
      await expect(page.getByText(/Dihitung 0 dari/)).toBeVisible(); ket.push('bilah: "Dihitung 0 dari N" (A tidak dihitung)');
      await fisik(page, 'A').fill('120');
      await expect(selisihSel(page, 'A')).toContainText('Sama'); ket.push('120 -> "Sama"');
      await fisik(page, 'B').fill('40');
      await expect(selisihSel(page, 'B')).toContainText('Sama');
      expect(navigasi).toBe(0);
      return `${ket.join('; ')}; navigasi/muat ulang selama isian: ${navigasi}. Catatan: tanda minus di UI adalah U+2212 (bukan "-" ASCII)`;
    });
  });

  test('input tidak valid ditolak: -1, 1,5, 1.5, abc, 1e2', async ({ page }) => {
    await skenario({
      ac: 'AC-SO-04', skenario: 'Input "-1", "1,5", "1.5", huruf, "1e2" ditolak di form',
      langkah: 'Isi stok fisik A dengan tiap nilai; lalu isi C=18 (+3, Salah catat) dan tekan Simpan opname dengan A masih tidak valid',
      diharapkan: 'Pesan "Isi bilangan bulat 0 atau lebih" di bawah kolom, aria-invalid, selisih "-" (tidak dihitung); Simpan tidak membuka dialog dan tidak mengirim POST',
      bukti: bukti_rel('04-input-tidak-valid.png'),
    }, async () => {
      await reset();
      await masukAPI(page, 'admin');
      await bukaOpname(page); await tungguHitung(page);
      const posts = pantauPost(page);
      const ket = [];
      for (const v of ['-1', '1,5', '1.5', 'abc', '1e2']) {
        await fisik(page, 'A').fill(v);
        await expect(baris(page, 'A').getByText('Isi bilangan bulat 0 atau lebih')).toBeVisible();
        expect(await fisik(page, 'A').getAttribute('aria-invalid')).toBe('true');
        expect((await teksSelisih(page, 'A')).tampil).toBe('-');
        ket.push(`"${v}" ditolak`);
      }
      await page.screenshot({ path: bukti('04-input-tidak-valid.png') });
      // Nilai valid menghapus pesan; "0" valid (selisih -120)
      await fisik(page, 'A').fill('0');
      await expect(baris(page, 'A').getByText('Isi bilangan bulat 0 atau lebih')).toHaveCount(0);
      expect((await teksSelisih(page, 'A')).sr).toBe('minus 120'); ket.push('"0" valid (minus 120)');
      // Simpan dengan nilai tidak valid + baris lain valid
      await fisik(page, 'A').fill('1,5');
      await fisik(page, 'C').fill('18');
      await pilihAlasan(page, 'C', 'Salah catat');
      await btnSimpan(page).click();
      await expect(page.getByText('Ada stok fisik yang bukan bilangan bulat')).toBeVisible();
      await expect(page.getByRole('alertdialog')).toHaveCount(0);
      expect(posts.length).toBe(0);
      const stokA = (await db('select stok from obat where id=$1', [ID.A]))[0].stok;
      expect(stokA).toBe(120);
      ket.push('Simpan dengan "1,5": toast galat, dialog tidak terbuka, 0 POST, stok A tetap 120');
      return ket.join('; ');
    });
  });
});

// ---------------------------------------------------------------------------------------------------------------
test.describe('AC-SO-05 validasi alasan di form', () => {
  test('minus tanpa alasan ditolak dengan pesan di baris', async ({ page }) => {
    await skenario({
      ac: 'AC-SO-05', skenario: 'Selisih minus tanpa alasan: Simpan ditolak, pesan di baris A',
      langkah: 'Isi A=118 tanpa memilih alasan; tekan Simpan opname',
      diharapkan: 'Pesan "Pilih alasan selisih" di baris A (role alert), dialog tidak terbuka, tidak ada POST, stok A tetap 120',
      bukti: bukti_rel('05-minus-tanpa-alasan.png'),
    }, async () => {
      await reset();
      await masukAPI(page, 'admin');
      await bukaOpname(page); await tungguHitung(page);
      const posts = pantauPost(page);
      await fisik(page, 'A').fill('118');
      await expect(baris(page, 'A').getByText('Pilih alasan selisih')).toHaveCount(0); // belum diklik Simpan: belum memarahi
      await btnSimpan(page).click();
      await expect(baris(page, 'A').getByText('Pilih alasan selisih')).toBeVisible();
      await expect(baris(page, 'A').getByRole('alert')).toBeVisible();
      await expect(page.getByText('1 obat berselisih belum lengkap alasannya').first()).toBeVisible();
      await expect(page.getByRole('alertdialog')).toHaveCount(0);
      expect(posts.length).toBe(0);
      expect((await db('select stok from obat where id=$1', [ID.A]))[0].stok).toBe(120);
      await page.screenshot({ path: bukti('05-minus-tanpa-alasan.png') });
      return 'pesan "Pilih alasan selisih" tampil di baris A (role alert) setelah Simpan; ringkasan bilah "1 belum lengkap alasannya"; dialog tidak terbuka; 0 POST; stok A 120';
    });
  });

  test('Lainnya tanpa catatan ditolak (juga catatan spasi saja)', async ({ page }) => {
    await skenario({
      ac: 'AC-SO-05', skenario: 'Alasan "Lainnya" tanpa catatan ditolak',
      langkah: 'A=118, alasan Lainnya, catatan kosong lalu hanya spasi; tekan Simpan; lalu isi catatan "salah hitung"',
      diharapkan: 'Pesan "Tulis catatan untuk alasan "Lainnya"" di kolom Catatan baris A; tanpa POST; setelah catatan diisi pesan hilang dan dialog konfirmasi terbuka',
      bukti: bukti_rel('05-lainnya-tanpa-catatan.png'),
    }, async () => {
      await reset();
      await masukAPI(page, 'admin');
      await bukaOpname(page); await tungguHitung(page);
      const posts = pantauPost(page);
      await fisik(page, 'A').fill('118');
      await pilihAlasan(page, 'A', 'Lainnya');
      await btnSimpan(page).click();
      const pesan = baris(page, 'A').getByText(/Tulis catatan untuk alasan/).filter({ visible: true });
      await expect(pesan.first()).toBeVisible();
      await page.screenshot({ path: bukti('05-lainnya-tanpa-catatan.png') });
      await baris(page, 'A').getByLabel(/Catatan Opname Uji A/).filter({ visible: true }).fill('   ');
      await btnSimpan(page).click();
      await expect(pesan.first()).toBeVisible();
      await expect(page.getByRole('alertdialog')).toHaveCount(0);
      expect(posts.length).toBe(0);
      await baris(page, 'A').getByLabel(/Catatan Opname Uji A/).filter({ visible: true }).fill('salah hitung');
      await expect(pesan).toHaveCount(0);
      await btnSimpan(page).click();
      await expect(page.getByRole('alertdialog')).toBeVisible();
      return 'catatan kosong dan spasi-saja ditolak (pesan di baris A, 0 POST); setelah catatan diisi pesan hilang dan dialog konfirmasi terbuka';
    });
  });

  test('Rusak/Hilang pada selisih plus: tidak ditawarkan dan ditolak bila sisa pilihan', async ({ page }) => {
    await skenario({
      ac: 'AC-SO-05', skenario: 'Rusak/Hilang pada selisih plus ditolak',
      langkah: 'C=18 (+3): buka daftar alasan. Lalu A=118, pilih Rusak, ubah fisik jadi 125 (+5), tekan Simpan',
      diharapkan: 'Daftar alasan untuk plus hanya Salah catat dan Lainnya; untuk A alasan Rusak yang tersisa ditolak dengan pesan di baris, tanpa POST',
      bukti: bukti_rel('05-rusak-pada-plus.png'),
    }, async () => {
      await reset();
      await masukAPI(page, 'admin');
      await bukaOpname(page); await tungguHitung(page);
      const posts = pantauPost(page);
      await fisik(page, 'C').fill('18');
      await baris(page, 'C').getByRole('combobox', { name: /Alasan selisih/ }).click();
      const opsiPlus = await page.getByRole('option').allTextContents();
      expect(opsiPlus.map((x) => x.trim())).toEqual(['Salah catat', 'Lainnya']);
      await page.keyboard.press('Escape');
      await fisik(page, 'A').fill('118');
      await baris(page, 'A').getByRole('combobox', { name: /Alasan selisih/ }).click();
      const opsiMinus = (await page.getByRole('option').allTextContents()).map((x) => x.trim());
      expect(opsiMinus).toEqual(['Rusak', 'Hilang', 'Salah catat', 'Lainnya']);
      await page.getByRole('option', { name: 'Rusak', exact: true }).click();
      await fisik(page, 'A').fill('125');
      await btnSimpan(page).click();
      await expect(baris(page, 'A').getByText(/hanya untuk stok fisik yang lebih sedikit/)).toBeVisible();
      await expect(page.getByRole('alertdialog')).toHaveCount(0);
      expect(posts.length).toBe(0);
      await page.screenshot({ path: bukti('05-rusak-pada-plus.png') });
      return `opsi alasan untuk plus: [${opsiPlus.map((x) => x.trim()).join(', ')}]; untuk minus: [${opsiMinus.join(', ')}]; Rusak yang tersisa pada +5 ditolak dengan pesan di baris A, 0 POST`;
    });
  });
});

// ---------------------------------------------------------------------------------------------------------------
test.describe('AC-SO-18 keadaan memuat/kosong/gagal (bagian yang butuh riwayat kosong, dijalankan sebelum simpan)', () => {
  test('Riwayat kosong: "Belum ada opname"', async ({ page }) => {
    await skenario({
      ac: 'AC-SO-18', skenario: 'Riwayat kosong (database belum punya opname)',
      langkah: 'Kosongkan penyesuaian_stok (DB lokal), buka /stok-opname?tampil=riwayat',
      diharapkan: 'Pesan "Belum ada opname", tanpa tabel, tanpa paginasi',
      bukti: bukti_rel('18-riwayat-kosong.png'),
    }, async () => {
      await reset();
      await masukAPI(page, 'admin');
      await bukaOpname(page, '?tampil=riwayat');
      await expect(page.getByText('Belum ada opname')).toBeVisible();
      await expect(page.locator('tbody tr')).toHaveCount(0);
      await page.screenshot({ path: bukti('18-riwayat-kosong.png') });
      return '"Belum ada opname" tampil, 0 baris tabel';
    });
  });
});

// ---------------------------------------------------------------------------------------------------------------
test.describe('AC-SO-06 simpan dan efeknya di UI', () => {
  test('simpan 3 baris contoh: hanya 2 masuk riwayat, stok berubah di Data Obat', async ({ page }) => {
    await skenario({
      ac: 'AC-SO-06', skenario: 'A=118 (Rusak), B=40 (sama), C=18 (Salah catat) lalu Simpan',
      langkah: 'Isi 3 baris, Simpan opname, baca dialog, "Simpan 2 penyesuaian"; buka tab Riwayat; buka Data Obat; cek DB',
      diharapkan: 'Dialog memuat 2 obat (A, C; B tidak); toast "2 obat disesuaikan"; Riwayat 2 baris (A -2 Rusak, C +3 Salah catat), B tidak ada; Data Obat A=118, C=18, B=40; DB: 2 baris penyesuaian_stok',
      bukti: `${bukti_rel('06-dialog-ringkasan.png')}, ${bukti_rel('06-riwayat-setelah-simpan.png')}, ${bukti_rel('06-data-obat.png')}`,
    }, async () => {
      await reset();
      await masukAPI(page, 'admin');
      await bukaOpname(page); await tungguHitung(page);
      let respons = null;
      page.on('response', async (r) => { if (r.request().method() === 'POST' && /\/api\/stok-opname(\?|$)/.test(r.url())) respons = r.status(); });
      await fisik(page, 'A').fill('118'); await pilihAlasan(page, 'A', 'Rusak');
      await fisik(page, 'B').fill('40');
      await fisik(page, 'C').fill('18'); await pilihAlasan(page, 'C', 'Salah catat');
      await expect(page.getByText(/Dihitung 3 dari/)).toBeVisible();
      await expect(page.getByText(/, 2 berselisih/)).toBeVisible();
      await btnSimpan(page).click();
      const dlg = page.getByRole('alertdialog');
      await expect(dlg).toBeVisible();
      await expect(dlg.getByText('Simpan 2 penyesuaian stok?')).toBeVisible();
      const teksDialog = (await dlg.innerText()).replace(/\s+/g, ' ');
      expect(teksDialog).toContain('Opname Uji A'); expect(teksDialog).toContain('Opname Uji C'); expect(teksDialog).not.toContain('Opname Uji B');
      expect(teksDialog).toContain('120 → 118'); expect(teksDialog).toContain('15 → 18');
      await page.waitForTimeout(700); // animasi dialog selesai
      await page.screenshot({ path: bukti('06-dialog-ringkasan.png') });
      await dlg.getByRole('button', { name: 'Simpan 2 penyesuaian' }).click();
      await expect(page.getByText('2 obat disesuaikan').first()).toBeVisible();
      await expect(page.getByRole('alertdialog')).toHaveCount(0);
      expect(respons).toBe(201);
      // DB
      const ps = await db('select obat_id, stok_sebelum, stok_sesudah, selisih, alasan from penyesuaian_stok order by obat_id');
      expect(ps.length).toBe(2);
      const pa = ps.find((x) => x.obat_id === ID.A), pc = ps.find((x) => x.obat_id === ID.C);
      expect([pa.stok_sebelum, pa.stok_sesudah, pa.selisih, pa.alasan]).toEqual([120, 118, -2, 'Rusak']);
      expect([pc.stok_sebelum, pc.stok_sesudah, pc.selisih, pc.alasan]).toEqual([15, 18, 3, 'Salah catat']);
      expect(ps.find((x) => x.obat_id === ID.B)).toBeUndefined();
      const stok = Object.fromEntries((await db('select id, stok from obat where id = any($1)', [[ID.A, ID.B, ID.C]])).map((x) => [x.id, x.stok]));
      expect([stok[ID.A], stok[ID.B], stok[ID.C]]).toEqual([118, 40, 18]);
      // Form dibersihkan, stok sistem di tabel diperbarui
      await expect(fisik(page, 'A')).toHaveValue('');
      await expect(baris(page, 'A')).toContainText('118');
      // Riwayat lewat toast/tab
      await page.getByRole('radio', { name: 'Riwayat' }).click();
      await expect(page).toHaveURL(/tampil=riwayat/);
      await expect(page.locator('tbody tr')).toHaveCount(2);
      const teksRiw = (await page.locator('tbody').innerText()).replace(/\s+/g, ' ');
      expect(teksRiw).toContain('Opname Uji A'); expect(teksRiw).toContain('Opname Uji C'); expect(teksRiw).not.toContain('Opname Uji B');
      await page.screenshot({ path: bukti('06-riwayat-setelah-simpan.png') });
      // Data Obat
      await page.goto('/obat?q=' + encodeURIComponent('Opname Uji A'));
      const rowA = page.locator('tbody tr').filter({ hasText: 'Opname Uji A' }).first();
      await expect(rowA).toBeVisible();
      const teksA = (await rowA.innerText()).replace(/\s+/g, ' ');
      expect(teksA).toMatch(/118/);
      await page.screenshot({ path: bukti('06-data-obat.png') });
      await page.goto('/obat?q=' + encodeURIComponent('Opname Uji C'));
      const rowC = page.locator('tbody tr').filter({ hasText: 'Opname Uji C' }).first();
      await expect(rowC).toBeVisible();
      expect((await rowC.innerText()).replace(/\s+/g, ' ')).toMatch(/18 ?strip/);
      return `POST 201; dialog memuat A dan C saja ("120 → 118", "15 → 18"); DB 2 baris (A 120/118/-2 Rusak, C 15/18/+3 Salah catat), B tanpa baris; stok A/B/C = 118/40/18; Riwayat 2 baris tanpa B; Data Obat A="${teksA.slice(0, 120)}"`;
    });
  });
});

// ---------------------------------------------------------------------------------------------------------------
test.describe('AC-SO-11 riwayat', () => {
  test.beforeEach(async () => { await seedRiwayat(); });

  test('kolom, urutan terbaru di atas, paginasi server', async ({ page }) => {
    await skenario({
      ac: 'AC-SO-11', skenario: 'Kolom riwayat, urutan terbaru di atas, paginasi (25 baris contoh, 20 per halaman)',
      langkah: 'Seed 25 baris (SQL, DB lokal). Buka Riwayat di layar 1600px; bandingkan urutan dengan DB; klik halaman 2 lalu 1',
      diharapkan: 'Kolom Tanggal, Obat, Sebelum → sesudah, Selisih, Alasan, Catatan, Dicatat oleh; baris terbaru (created_at) di atas; halaman 1 = 20 baris, halaman 2 = 5; URL ?hal=2; ringkasan "1-20 dari 25"',
      bukti: bukti_rel('11-riwayat-kolom.png'),
    }, async () => {
      await masukAPI(page, 'admin');
      await page.setViewportSize({ width: 1600, height: 900 });
      await bukaOpname(page, '?tampil=riwayat');
      await expect(page.locator('tbody tr')).toHaveCount(20);
      const kepala = (await page.locator('thead th').allTextContents()).map((x) => x.trim());
      expect(kepala).toEqual(['Tanggal', 'Obat', 'Sebelum → sesudah', 'Selisih', 'Alasan', 'Catatan', 'Dicatat oleh']);
      await page.screenshot({ path: bukti('11-riwayat-kolom.png') });
      const catatan = await page.locator('tbody tr').evaluateAll((trs) => trs.map((t) => t.querySelectorAll('td')[5].textContent.trim()));
      const urutDb = (await db('select catatan from penyesuaian_stok order by created_at desc, id desc limit 20')).map((x) => x.catatan);
      expect(catatan).toEqual(urutDb);
      // isi sel satu baris vs DB
      const r0 = (await db('select p.*, o.nama, o.kode, u.nama as nu from penyesuaian_stok p join obat o on o.id=p.obat_id left join users u on u.id=p.user_id order by p.created_at desc, p.id desc limit 1'))[0];
      const sel0 = (await page.locator('tbody tr').first().innerText()).replace(/\s+/g, ' ');
      expect(sel0).toContain(r0.nama); expect(sel0).toContain(r0.kode); expect(sel0).toContain(r0.alasan); expect(sel0).toContain(r0.catatan); expect(sel0).toContain(`100 → ${r0.stok_sesudah}`);
      expect(sel0).toContain(r0.nu);
      const tglDb = (await db("select to_char(tanggal,'DD/MM/YYYY') d, to_char(created_at at time zone 'Asia/Jakarta','HH24.MI') j from penyesuaian_stok order by created_at desc, id desc limit 1"))[0];
      expect(sel0).toContain(tglDb.d); expect(sel0).toContain(tglDb.j);
      await expect(page.getByText('1-20 dari 25 penyesuaian')).toBeVisible();
      await page.getByRole('button', { name: 'Halaman 2' }).click();
      await expect(page).toHaveURL(/hal=2/);
      await expect(page.getByText('21-25 dari 25 penyesuaian')).toBeVisible();
      await expect(page.locator('tbody tr')).toHaveCount(5);
      const cat2 = await page.locator('tbody tr').evaluateAll((trs) => trs.map((t) => t.querySelectorAll('td')[5].textContent.trim()));
      const urut2 = (await db('select catatan from penyesuaian_stok order by created_at desc, id desc offset 20 limit 20')).map((x) => x.catatan);
      expect(cat2).toEqual(urut2);
      await page.screenshot({ path: bukti('11-riwayat-halaman-2.png') });
      await page.getByRole('button', { name: 'Halaman 1' }).click();
      await expect(page.locator('tbody tr')).toHaveCount(20);
      await expect(page).not.toHaveURL(/hal=/);
      return `7 kolom sesuai FR-SO-08 (di 1600px; di 1366px kolom Catatan pindah ke bawah nama obat, di bawah 1280 kolom lain ikut menyusut); urutan 20 baris halaman 1 dan 5 baris halaman 2 sama dengan DB (created_at menurun); isi baris pertama cocok DB; paginasi 1-20/21-25 dari 25, URL ?hal=2`;
    });
  });

  test('cari nama/kode, filter alasan, rentang tanggal, gabungan', async ({ page }) => {
    await skenario({
      ac: 'AC-SO-11', skenario: 'Cari nama/kode, filter alasan, rentang tanggal menyaring benar',
      langkah: 'Cari "Uji D"; cari kode obat D; filter alasan Hilang; rentang tanggal 5 hari lalu s/d 5 hari lalu; kombinasi; Atur ulang',
      diharapkan: 'Jumlah baris/total tiap saringan = hitungan SQL; URL memuat ?q=, ?alasan=, ?dari=&sampai=; paginasi kembali ke halaman 1 saat saringan berubah; Atur ulang mengosongkan',
      bukti: bukti_rel('11-riwayat-filter.png'),
    }, async () => {
      await masukAPI(page, 'admin');
      await bukaOpname(page, '?tampil=riwayat');
      await expect(page.locator('tbody tr')).toHaveCount(20);
      const total = async () => { const t = await page.getByText(/dari \d+ penyesuaian/).textContent().catch(() => null); return t ? Number(/dari (\d+)/.exec(t)[1]) : (await page.locator('tbody tr').count()); };
      const ket = [];
      // 1) cari nama
      await page.getByPlaceholder('Cari nama atau kode obat').fill('Uji D');
      await expect(page).toHaveURL(/q=Uji(\+|%20)D/);
      const nD = Number((await db("select count(*) n from penyesuaian_stok where obat_id=$1", [ID.D]))[0].n);
      await expect.poll(async () => page.locator('tbody tr').count()).toBe(nD);
      ket.push(`cari "Uji D": ${nD} baris`);
      // 2) cari kode
      const kodeD = (await db('select kode from obat where id=$1', [ID.D]))[0].kode;
      await page.getByPlaceholder('Cari nama atau kode obat').fill(kodeD);
      await expect(page).toHaveURL(new RegExp(`q=${kodeD}`));
      await expect.poll(async () => page.locator('tbody tr').count()).toBe(nD);
      ket.push(`cari kode "${kodeD}": ${nD} baris`);
      await page.getByRole('button', { name: 'Atur ulang' }).first().click();
      await expect(page).not.toHaveURL(/q=/);
      await expect(page.locator('tbody tr')).toHaveCount(20);
      // 3) alasan
      await page.getByRole('combobox', { name: 'Filter alasan' }).click();
      await page.getByRole('option', { name: 'Hilang', exact: true }).click();
      await expect(page).toHaveURL(/alasan=Hilang/);
      const nH = Number((await db("select count(*) n from penyesuaian_stok where alasan='Hilang'"))[0].n);
      await expect.poll(async () => page.locator('tbody tr').count()).toBe(Math.min(nH, 20));
      const badges = await page.locator('tbody tr').evaluateAll((trs) => trs.map((t) => t.querySelectorAll('td')[4].textContent.trim()));
      expect(new Set(badges)).toEqual(new Set(['Hilang']));
      ket.push(`alasan Hilang: ${nH} baris, semua berlabel Hilang`);
      await page.screenshot({ path: bukti('11-riwayat-filter.png') });
      // 4) tanggal: 5 hari lalu
      await page.getByRole('button', { name: 'Atur ulang' }).first().click();
      const lima = (await db("select to_char(CURRENT_DATE - 5, 'YYYY-MM-DD') d"))[0].d;
      await page.getByLabel('Dari', { exact: true }).fill(lima);
      await page.getByLabel('Sampai', { exact: true }).fill(lima);
      await expect(page).toHaveURL(new RegExp(`dari=${lima}`));
      await expect(page).toHaveURL(new RegExp(`sampai=${lima}`));
      const nT = Number((await db("select count(*) n from penyesuaian_stok where tanggal between CURRENT_DATE-5 and CURRENT_DATE-5"))[0].n);
      await expect.poll(async () => page.locator('tbody tr').count()).toBe(nT);
      ket.push(`tanggal ${lima}: ${nT} baris`);
      // 5) rentang lebar: 5 hari lalu s/d hari ini
      await page.getByLabel('Dari', { exact: true }).fill(lima);
      const hariIni = (await db("select to_char(CURRENT_DATE, 'YYYY-MM-DD') d"))[0].d;
      await page.getByLabel('Sampai', { exact: true }).fill(hariIni);
      const nR = Number((await db("select count(*) n from penyesuaian_stok where tanggal between CURRENT_DATE-5 and CURRENT_DATE"))[0].n);
      await expect.poll(async () => page.locator('tbody tr').count()).toBe(Math.min(nR, 20));
      ket.push(`rentang ${lima}..${hariIni}: ${nR} baris`);
      // 6) gabungan alasan + rentang
      await page.getByRole('combobox', { name: 'Filter alasan' }).click();
      await page.getByRole('option', { name: 'Rusak', exact: true }).click();
      const nG = Number((await db("select count(*) n from penyesuaian_stok where tanggal between CURRENT_DATE-5 and CURRENT_DATE and alasan='Rusak'"))[0].n);
      await expect.poll(async () => page.locator('tbody tr').count()).toBe(Math.min(nG, 20));
      ket.push(`Rusak + rentang: ${nG} baris`);
      // 7) tidak cocok
      await page.getByRole('combobox', { name: 'Filter alasan' }).click();
      await page.getByRole('option', { name: 'Hilang', exact: true }).click();
      await page.getByPlaceholder('Cari nama atau kode obat').fill('tidak-ada-obat-ini');
      await expect(page.getByText('Tidak ada opname yang cocok')).toBeVisible();
      ket.push('tidak cocok: "Tidak ada opname yang cocok"');
      // 8) paginasi kembali ke hal 1 saat saring berubah
      await page.getByRole('button', { name: 'Atur ulang' }).first().click();
      await expect(page.locator('tbody tr')).toHaveCount(20);
      await page.getByRole('button', { name: 'Halaman 2' }).click();
      await expect(page).toHaveURL(/hal=2/);
      await page.getByRole('combobox', { name: 'Filter alasan' }).click();
      await page.getByRole('option', { name: 'Lainnya', exact: true }).click();
      await expect(page).not.toHaveURL(/hal=/);
      ket.push('mengubah saringan saat di halaman 2 -> hal dihapus (kembali ke 1)');
      return ket.join('; ');
    });
  });
});

// ---------------------------------------------------------------------------------------------------------------
test.describe('AC-SO-12 tanpa ubah/hapus', () => {
  test('riwayat tanpa tombol ubah/hapus', async ({ page }) => {
    await skenario({
      ac: 'AC-SO-12', skenario: 'Tidak ada tombol/tautan ubah atau hapus di riwayat',
      langkah: 'Buka Riwayat (25 baris contoh); daftar semua tombol/tautan di tabel dan di halaman; coba menu klik kanan/aksi baris',
      diharapkan: 'Tabel tanpa tombol, tautan, atau menu aksi; tidak ada kontrol bernama ubah/edit/hapus/batal/koreksi',
      bukti: bukti_rel('12-riwayat-tanpa-aksi.png'),
    }, async () => {
      await seedRiwayat();
      await masukAPI(page, 'admin');
      await bukaOpname(page, '?tampil=riwayat');
      await expect(page.locator('tbody tr')).toHaveCount(20);
      const dalamTabel = await page.locator('tbody').locator('button, a, [role="button"], [role="menuitem"], input, select').count();
      expect(dalamTabel).toBe(0);
      const th = (await page.locator('thead th').allTextContents()).map((x) => x.trim());
      expect(th.some((x) => /aksi|ubah|hapus/i.test(x))).toBe(false);
      const kontrol = await page.locator('main').getByRole('button').evaluateAll((els) => els.map((e) => (e.getAttribute('aria-label') || e.textContent).trim()).filter(Boolean));
      const terlarang = kontrol.filter((x) => /ubah|edit|hapus|delete|batal|koreksi|revisi/i.test(x));
      expect(terlarang).toEqual([]);
      await page.screenshot({ path: bukti('12-riwayat-tanpa-aksi.png') });
      return `0 kontrol di dalam tbody; header kolom: [${th.join(', ')}]; tombol di halaman: [${[...new Set(kontrol)].join(', ')}] (tidak ada yang bernama ubah/hapus/batal/koreksi)`;
    });
  });
});

// ---------------------------------------------------------------------------------------------------------------
test.describe('AC-SO-15 kartu stok', () => {
  test('baris "Penyesuaian" di kartu stok A dan C', async ({ page }) => {
    await skenario({
      ac: 'AC-SO-15', skenario: 'Kartu stok menampilkan baris Penyesuaian (A keluar 2, sisa 118; C masuk 3) dan saldo berjalan konsisten',
      langkah: 'Opname lewat UI: A=118 Rusak, C=18 Salah catat; catat penjualan A 5 lewat API lokal; buka Laporan > Kartu stok A lalu C',
      diharapkan: 'Baris "Penyesuaian · Opname: Rusak" Keluar 2 Sisa 118; baris penjualan berikutnya Sisa 113; saldo awal 120, saldo akhir 113; C: Penyesuaian Masuk 3 Sisa 18',
      bukti: `${bukti_rel('15-kartu-stok-A.png')}, ${bukti_rel('15-kartu-stok-C.png')}`,
    }, async () => {
      await reset();
      await db('delete from barang_keluar where obat_id = any($1)', [[ID.A, ID.B, ID.C]]);
      await db('delete from barang_masuk where obat_id = any($1)', [[ID.A, ID.B, ID.C]]);
      await masukAPI(page, 'admin');
      await bukaOpname(page); await tungguHitung(page);
      await fisik(page, 'A').fill('118'); await pilihAlasan(page, 'A', 'Rusak');
      await fisik(page, 'C').fill('18'); await pilihAlasan(page, 'C', 'Salah catat');
      await btnSimpan(page).click();
      await page.getByRole('alertdialog').getByRole('button', { name: 'Simpan 2 penyesuaian' }).click();
      await expect(page.getByText('2 obat disesuaikan').first()).toBeVisible();
      // penjualan 5 dari A sesudah opname (API backend lokal)
      const t = await tokenAdmin();
      const tgl = (await db("select to_char(CURRENT_DATE,'YYYY-MM-DD') d"))[0].d;
      const res = await fetch(`${BE}/api/barang-keluar`, { method: 'POST', headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${t}` }, body: JSON.stringify({ tanggal: tgl, obat_id: ID.A, jumlah: 5, keterangan: 'Penjualan' }) });
      expect(res.status).toBe(201);
      await page.goto(`/laporan?tab=kartu-stok&obat=${ID.A}`);
      await expect(page.locator('tbody tr').filter({ hasText: 'Penyesuaian' })).toHaveCount(1);
      const barisA = (await page.locator('tbody tr').allInnerTexts()).map((x) => x.replace(/\s+/g, ' ').trim());
      const adj = page.locator('tbody tr').filter({ hasText: 'Penyesuaian' });
      const sel = (await adj.locator('td').allInnerTexts()).map((x) => x.replace(/\s+/g, ' ').trim());
      expect(sel.join('|')).toContain('Opname: Rusak');
      const idx = (n) => sel.findIndex((x) => x.includes(n));
      // kolom: Tanggal, Keterangan, Masuk, Keluar, Sisa
      expect(sel[2]).toBe('-'); expect(sel[3]).toBe('2'); expect(sel[4]).toBe('118');
      const penj = (await page.locator('tbody tr').filter({ hasText: 'Penjualan' }).locator('td').allInnerTexts()).map((x) => x.trim());
      expect(penj[3]).toBe('5'); expect(penj[4]).toBe('113');
      await expect(page.getByText('Saldo awal').first()).toBeVisible();
      const ringkas = (await page.locator('main').innerText()).replace(/\s+/g, ' ');
      expect(ringkas).toMatch(/Saldo awal\s*120/); expect(ringkas).toMatch(/Saldo akhir\s*113/);
      await page.screenshot({ path: bukti('15-kartu-stok-A.png') });
      await page.goto(`/laporan?tab=kartu-stok&obat=${ID.C}`);
      const adjC = page.locator('tbody tr').filter({ hasText: 'Penyesuaian' });
      await expect(adjC).toHaveCount(1);
      const selC = (await adjC.locator('td').allInnerTexts()).map((x) => x.replace(/\s+/g, ' ').trim());
      expect(selC.join('|')).toContain('Opname: Salah catat');
      expect(selC[2]).toBe('3'); expect(selC[3]).toBe('-'); expect(selC[4]).toBe('18');
      await page.screenshot({ path: bukti('15-kartu-stok-C.png') });
      void barisA; void idx;
      return `A: [${sel.join(' | ')}] lalu penjualan [${penj.slice(0, 5).join(' | ')}]; saldo awal 120 -> akhir 113; C: [${selC.join(' | ')}]`;
    });
  });
});

// ---------------------------------------------------------------------------------------------------------------
test.describe('AC-SO-18 keadaan UI, URL, pembaca layar', () => {
  test('memuat: Hitung stok dan Riwayat menampilkan kerangka dan aria-busy', async ({ page }) => {
    await skenario({
      ac: 'AC-SO-18', skenario: 'Keadaan memuat (respons API ditunda 3 detik)',
      langkah: 'Tunda GET /api/stok-opname/obat dan GET /api/stok-opname 3 dtk; buka kedua tampilan',
      diharapkan: 'Tabel berstatus aria-busy="true" dengan baris kerangka; tidak ada pesan kosong/gagal saat memuat; setelah respons data tampil',
      bukti: `${bukti_rel('18-hitung-memuat.png')}, ${bukti_rel('18-riwayat-memuat.png')}`,
    }, async () => {
      await seedRiwayat();
      await masukAPI(page, 'admin');
      await page.route(/\/api\/stok-opname\/obat/, async (r) => { await new Promise((s) => setTimeout(s, 3500)); await r.fallback(); });
      await page.route(/\/api\/stok-opname(\?|$)/, async (r) => { await new Promise((s) => setTimeout(s, 3500)); await r.fallback(); });
      await page.goto('/stok-opname');
      await expect(page.getByRole('heading', { name: 'Stok Opname' })).toBeVisible();
      await expect(page.locator('[aria-busy="true"]')).toBeVisible();
      const nSkel = await page.locator('tbody tr').count();
      expect(nSkel).toBeGreaterThan(0);
      await expect(page.getByText('Belum ada obat')).toHaveCount(0);
      await expect(page.getByText('Daftar obat belum bisa dimuat')).toHaveCount(0);
      await page.screenshot({ path: bukti('18-hitung-memuat.png') });
      await tungguHitung(page);
      await expect(page.locator('[aria-busy="true"]')).toHaveCount(0);
      await page.goto('/stok-opname?tampil=riwayat');
      await expect(page.locator('[aria-busy="true"]')).toBeVisible();
      await expect(page.getByText('Belum ada opname')).toHaveCount(0);
      await expect(page.getByText('Riwayat belum bisa dimuat')).toHaveCount(0);
      await page.screenshot({ path: bukti('18-riwayat-memuat.png') });
      await expect(page.locator('tbody tr')).toHaveCount(20);
      await expect(page.locator('[aria-busy="true"]')).toHaveCount(0);
      return `Hitung: aria-busy true + ${nSkel} baris kerangka, tanpa pesan kosong/gagal, lalu data tampil; Riwayat: sama`;
    });
  });

  test('kosong: daftar obat kosong (dipalsukan), tidak ada yang cocok, belum berselisih', async ({ page }) => {
    await skenario({
      ac: 'AC-SO-18', skenario: 'Keadaan kosong di Hitung stok',
      langkah: 'Palsukan GET /obat = []; lalu pada data normal: buka ?q=zzz-tidak-ada, lalu ?saring=selisih tanpa isian (kasus "Semua obat sudah dihitung" untuk saringan Belum dihitung TIDAK diuji)',
      diharapkan: '"Belum ada obat" (daftar kosong); "Tidak ada obat yang cocok"; "Belum ada obat yang berselisih"',
      bukti: bukti_rel('18-hitung-kosong.png'),
    }, async () => {
      await masukAPI(page, 'admin');
      await page.route(/\/api\/stok-opname\/obat/, (r) => r.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify({ success: true, data: [] }) }));
      await bukaOpname(page);
      await expect(page.getByText('Belum ada obat', { exact: true })).toBeVisible();
      await expect(page.getByText('Tambahkan obat di Data Obat lebih dulu.')).toBeVisible();
      await page.screenshot({ path: bukti('18-hitung-kosong.png') });
      await page.unroute(/\/api\/stok-opname\/obat/);
      await reset();
      await page.goto('/stok-opname?q=zzz-tidak-ada');
      await expect(page.getByText('Tidak ada obat yang cocok')).toBeVisible();
      await page.goto('/stok-opname?saring=selisih');
      await expect(page.getByText('Belum ada obat yang berselisih')).toBeVisible();
      return '"Belum ada obat" + petunjuk (daftar dipalsukan kosong); "Tidak ada obat yang cocok" (q=zzz-tidak-ada); "Belum ada obat yang berselisih" (saring=selisih tanpa isian)';
    });
  });

  test('gagal: pesan jujur + Coba lagi memulihkan (Hitung dan Riwayat)', async ({ page }) => {
    test.setTimeout(180_000);
    await skenario({
      ac: 'AC-SO-18', skenario: 'Keadaan gagal memuat (API dipalsukan 500) lalu pulih lewat "Coba lagi"',
      langkah: 'Palsukan 500 untuk GET /obat dan GET riwayat; baca pesan; lepas pemalsuan; klik "Coba lagi"',
      diharapkan: '"Daftar obat belum bisa dimuat ... Ini bukan berarti tidak ada obat" dan "Riwayat belum bisa dimuat ... bukan berarti belum ada opname"; tombol Coba lagi memuat data',
      bukti: `${bukti_rel('18-hitung-gagal.png')}, ${bukti_rel('18-riwayat-gagal.png')}`,
    }, async () => {
      await seedRiwayat();
      await masukAPI(page, 'admin');
      const gagal = (r) => r.fulfill({ status: 500, contentType: 'application/json', body: JSON.stringify({ success: false, message: 'Internal server error' }) });
      await page.route(/\/api\/stok-opname\/obat/, gagal);
      await bukaOpname(page);
      await expect(page.getByText('Daftar obat belum bisa dimuat')).toBeVisible({ timeout: 40_000 });
      await expect(page.getByText('Ini bukan berarti tidak ada obat')).toBeVisible();
      await expect(page.getByText('Belum ada obat', { exact: true })).toHaveCount(0);
      await page.screenshot({ path: bukti('18-hitung-gagal.png') });
      await page.unroute(/\/api\/stok-opname\/obat/);
      await page.getByRole('status').getByRole('button', { name: 'Coba lagi' }).click();
      await tungguHitung(page);
      await page.route(/\/api\/stok-opname(\?|$)/, gagal);
      await page.goto('/stok-opname?tampil=riwayat');
      await expect(page.getByText('Riwayat belum bisa dimuat')).toBeVisible({ timeout: 40_000 });
      await expect(page.getByText(/bukan berarti belum ada opname/)).toBeVisible();
      await expect(page.getByText('Belum ada opname', { exact: true })).toHaveCount(0);
      await page.screenshot({ path: bukti('18-riwayat-gagal.png') });
      await page.unroute(/\/api\/stok-opname(\?|$)/);
      await page.getByRole('status').getByRole('button', { name: 'Coba lagi' }).click();
      await expect(page.locator('tbody tr')).toHaveCount(20);
      return 'Hitung: pesan gagal jujur lalu Coba lagi memuat daftar; Riwayat: pesan gagal jujur lalu Coba lagi memuat 20 baris; pesan "kosong" tidak muncul saat gagal';
    });
  });

  test('filter tersimpan di URL dan pulih saat muat ulang (Hitung dan Riwayat)', async ({ page }) => {
    await skenario({
      ac: 'AC-SO-18', skenario: 'Filter di URL: Hitung (q, kategori, saring), Riwayat (q, alasan, dari, sampai, hal)',
      langkah: 'Atur filter lewat kontrol, baca URL, muat ulang halaman; buka URL berparameter langsung',
      diharapkan: 'URL memuat parameter filter; setelah reload kolom/combobox/segmen menampilkan nilai yang sama dan hasil sama',
      bukti: bukti_rel('18-filter-url.png'),
    }, async () => {
      await seedRiwayat();
      await masukAPI(page, 'admin');
      await bukaOpname(page); await tungguHitung(page);
      await page.getByPlaceholder('Cari nama atau kode obat').fill('Opname');
      await page.getByRole('combobox', { name: 'Filter kategori' }).click();
      await page.getByRole('option', { name: /^Vitamin/ }).click();
      await page.getByRole('radio', { name: 'Belum dihitung' }).click();
      await expect(page).toHaveURL(/q=Opname/); await expect(page).toHaveURL(/kategori=Vitamin/); await expect(page).toHaveURL(/saring=belum/);
      const url1 = sebut(page);
      const ada1 = await page.locator('tbody tr').count();
      await page.reload();
      await expect(page.getByPlaceholder('Cari nama atau kode obat')).toHaveValue('Opname');
      await expect(page.getByRole('radio', { name: 'Belum dihitung' })).toHaveAttribute('aria-checked', 'true');
      await expect(page.getByRole('combobox', { name: 'Filter kategori' })).toHaveValue(/Vitamin/);
      await expect(page.locator('tbody tr')).toHaveCount(ada1);
      expect(sebut(page)).toBe(url1);
      await page.screenshot({ path: bukti('18-filter-url.png') });
      // Riwayat
      const lima = (await db("select to_char(CURRENT_DATE - 5, 'YYYY-MM-DD') d"))[0].d;
      await page.goto(`/stok-opname?tampil=riwayat&q=Uji&alasan=Rusak&dari=${lima}&sampai=${lima}`);
      await expect(page.getByPlaceholder('Cari nama atau kode obat')).toHaveValue('Uji');
      await expect(page.getByRole('combobox', { name: 'Filter alasan' })).toHaveValue('Rusak');
      await expect(page.getByLabel('Dari', { exact: true })).toHaveValue(lima);
      await expect(page.getByLabel('Sampai', { exact: true })).toHaveValue(lima);
      const n = Number((await db("select count(*) n from penyesuaian_stok where alasan='Rusak' and tanggal = CURRENT_DATE-5"))[0].n);
      await expect.poll(async () => page.locator('tbody tr').count()).toBe(n);
      await page.goto('/stok-opname?tampil=riwayat&hal=2');
      await expect(page.getByText('21-25 dari 25 penyesuaian')).toBeVisible();
      await page.reload();
      await expect(page.getByText('21-25 dari 25 penyesuaian')).toBeVisible();
      return `Hitung: URL "${url1}", reload memulihkan cari/kategori/segmen dan ${ada1} baris; Riwayat: q+alasan+dari+sampai dari URL langsung memulihkan semua kontrol (${n} baris = DB); ?hal=2 bertahan setelah reload`;
    });
  });

  test('selisih terbaca pembaca layar ("minus 2") tanpa bergantung warna', async ({ page }) => {
    await skenario({
      ac: 'AC-SO-18', skenario: 'Selisih terbaca pembaca layar tanpa bergantung warna (Hitung, dialog, Riwayat)',
      langkah: 'Isi A=118 (-2) dan C=18 (+3); baca pohon aksesibilitas baris dan dialog; lihat warna teks selisih; lihat Riwayat',
      diharapkan: 'Pohon aksesibilitas memuat "minus 2"/"plus 3" (tanda -/+ visual disembunyikan dari pembaca layar); warna teks selisih sama dengan teks biasa (bukan merah/hijau); arah selisih jelas dari tanda +/− saja',
      bukti: bukti_rel('18-selisih-sr.png'),
    }, async () => {
      await seedRiwayat();
      await masukAPI(page, 'admin');
      await bukaOpname(page); await tungguHitung(page);
      await fisik(page, 'A').fill('118'); await pilihAlasan(page, 'A', 'Rusak');
      await fisik(page, 'C').fill('18'); await pilihAlasan(page, 'C', 'Salah catat');
      const snapA = await baris(page, 'A').ariaSnapshot();
      const snapC = await baris(page, 'C').ariaSnapshot();
      expect(snapA).toContain('minus 2'); expect(snapA).not.toContain(MINUS);
      expect(snapC).toContain('plus 3');
      // warna: bandingkan dengan teks biasa (nama obat)
      const warna = await baris(page, 'A').evaluate((tr) => {
        const s = tr.querySelectorAll('td')[3].querySelector('span.font-semibold');
        const n = tr.querySelector('td span.font-medium');
        return { selisih: getComputedStyle(s).color, nama: getComputedStyle(n).color };
      });
      expect(warna.selisih).toBe(warna.nama);
      await page.screenshot({ path: bukti('18-selisih-sr.png') });
      await btnSimpan(page).click();
      const dlg = page.getByRole('alertdialog');
      const snapDlg = await dlg.ariaSnapshot();
      expect(snapDlg).toContain('minus 2'); expect(snapDlg).toContain('plus 3');
      await dlg.getByRole('button', { name: 'Periksa lagi' }).click();
      // Riwayat
      await page.goto('/stok-opname?tampil=riwayat');
      await expect(page.locator('tbody tr')).toHaveCount(20);
      const snapR = await page.locator('tbody tr').first().ariaSnapshot();
      expect(snapR).toMatch(/(minus|plus) \d/);
      // tanda "-" kosong tidak dibacakan (aria-hidden)
      await bukaOpname(page); await tungguHitung(page);
      const snapKosong = await baris(page, 'B').ariaSnapshot();
      expect(snapKosong).not.toMatch(/^\s*- text: "?-"?\s*$/m);
      return `snapshot aksesibilitas baris A memuat "minus 2" (tanpa U+2212), C "plus 3"; dialog memuat keduanya; Riwayat baris pertama: ${snapR.replace(/\s+/g, ' ').match(/(minus|plus) \d+/)?.[0]}; warna teks selisih = warna teks biasa (${warna.selisih}), jadi arah hanya dari tanda +/- dan teks sr-only`;
    });
  });
});
