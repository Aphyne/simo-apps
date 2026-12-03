// Stok opname: mencocokkan stok sistem dengan hitung fisik. Spesifikasi: docs/spec/stok-opname.md.
// Hanya baris berselisih yang dicatat di `penyesuaian_stok`, dan `obat.stok` diset sama dengan stok fisik.
// barang_masuk/barang_keluar TIDAK disentuh, jadi pembelian, penjualan, dan demand EOQ/ROP tetap bersih.
// Tidak ada ubah/hapus: salah hitung dikoreksi lewat opname baru (K7).
const pool = require('../db/pool');
const { bacaPaginasi, metaPaginasi } = require('../utils/paginasi');
const { hitungUlangObat, updateExpiredTerdekat } = require('../services/stokService');
const { idValid, tanggalValid, balasHttpError } = require('../utils/validasi');

const ALASAN_VALID = ['Rusak', 'Hilang', 'Salah catat', 'Lainnya'];
const ALASAN_MINUS_SAJA = ['Rusak', 'Hilang'];
const MAKS_BARIS = 200;
const MAKS_CATATAN = 500;

class OpnameError extends Error {
  constructor(status, message, data) {
    super(message);
    this.status = status;
    this.data = data;
  }
}

// Bilangan bulat >= 0 (number atau string digit murni). null bila tidak valid.
function bulatNonNegatif(v) {
  if (typeof v === 'string' && /^\d+$/.test(v.trim())) v = Number(v.trim());
  if (typeof v !== 'number' || !Number.isSafeInteger(v) || v < 0 || v > 2147483647) return null;
  return v;
}

// GET /api/stok-opname/obat?q=&kategori= : semua obat dengan stok sistem terbaru, tanpa bidang uang.
async function getObat(req, res) {
  try {
    const q = typeof req.query.q === 'string' ? req.query.q.trim() : '';
    const kategori = typeof req.query.kategori === 'string' ? req.query.kategori.trim() : '';
    const params = [];
    const syarat = [];
    if (q) { params.push(`%${q}%`); syarat.push(`(nama ILIKE $${params.length} OR kode ILIKE $${params.length})`); }
    if (kategori) { params.push(kategori); syarat.push(`kategori = $${params.length}`); }
    const where = syarat.length ? `WHERE ${syarat.join(' AND ')}` : '';
    const { rows } = await pool.query(
      `SELECT id, kode, nama, kategori, satuan, stok FROM obat ${where} ORDER BY nama ASC`,
      params
    );
    res.json({ success: true, data: rows });
  } catch (err) {
    console.error('stokOpname.getObat:', err);
    res.status(500).json({ success: false, message: 'Internal server error' });
  }
}

// Periksa satu baris kiriman. Mengembalikan baris bersih atau melempar OpnameError 400.
function periksaBaris(item, ke) {
  const nomor = `Baris ${ke}`;
  if (!item || typeof item !== 'object') throw new OpnameError(400, `${nomor}: data tidak valid`);
  const obat_id = idValid(item.obat_id);
  if (!obat_id) throw new OpnameError(400, `${nomor}: obat tidak valid`);
  const stok_sistem = bulatNonNegatif(item.stok_sistem);
  if (stok_sistem === null) throw new OpnameError(400, `${nomor}: stok sistem tidak valid`);
  const stok_fisik = bulatNonNegatif(item.stok_fisik);
  if (stok_fisik === null) throw new OpnameError(400, `${nomor}: stok fisik harus bilangan bulat 0 atau lebih`);
  const selisih = stok_fisik - stok_sistem;
  if (selisih === 0) throw new OpnameError(400, `${nomor}: tidak ada selisih, baris ini tidak perlu dikirim`);
  if (!ALASAN_VALID.includes(item.alasan)) throw new OpnameError(400, `${nomor}: alasan tidak valid`);
  if (ALASAN_MINUS_SAJA.includes(item.alasan) && selisih > 0) {
    throw new OpnameError(400, `${nomor}: alasan "${item.alasan}" hanya untuk stok fisik yang lebih sedikit`);
  }
  if (item.catatan !== undefined && item.catatan !== null && typeof item.catatan !== 'string') {
    throw new OpnameError(400, `${nomor}: catatan tidak valid`);
  }
  const catatan = (item.catatan || '').trim();
  if (catatan.length > MAKS_CATATAN) throw new OpnameError(400, `${nomor}: catatan maksimal ${MAKS_CATATAN} karakter`);
  if (item.alasan === 'Lainnya' && !catatan) throw new OpnameError(400, `${nomor}: alasan "Lainnya" wajib diberi catatan`);
  return { obat_id, stok_sistem, stok_fisik, selisih, alasan: item.alasan, catatan: catatan || null };
}

