-- Migration 027: tabel penyesuaian_stok (stok opname). Hanya CREATE, tidak mengubah data lama.
-- Spesifikasi: docs/spec/stok-opname.md bagian 6. Terapkan MANUAL setelah Boss setuju (jangan `migrate up`).
-- Aturan "Rusak/Hilang hanya untuk selisih minus" dan "Lainnya wajib catatan" dijaga di backend, bukan CHECK.

CREATE TABLE IF NOT EXISTS penyesuaian_stok (
    id            SERIAL PRIMARY KEY,
    tanggal       DATE NOT NULL,
    obat_id       INTEGER NOT NULL REFERENCES obat(id) ON DELETE RESTRICT,
    stok_sebelum  INTEGER NOT NULL CHECK (stok_sebelum >= 0),
    stok_sesudah  INTEGER NOT NULL CHECK (stok_sesudah >= 0),
    selisih       INTEGER NOT NULL,
    alasan        VARCHAR(20) NOT NULL
                  CHECK (alasan IN ('Rusak','Hilang','Salah catat','Lainnya')),
    catatan       TEXT,
    user_id       INTEGER REFERENCES users(id) ON DELETE SET NULL,
    created_at    TIMESTAMP WITH TIME ZONE NOT NULL DEFAULT NOW(),
    CONSTRAINT ck_penyesuaian_selisih CHECK (selisih <> 0 AND selisih = stok_sesudah - stok_sebelum)
);

CREATE INDEX IF NOT EXISTS idx_penyesuaian_obat    ON penyesuaian_stok(obat_id);
CREATE INDEX IF NOT EXISTS idx_penyesuaian_tanggal ON penyesuaian_stok(tanggal);
CREATE INDEX IF NOT EXISTS idx_penyesuaian_created ON penyesuaian_stok(created_at);
