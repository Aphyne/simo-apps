const pool = require('../db/pool');
const { periksaAngka, idValid, tanggalValid } = require('../utils/validasi');
const { kalkulasiLengkap, kalkulasiStepByStep, normalisasiLeadTime } = require('../services/eoqService');
const { hitungUlangObat } = require('../services/stokService');
const { hitungEstimasiHabis } = require('../utils/estimasi');
const { bangunOrderBy, kondisiExpired } = require('../utils/urutObat');

// Ekspresi SQL yang HARUS persis sama logikanya dengan hitungStatus() di bawah —
// dipakai di WHERE clause getAll() supaya filter status difilter di database
// (sebelum LIMIT/OFFSET), bukan di memori setelah data sudah dipotong per halaman.
// ROP selalu dibandingkan setelah dibulatkan ke atas (CEIL), sama dengan yang ditampilkan. Hitungan baru sudah
// bulat (eoqService); CEIL menjaga baris lama yang masih tersimpan desimal tetap konsisten.
// Lead time efektif = lead time supplier bila ada, lalu lead time obat, minimal 1 hari (sama dengan hitungUlangObat).
const LT_SQL = `GREATEST(1, COALESCE((SELECT s_lt.lead_time_avg FROM supplier s_lt WHERE s_lt.id = o.supplier_id), o.lead_time, 1))`;
// Mendekati ROP = stok akan menyentuh ROP dalam satu kali lead time: stok <= ROP + ceil(d x LT)
// (keputusan Boss 28 Nov 2026, menggantikan 1,5 x ROP). Kedua suku dibulatkan ke atas, sama dengan tampilan.
const BATAS_KUNING_SQL = `(CEIL(o.rop) + CEIL(ROUND((COALESCE(o.demand_harian, 0) * ${LT_SQL})::numeric, 2)))`;
const STATUS_SQL = `(
  CASE
    WHEN o.rop IS NULL OR o.rop <= 0 THEN 'AMAN'
    WHEN o.stok <= CEIL(o.rop) THEN 'HARUS_REORDER'
    WHEN o.stok <= ${BATAS_KUNING_SQL} THEN 'MENDEKATI_ROP'
    ELSE 'AMAN'
  END
)`;

// EOQ dan ROP ditampilkan dan dibandingkan sebagai satuan utuh, dibulatkan ke atas (keputusan Boss 25 Nov 2026).
// null tetap null (belum bisa dihitung).
function bulatAtas(nilai) {
  if (nilai === null || nilai === undefined) return null;
  const n = parseFloat(nilai);
  return Number.isFinite(n) ? Math.ceil(n) : null;
}

// Batas kuning = ROP bulat + ceil(d x LT). Dibulatkan dulu ke 2 desimal (galat pecahan biner).
function batasKuning(ropNum, demand_harian, lead_time) {
  const d = parseFloat(demand_harian) || 0;
  const lt = normalisasiLeadTime(lead_time);
  return ropNum + Math.ceil(parseFloat((d * lt).toFixed(2)));
}

function hitungStatus(stok, rop, demand_harian, lead_time) {
  // ROP <= 0 berarti belum bisa dihitung (demand_tahunan belum ada histori
  // penjualan), bukan ambang reorder di titik 0 unit — perlakukan sama seperti
  // ROP null, jangan tandai HARUS_REORDER/MENDEKATI_ROP untuk semua obat berstok rendah.
  if (rop === null || rop === undefined) return 'AMAN';
  const ropNum = bulatAtas(rop);
  if (!(ropNum > 0)) return 'AMAN';
  if (stok <= ropNum) return 'HARUS_REORDER';
  if (stok <= batasKuning(ropNum, demand_harian, lead_time)) return 'MENDEKATI_ROP';
  return 'AMAN';
}

function formatObat(row) {
  return {
    ...row,
    eoq: bulatAtas(row.eoq),
    rop: bulatAtas(row.rop),
    status: hitungStatus(row.stok, row.rop, row.demand_harian, row.lead_time_efektif ?? row.lead_time),
    estimasi_habis_hari: hitungEstimasiHabis(row.stok, row.demand_harian),
  };
}