// POST /api/stok-opname  { items: [{ obat_id, stok_sistem, stok_fisik, alasan, catatan? }] }
// Semua atau tidak sama sekali. Bila stok satu obat saja sudah berubah sejak halaman dibuka: 409 + daftarnya (K2).
async function simpan(req, res) {
  const items = req.body?.items;
  const user_id = req.user?.id ?? null;

  let baris;
  try {
    if (!Array.isArray(items) || items.length === 0) throw new OpnameError(400, 'Minimal 1 obat berselisih harus diisi');
    if (items.length > MAKS_BARIS) throw new OpnameError(400, `Maksimal ${MAKS_BARIS} obat per simpan`);
    baris = items.map((it, i) => periksaBaris(it, i + 1));
    const ids = baris.map((b) => b.obat_id);
    if (new Set(ids).size !== ids.length) throw new OpnameError(400, 'Ada obat yang dikirim lebih dari sekali');
  } catch (err) {
    if (err instanceof OpnameError) return res.status(err.status).json({ success: false, message: err.message });
    throw err;
  }

  let client;
  try { client = await pool.connect(); } catch (err) {
    console.error('pool.connect:', err.message);
    return res.status(503).json({ success: false, message: 'Database tidak tersedia, coba lagi sebentar' });
  }

  const hasil = [];
  try {
    await client.query('BEGIN');
    // Kunci semua obat urut id (pola createBulk, QA BIZ-04): dua simpan bersamaan cukup antre, tidak deadlock.
    const { rows: obatRows } = await client.query(
      'SELECT id, kode, nama, satuan, stok FROM obat WHERE id = ANY($1::int[]) ORDER BY id FOR UPDATE',
      [baris.map((b) => b.obat_id)]
    );
    const perId = new Map(obatRows.map((o) => [o.id, o]));
    const hilang = baris.find((b) => !perId.has(b.obat_id));
    if (hilang) throw new OpnameError(404, `Obat dengan ID ${hilang.obat_id} tidak ditemukan`);

    const berubah = baris
      .filter((b) => perId.get(b.obat_id).stok !== b.stok_sistem)
      .map((b) => ({ obat_id: b.obat_id, nama_obat: perId.get(b.obat_id).nama, stok_dikirim: b.stok_sistem, stok_sekarang: perId.get(b.obat_id).stok }));
    if (berubah.length) throw new OpnameError(409, 'Stok berubah', { berubah });

    // Satu simpan = satu created_at (NOW() sama dalam satu transaksi), dipakai mengelompokkan riwayat.
    for (const b of baris) {
      const obat = perId.get(b.obat_id);
      const { rows } = await client.query(
        `INSERT INTO penyesuaian_stok (tanggal, obat_id, stok_sebelum, stok_sesudah, selisih, alasan, catatan, user_id)
         VALUES ((NOW() AT TIME ZONE 'Asia/Jakarta')::date, $1, $2, $3, $4, $5, $6, $7)
         RETURNING id`,
        [obat.id, obat.stok, b.stok_fisik, b.selisih, b.alasan, b.catatan, user_id]
      );
      await client.query('UPDATE obat SET stok = $1, updated_at = NOW() WHERE id = $2', [b.stok_fisik, obat.id]);
      hasil.push({
        id: rows[0].id, obat_id: obat.id, nama_obat: obat.nama, satuan: obat.satuan,
        stok_sebelum: obat.stok, stok_sesudah: b.stok_fisik, selisih: b.selisih, alasan: b.alasan,
      });
    }
    await client.query('COMMIT');
  } catch (err) {
    await client.query('ROLLBACK').catch(() => {});
    client.release();
    if (err instanceof OpnameError) {
      return res.status(err.status).json({ success: false, message: err.message, ...(err.data ? { data: err.data } : {}) });
    }
    if (balasHttpError(err, res)) return;
    console.error('stokOpname.simpan:', err);
    return res.status(500).json({ success: false, message: 'Internal server error' });
  }
  client.release();

  // Setelah commit: status stok dan expired terdekat dihitung ulang. Demand TIDAK (opname bukan penjualan).
  // Gagal hitung tidak membatalkan opname yang sudah tersimpan.
  const reorder_alerts = [];
  for (const h of hasil) {
    try {
      await updateExpiredTerdekat(h.obat_id);
      const o = await hitungUlangObat(h.obat_id);
      if (o && o.rop !== null && Number(o.rop) > 0 && h.stok_sesudah <= Math.ceil(parseFloat(o.rop))) {
        reorder_alerts.push({ obat_id: h.obat_id, nama_obat: h.nama_obat, stok_sesudah: h.stok_sesudah, rop: Math.ceil(parseFloat(o.rop)) });
      }
    } catch (err) {
      console.error(`stokOpname.simpan — hitung ulang obat ${h.obat_id} gagal:`, err);
    }
  }

  res.status(201).json({ success: true, data: hasil, reorder_alerts, message: `${hasil.length} obat disesuaikan` });
}

