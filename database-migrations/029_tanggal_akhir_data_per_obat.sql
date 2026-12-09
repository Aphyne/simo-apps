-- Migration 029: tanggal akhir data khusus per obat (eksperimen data Oktober, keputusan Boss 9 Des 2026).
-- Pasangan obat.tanggal_cutoff (028): jendela permintaan obat eksperimen = tanggal_cutoff s.d. tanggal_akhir_data,
-- supaya hari tanpa catatan (November) tidak terhitung sebagai 0 penjualan. NULL = sampai hari ini.
-- Hanya ALTER ADD COLUMN, tidak mengubah data lama. Terapkan MANUAL setelah Boss setuju (jangan `migrate up`).
-- Balikkan: UPDATE obat SET tanggal_akhir_data = NULL;  (atau ALTER TABLE obat DROP COLUMN tanggal_akhir_data;)

ALTER TABLE obat ADD COLUMN IF NOT EXISTS tanggal_akhir_data DATE;

COMMENT ON COLUMN obat.tanggal_akhir_data IS
  'Akhir jendela data permintaan khusus obat ini (eksperimen). NULL = sampai hari ini.';