async function getAll(req, res) {
  try {
    const page = Math.max(1, parseInt(req.query.page) || 1);
    const limit = Math.min(100, Math.max(1, parseInt(req.query.limit) || 15));
    const offset = (page - 1) * limit;
    const search = req.query.search?.trim() || '';
    const kategori = req.query.kategori?.trim() || '';
    const status = req.query.status?.trim() || '';
    // Urutan dan filter expired: hanya nilai daftar putih yang berlaku (lihat utils/urutObat.js).
    const orderBy = bangunOrderBy(req.query.sort, req.query.arah);
    const syaratExpired = kondisiExpired(req.query.expired);

    const conditions = [];
    const params = [];

    if (search) {
      params.push(`%${search}%`);
      conditions.push(`(o.nama ILIKE $${params.length} OR o.kode ILIKE $${params.length})`);
    }
    if (kategori) {
      params.push(kategori);
      conditions.push(`o.kategori = $${params.length}`);
    }
    if (status) {
      params.push(status);
      conditions.push(`${STATUS_SQL} = $${params.length}`);
    }
    if (syaratExpired) {
      conditions.push(syaratExpired);
    }
    // Filter perhitungan (daftar putih): ada = EOQ sudah terhitung (punya riwayat penjualan), belum = belum.
    if (req.query.perhitungan === 'ada') conditions.push('o.eoq IS NOT NULL AND o.eoq > 0');
    else if (req.query.perhitungan === 'belum') conditions.push('(o.eoq IS NULL OR o.eoq <= 0)');

    const where = conditions.length ? `WHERE ${conditions.join(' AND ')}` : '';

    const countRes = await pool.query(
      `SELECT COUNT(*) FROM obat o ${where}`,
      params
    );
    const total = parseInt(countRes.rows[0].count);

    params.push(limit, offset);
    const { rows } = await pool.query(
      `SELECT o.*, ${LT_SQL} AS lead_time_efektif FROM obat o ${where} ORDER BY ${orderBy} LIMIT $${params.length - 1} OFFSET $${params.length}`,
      params
    );

    const data = rows.map(formatObat);

    res.json({
      success: true,
      data,
      meta: {
        current_page: page,
        per_page: limit,
        total,
        last_page: Math.ceil(total / limit) || 1,
      },
    });
  } catch (err) {
    console.error('obat.getAll:', err);
    res.status(500).json({ success: false, message: 'Internal server error' });
  }
}

async function getById(req, res) {
  try {
    const { rows } = await pool.query(
      `SELECT o.*, COALESCE(s.lead_time_avg, o.lead_time) AS lead_time
       FROM obat o LEFT JOIN supplier s ON s.id = o.supplier_id
       WHERE o.id = $1`,
      [req.params.id]
    );
    if (!rows.length) {
      return res.status(404).json({ success: false, message: 'Obat tidak ditemukan' });
    }
    res.json({ success: true, data: formatObat(rows[0]) });
  } catch (err) {
    console.error('obat.getById:', err);
    res.status(500).json({ success: false, message: 'Internal server error' });
  }
}

// Nama obat selalu dirapikan: spasi di awal/akhir dibuang, spasi ganda jadi satu, dan huruf
// pertama SETIAP kata dikapitalkan ("betadin sol 15ml" -> "Betadin Sol 15ml").
// Hanya huruf pertama kata yang dinaikkan; sisa huruf tidak disentuh, jadi singkatan seperti
// "PE" atau "DCL" tetap. Satuan yang berdiri sendiri (ml, mg, gr, ...) tetap huruf kecil.
const SATUAN_KECIL = new Set(['mg', 'mcg', 'g', 'gr', 'kg', 'ml', 'l', 'iu', 'cm', 'mm']);

