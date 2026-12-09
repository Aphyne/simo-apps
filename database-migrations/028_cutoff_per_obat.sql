-- Migration 028: cut-off khusus per obat (eksperimen data Oktober, keputusan Boss 9 Des 2026).
-- Kolom boleh kosong: NULL = obat memakai cut-off umum (pengaturan.tanggal_cutoff).
-- Hanya ALTER ADD COLUMN, tidak mengubah data lama. Terapkan MANUAL setelah Boss setuju (jangan `migrate up`).
-- Balikkan: UPDATE obat SET tanggal_cutoff = NULL;  (atau ALTER TABLE obat DROP COLUMN tanggal_cutoff;)

ALTER TABLE obat ADD COLUMN IF NOT EXISTS tanggal_cutoff DATE;

COMMENT ON COLUMN obat.tanggal_cutoff IS
  'Cut-off khusus obat ini (eksperimen). NULL = pakai cut-off umum di pengaturan.';