// GET /api/stok-opname?q=&alasan=&dari=&sampai=&page=&limit= : riwayat, terbaru dulu, paginasi di server.
async function riwayat(req, res) {
  try {
    const pg = bacaPaginasi({ ...req.query, semua: undefined });
    const q = typeof req.query.q === 'string' ? req.query.q.trim() : '';
    const alasan = typeof req.query.alasan === 'string' ? req.query.alasan : '';
    const dari = tanggalValid(req.query.dari);
    const sampai = tanggalValid(req.query.sampai);

    const params = [];
    const syarat = [];
    if (q) { params.push(`%${q}%`); syarat.push(`(o.nama ILIKE $${params.length} OR o.kode ILIKE $${params.length})`); }
    if (ALASAN_VALID.includes(alasan)) { params.push(alasan); syarat.push(`ps.alasan = $${params.length}`); }
    if (dari) { params.push(dari); syarat.push(`ps.tanggal >= $${params.length}`); }
    if (sampai) { params.push(sampai); syarat.push(`ps.tanggal <= $${params.length}`); }
    const where = syarat.length ? `WHERE ${syarat.join(' AND ')}` : '';

    const { rows: hitung } = await pool.query(
      `SELECT COUNT(*) FROM penyesuaian_stok ps JOIN obat o ON o.id = ps.obat_id ${where}`, params
    );
    const total = parseInt(hitung[0].count, 10);

    params.push(pg.limit, pg.offset);
    const { rows } = await pool.query(
      `SELECT ps.id, ps.tanggal, ps.created_at, ps.obat_id, o.kode AS kode_obat, o.nama AS nama_obat, o.satuan,
              ps.stok_sebelum, ps.stok_sesudah, ps.selisih, ps.alasan, ps.catatan, u.nama AS nama_user, u.username, u.role AS role_user
       FROM penyesuaian_stok ps
       JOIN obat o ON o.id = ps.obat_id
       LEFT JOIN users u ON u.id = ps.user_id
       ${where}
       ORDER BY ps.created_at DESC, o.nama ASC
       LIMIT $${params.length - 1} OFFSET $${params.length}`,
      params
    );
    res.json({ success: true, data: rows, meta: metaPaginasi(pg, total, rows.length) });
  } catch (err) {
    console.error('stokOpname.riwayat:', err);
    res.status(500).json({ success: false, message: 'Internal server error' });
  }
}

module.exports = { getObat, simpan, riwayat, ALASAN_VALID };