function rapikanNama(nama) {
  return String(nama ?? '')
    .trim()
    .replace(/\s+/g, ' ')
    .split(' ')
    .map((kata) =>
      SATUAN_KECIL.has(kata.toLowerCase())
        ? kata.toLowerCase()
        : kata.replace(/(^|[-/(])([a-z])/g, (_, pemisah, huruf) => pemisah + huruf.toUpperCase())
    )
    .join(' ');
}

// Kategori dan satuan boleh nilai baru (tidak ada daftar di server), tetapi dirapikan agar tidak lahir duplikat yang
// hanya beda huruf besar/kecil atau spasi: nilai yang sama (tanpa membedakan huruf) memakai ejaan yang SUDAH ADA di
// tabel obat; nilai benar-benar baru dirapikan (kategori: huruf pertama tiap kata dikapitalkan, singkatan tetap;
// satuan: huruf kecil semua).
const MAKS_KATEGORI = 40;
const MAKS_SATUAN = 30;
async function samakanOpsi(kolom, mentah) {
  const teks = String(mentah ?? '').trim().replace(/\s+/g, ' ');
  if (!teks) return '';
  const KOLOM = { kategori: 'kategori', satuan: 'satuan' }[kolom];
  const { rows } = await pool.query(`SELECT ${KOLOM} AS v FROM obat WHERE LOWER(${KOLOM}) = LOWER($1) LIMIT 1`, [teks]);
  if (rows.length) return rows[0].v;
  return kolom === 'satuan'
    ? teks.toLowerCase()
    : teks.replace(/(^|[\s\-/(])([a-z])/g, (_, pemisah, huruf) => pemisah + huruf.toUpperCase());
}
function periksaOpsi(kategori, satuan) {
  if (kategori.length > MAKS_KATEGORI) return `Kategori maksimal ${MAKS_KATEGORI} karakter`;
  if (satuan.length > MAKS_SATUAN) return `Satuan maksimal ${MAKS_SATUAN} karakter`;
  return null;
}

// GET /api/obat/opsi: kategori dan satuan yang sudah dipakai obat (untuk melengkapi daftar baku di form dan filter).
async function getOpsi(req, res) {
  try {
    const [kat, sat] = await Promise.all([
      pool.query(`SELECT DISTINCT kategori AS v FROM obat WHERE kategori IS NOT NULL AND TRIM(kategori) <> '' ORDER BY kategori`),
      pool.query(`SELECT DISTINCT satuan AS v FROM obat WHERE satuan IS NOT NULL AND TRIM(satuan) <> '' ORDER BY satuan`),
    ]);
    res.json({ success: true, data: { kategori: kat.rows.map((r) => r.v), satuan: sat.rows.map((r) => r.v) } });
  } catch (err) {
    console.error('obat.getOpsi:', err);
    res.status(500).json({ success: false, message: 'Internal server error' });
  }
}

// Batas wajar input angka obat. Menolak NaN / Infinity / negatif / teks sebelum masuk database.
const SPEC_OBAT = {
  satuan_per_dus: { min: 1, max: 100000, int: true, label: 'Isi per dus' },
  harga_beli: { max: 1e9, label: 'Harga beli' },
  harga_jual: { max: 1e9, label: 'Harga jual' },
  stok: { max: 1e9, int: true, label: 'Stok' },
  demand_harian: { max: 1e8, label: 'Demand harian' },
  demand_tahunan: { max: 1e10, label: 'Demand tahunan' },
  std_dev_demand: { max: 1e8, label: 'Standar deviasi demand' },
  biaya_pesan: { max: 1e9, label: 'Biaya pesan' },
  biaya_simpan: { max: 1e9, label: 'Biaya simpan' },
  lead_time: { min: 1, max: 365, int: true, label: 'Lead time' },
  service_level: { min: 1, max: 100, label: 'Service level' },
};

// Mengembalikan pesan error untuk body obat, atau null kalau valid.
function periksaBodyObat(body) {
  const salahAngka = periksaAngka(body, SPEC_OBAT);
  if (salahAngka) return salahAngka;
  if (body.expired_terdekat && !tanggalValid(body.expired_terdekat)) return 'Format expired tidak valid (YYYY-MM-DD)';
  if (body.supplier_id && !idValid(body.supplier_id)) return 'Supplier tidak valid';
  return null;
}

// Nama obat harus unik. Dibandingkan tanpa membedakan huruf besar/kecil dan spasi ganda
// (nama baru sudah dirapikan oleh rapikanNama). `kecualiId` = obat yang sedang diubah.
async function cariNamaKembar(nama, kecualiId) {
  const params = [nama];
  let syaratLain = '';
  if (kecualiId) {
    params.push(kecualiId);
    syaratLain = 'AND id <> $2';
  }
  const { rows } = await pool.query(
    `SELECT id, kode, nama FROM obat
     WHERE lower(regexp_replace(trim(nama), '\\s+', ' ', 'g')) = lower($1) ${syaratLain}
     LIMIT 1`,
    params
  );
  return rows[0] || null;
}

function pesanNamaKembar(kembar) {
  return `Obat "${kembar.nama}" sudah ada (${kembar.kode}). Gunakan nama yang berbeda, misalnya tambahkan kekuatan atau kemasannya.`;
}

// true bila field dikirim dan berisi nilai (bukan undefined/null/string kosong)
function body_ada(v) {
  return v !== undefined && v !== null && v !== '';
}

async function create(req, res) {
  const {
    nama: namaMentah, kategori, satuan, satuan_per_dus,
    harga_beli, harga_jual, stok,
    demand_harian, demand_tahunan, std_dev_demand,
    biaya_pesan, biaya_simpan,
    lead_time, service_level, expired_terdekat, supplier_id,
  } = req.body;
  const nama = rapikanNama(namaMentah);

  if (!nama || !kategori || !satuan) {
    return res.status(400).json({ success: false, message: 'Nama, kategori, dan satuan wajib diisi' });
  }

  const salahBody = periksaBodyObat(req.body);
  if (salahBody) {
    return res.status(400).json({ success: false, message: salahBody });
  }

  const stok_awal = parseInt(stok) || 0;

  try {
    const kategoriRapi = await samakanOpsi('kategori', kategori);
    const satuanRapi = await samakanOpsi('satuan', satuan);
    const salahOpsi = periksaOpsi(kategoriRapi, satuanRapi);
    if (salahOpsi) return res.status(400).json({ success: false, message: salahOpsi });

    const kembar = await cariNamaKembar(nama);
    if (kembar) {
      return res.status(409).json({ success: false, field: 'nama', message: pesanNamaKembar(kembar) });
    }

    // Auto-generate kode: ambil nomor terbesar dari kode OBT-xxx
    const { rows: kodeRows } = await pool.query(
      `SELECT kode FROM obat WHERE kode ~ '^OBT-[0-9]+$' ORDER BY CAST(SUBSTRING(kode FROM 5) AS INTEGER) DESC LIMIT 1`
    );
    let nextNum = 1;
    if (kodeRows.length) {
      nextNum = parseInt(kodeRows[0].kode.replace('OBT-', '')) + 1;
    }
    const kode = `OBT-${String(nextNum).padStart(3, '0')}`;

    // Service level dan lead time yang tidak dikirim form diambil dari Pengaturan.
    // Biaya pesan obat baru = 0 (tidak ada di Pengaturan): nilainya baru terisi saat Stok Masuk (faktur)
    // dicatat, dari biaya pesan supplier dibagi rata ke obat dalam faktur itu.
    const { rows: setRows } = await pool.query(
      `SELECT key, value FROM pengaturan WHERE key IN ('default_service_level','default_lead_time')`
    );
    const def = Object.fromEntries(setRows.map((r) => [r.key, parseFloat(r.value)]));
    const slDefault = body_ada(service_level) ? service_level : (def.default_service_level || 95);
    const bpDefault = body_ada(biaya_pesan) ? biaya_pesan : 0;
    const ltDefault = body_ada(lead_time) ? lead_time : (def.default_lead_time || 1);

    // Ambil nama supplier jika supplier_id diisi
    let nama_supplier = null;
    if (supplier_id) {
      const { rows: supRows } = await pool.query('SELECT nama FROM supplier WHERE id = $1', [supplier_id]);
      if (supRows.length) nama_supplier = supRows[0].nama;
    }

    // Insert obat dengan stok=0; stok awal dicatat via barang_masuk di bawah
    const { rows } = await pool.query(
      `INSERT INTO obat (
        kode, nama, kategori, satuan, satuan_per_dus,
        harga_beli, harga_jual, stok,
        demand_harian, demand_tahunan, std_dev_demand,
        biaya_pesan, biaya_simpan,
        lead_time, service_level, expired_terdekat,
        supplier_id, nama_supplier
      ) VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13,$14,$15,$16,$17,$18)
      RETURNING *`,
      [
        kode, nama, kategoriRapi, satuanRapi,
        satuan_per_dus || 1, harga_beli || 0, harga_jual || 0, 0,
        demand_harian || 0, demand_tahunan || 0, std_dev_demand || 0,
        bpDefault, biaya_simpan || 0,
        ltDefault, slDefault,
        expired_terdekat || null,
        supplier_id || null, nama_supplier,
      ]
    );
    const obatBaru = rows[0];

    // Auto-kalkulasi EOQ/SS/ROP setelah insert (pakai lead_time & biaya_pesan dari supplier)
    await hitungUlangObat(obatBaru.id);

    // Jika ada stok awal, catat sebagai barang masuk agar expired_batch terbaca di batch summary
    if (stok_awal > 0) {
      const spd = obatBaru.satuan_per_dus || 1;
      const jumlah_dus = parseFloat((stok_awal / spd).toFixed(4));
      await pool.query(
        `INSERT INTO barang_masuk
           (tanggal, obat_id, jumlah_dus, jumlah_satuan, expired_batch, catatan, user_id, stok_sebelum, stok_sesudah)
         VALUES ((NOW() AT TIME ZONE 'Asia/Jakarta')::date, $1, $2, $3, $4, 'Stok Awal', $5, 0, $3)`,
        [obatBaru.id, jumlah_dus, stok_awal, expired_terdekat || null, req.user?.id ?? null]
      );
      await pool.query(
        'UPDATE obat SET stok = $1, updated_at = NOW() WHERE id = $2',
        [stok_awal, obatBaru.id]
      );
    }

    const { rows: final } = await pool.query(`SELECT o.*, ${LT_SQL} AS lead_time_efektif FROM obat o WHERE o.id = $1`, [obatBaru.id]);
    res.status(201).json({ success: true, data: formatObat(final[0]), message: 'Obat berhasil ditambahkan' });
  } catch (err) {
    console.error('obat.create:', err);
    if (err.code === '23505') {
      return res.status(400).json({ success: false, message: 'Kode obat sudah ada, coba lagi' });
    }
    res.status(500).json({ success: false, message: 'Internal server error' });
  }
}

async function update(req, res) {
  const body = req.body || {};

  try {
    // Update PARSIAL: field yang tidak dikirim tetap memakai nilai lama (bukan di-nol-kan).
    const { rows: lama } = await pool.query('SELECT * FROM obat WHERE id = $1', [req.params.id]);
    if (!lama.length) {
      return res.status(404).json({ success: false, message: 'Obat tidak ditemukan' });
    }
    const o = lama[0];
    const pilih = (nilai, lamaVal) => (nilai === undefined ? lamaVal : nilai);
    const salahBody = periksaBodyObat(body);
    if (salahBody) {
      return res.status(400).json({ success: false, message: salahBody });
    }

    const nama = body.nama === undefined ? o.nama : rapikanNama(body.nama);
    const kategori = body.kategori === undefined ? o.kategori : await samakanOpsi('kategori', body.kategori);
    const satuan = body.satuan === undefined ? o.satuan : await samakanOpsi('satuan', body.satuan);
    if (!nama || !kategori || !satuan) {
      return res.status(400).json({ success: false, message: 'Nama, kategori, dan satuan wajib diisi' });
    }
    const salahOpsi = periksaOpsi(kategori, satuan);
    if (salahOpsi) return res.status(400).json({ success: false, message: salahOpsi });

    // Cek nama kembar hanya bila nama berubah: obat yang sudah terlanjur kembar tetap bisa diubah data lainnya.
    const namaLamaRapi = String(o.nama ?? '').trim().replace(/\s+/g, ' ').toLowerCase();
    if (nama.toLowerCase() !== namaLamaRapi) {
      const kembar = await cariNamaKembar(nama, o.id);
      if (kembar) {
        return res.status(409).json({ success: false, field: 'nama', message: pesanNamaKembar(kembar) });
      }
    }

    let supplier_id = o.supplier_id;
    let nama_supplier = o.nama_supplier;
    if (body.supplier_id !== undefined) {
      supplier_id = body.supplier_id || null;
      nama_supplier = null;
      if (supplier_id) {
        const { rows: supRows } = await pool.query('SELECT nama FROM supplier WHERE id = $1', [supplier_id]);
        if (supRows.length) nama_supplier = supRows[0].nama;
      }
    }

    const { rows } = await pool.query(
      `UPDATE obat SET
        nama=$1, kategori=$2, satuan=$3, satuan_per_dus=$4,
        stok=$5,
        demand_harian=$6, demand_tahunan=$7, std_dev_demand=$8,
        biaya_pesan=$9, service_level=$10, expired_terdekat=$11,
        supplier_id=$12, nama_supplier=$13, updated_at=NOW()
       WHERE id=$14
       RETURNING *`,
      [
        nama, kategori, satuan,
        pilih(body.satuan_per_dus, o.satuan_per_dus) || 1,
        pilih(body.stok, o.stok) || 0,
        pilih(body.demand_harian, o.demand_harian) || 0,
        pilih(body.demand_tahunan, o.demand_tahunan) || 0,
        pilih(body.std_dev_demand, o.std_dev_demand) || 0,
        pilih(body.biaya_pesan, o.biaya_pesan) || 0,
        pilih(body.service_level, o.service_level) || 95,
        pilih(body.expired_terdekat, o.expired_terdekat) || null,
        supplier_id, nama_supplier, req.params.id,
      ]
    );
    if (!rows.length) {
      return res.status(404).json({ success: false, message: 'Obat tidak ditemukan' });
    }
    const obatUpdated = await hitungUlangObat(req.params.id);
    res.json({ success: true, data: formatObat(obatUpdated), message: 'Obat berhasil diperbarui' });
  } catch (err) {
    console.error('obat.update:', err);
    res.status(500).json({ success: false, message: 'Internal server error' });
  }
}

// Saran jumlah pesan dalam satuan pesan (dus bila isi per dus > 1, selain itu satuan terkecil).
// Utama: EOQ. Cadangan bila EOQ belum bisa dihitung (mis. biaya pesan masih 0), keputusan Boss 26 Nov 2026:
//   (ROP - stok) + 2 x penjualan per hari x lead time
// Selama menunggu kiriman stok ikut terjual (satu masa tunggu), jadi supaya saat barang tiba stok berada
// satu masa tunggu DI ATAS ROP (tidak langsung masuk daftar Reorder lagi), kebutuhan masa tunggu dihitung dua kali.
// Semua angka dari data (ROP, penjualan harian, lead time supplier). Hanya SARAN: jumlahnya bisa diubah di keranjang.
function hitungSaranPesan(o) {
  const spd = parseInt(o.satuan_per_dus) || 1;
  const eoq = parseFloat(o.eoq);
  const rop = bulatAtas(o.rop) || 0;
  const demandHarian = parseFloat(o.demand_harian) || 0;
  const leadTime = normalisasiLeadTime(o.lead_time);

  let satuanTerkecil;
  let basis;
  if (eoq > 0) {
    satuanTerkecil = Math.ceil(eoq);
    basis = 'EOQ';
  } else {
    satuanTerkecil = Math.ceil(Math.max(rop - o.stok, 0) + 2 * demandHarian * leadTime);
    basis = 'ROP';
  }
  return {
    saran_jumlah: Math.max(1, Math.ceil(satuanTerkecil / spd)),
    basis_saran: basis,
    satuan_pesan: spd > 1 ? 'dus' : o.satuan,
  };
}

async function getReorderAlert(req, res) {
  try {
    const { rows } = await pool.query(
      `SELECT o.id, o.kode, o.nama, o.satuan, o.satuan_per_dus, o.stok, o.rop, o.safety_stock, o.eoq,
              o.demand_harian, o.supplier_id, o.nama_supplier,
              COALESCE(s.lead_time_avg, o.lead_time) AS lead_time,
              s.nama AS supplier_nama, s.whatsapp AS supplier_whatsapp, s.alamat AS supplier_alamat
       FROM obat o
       LEFT JOIN supplier s ON s.id = o.supplier_id
       WHERE o.rop IS NOT NULL AND o.rop > 0 AND o.stok <= CEIL(o.rop)
       ORDER BY (o.stok - CEIL(o.rop)) ASC`
    );
    const data = rows.map((o) => ({
      ...o,
      rop: bulatAtas(o.rop),
      eoq: bulatAtas(o.eoq),
      safety_stock: parseFloat(o.safety_stock),
      demand_harian: parseFloat(o.demand_harian) || 0,
      ...hitungSaranPesan(o),
    }));
    res.json({ success: true, data });
  } catch (err) {
    console.error('obat.getReorderAlert:', err);
    res.status(500).json({ success: false, message: 'Internal server error' });
  }
}

async function getPerhitungan(req, res) {
  try {
    // Lead time memakai aturan yang sama dengan hitungUlangObat: lead time supplier bila ada
    const { rows } = await pool.query(
      `SELECT o.*, COALESCE(s.lead_time_avg, o.lead_time) AS lead_time
       FROM obat o LEFT JOIN supplier s ON s.id = o.supplier_id
       WHERE o.id = $1`,
      [req.params.id]
    );
    if (!rows.length) {
      return res.status(404).json({ success: false, message: 'Obat tidak ditemukan' });
    }
    const detail = kalkulasiStepByStep(rows[0]);
    res.json({ success: true, data: detail });
  } catch (err) {
    console.error('obat.getPerhitungan:', err);
    res.status(500).json({ success: false, message: 'Internal server error' });
  }
}

async function hitungUlang(req, res) {
  try {
    const updated = await hitungUlangObat(req.params.id);
    res.json({ success: true, data: formatObat(updated), message: 'Kalkulasi berhasil diperbarui' });
  } catch (err) {
    console.error('obat.hitungUlang:', err);
    res.status(500).json({ success: false, message: 'Internal server error' });
  }
}

async function remove(req, res) {
  try {
    const { rowCount } = await pool.query('DELETE FROM obat WHERE id = $1', [req.params.id]);
    if (!rowCount) {
      return res.status(404).json({ success: false, message: 'Obat tidak ditemukan' });
    }
    res.json({ success: true, message: 'Obat berhasil dihapus' });
  } catch (err) {
    console.error('obat.remove:', err);
    // Foreign key violation — obat masih ada di transaksi
    if (err.code === '23503' || err.code === '23001') {
      return res.status(400).json({
        success: false,
        message: 'Obat tidak bisa dihapus karena masih memiliki riwayat transaksi',
      });
    }
    res.status(500).json({ success: false, message: 'Internal server error' });
  }
}

async function getBatchSummary(req, res) {
  try {
    const { id } = req.params;

    const [obatRes, batchRes, keluarRes] = await Promise.all([
      pool.query('SELECT satuan FROM obat WHERE id = $1', [id]),
      pool.query(`
        SELECT no_batch, expired_batch, SUM(jumlah_satuan)::int AS total_masuk
        FROM barang_masuk
        WHERE obat_id = $1 AND expired_batch IS NOT NULL
          AND (catatan IS NULL OR catatan NOT LIKE 'Riwayat faktur%')
        GROUP BY no_batch, expired_batch
        ORDER BY expired_batch ASC
      `, [id]),
      pool.query(`
        SELECT COALESCE(SUM(jumlah), 0)::int AS total_keluar
        FROM barang_keluar WHERE obat_id = $1
      `, [id]),
    ]);

    if (!obatRes.rows.length)
      return res.status(404).json({ success: false, message: 'Obat tidak ditemukan' });

    const satuan = obatRes.rows[0].satuan;
    let remaining = parseInt(keluarRes.rows[0].total_keluar);

    const data = batchRes.rows.map(batch => {
      const masuk = parseInt(batch.total_masuk);
      let sisa;
      if (remaining >= masuk) { sisa = 0; remaining -= masuk; }
      else { sisa = masuk - remaining; remaining = 0; }
      return { no_batch: batch.no_batch, expired_batch: batch.expired_batch, total_masuk: masuk, estimasi_sisa: sisa, satuan };
    }).filter(b => b.estimasi_sisa > 0);

    res.json({ success: true, data });
  } catch (err) {
    console.error('obat.getBatchSummary:', err);
    res.status(500).json({ success: false, message: 'Internal server error' });
  }
}

module.exports = { getAll, getById, create, update, remove, getReorderAlert, getPerhitungan, hitungUlang, getBatchSummary, getOpsi, BATAS_KUNING_SQL };
