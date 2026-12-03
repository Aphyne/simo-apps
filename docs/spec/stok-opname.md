# Spesifikasi: Stok Opname

Versi 0.2 (DISETUJUI Boss 3 Des 2026: K1-K7 ikut rekomendasi) | 29 Nov 2026 | Penulis: Sylpha (SA) | Jalur: Besar
Arahan dosen pembimbing 3 Des 2026: fitur stok opname ditambahkan dan ERD disesuaikan (`docs/03-database-schema.md` Tabel 5b).
Rujukan: arahan Boss lewat surat tugas sesi utama 29 Nov 2026 (belum ada PRD tertulis). Kode dan data dibaca, tidak diubah.

## 1. Ringkasan
Halaman baru "Stok Opname" (khusus admin) menampilkan semua obat dengan stok sistem. Admin mengisi stok fisik hasil hitung, selisih terhitung otomatis, lalu memilih alasan untuk tiap selisih. Saat disimpan, hanya baris berselisih yang dicatat ke tabel baru `penyesuaian_stok`, dan `obat.stok` dikoreksi sama dengan stok fisik. Tabel `barang_masuk` dan `barang_keluar` tidak disentuh, jadi pembelian, penjualan, dan permintaan EOQ/ROP (hanya `barang_keluar` keterangan `Penjualan`, `demandService.js` baris 51-54) tetap bersih. Riwayat opname dapat dilihat di halaman yang sama. Penyesuaian tidak bisa diubah atau dihapus; salah hitung dikoreksi dengan opname baru.

## 2. Kondisi sistem saat ini (dasar rancangan)
- Stok disimpan di `obat.stok` (satuan terkecil). Tiap transaksi memotret `stok_sebelum` dan `stok_sesudah`, memakai `SELECT ... FOR UPDATE` dalam transaksi (`barangKeluarController.js` baris 117-140, 345-374).
- `createBulk` mengunci semua obat urut `id` agar tidak deadlock (QA BIZ-04). Pola ini dipakai ulang.
- Setelah commit: `updateExpiredTerdekat` + `hitungUlangObat` per obat; gagal hitung tidak membatalkan data (baris 400-423).
- `requireRole('admin')` menolak peran selain admin, termasuk superadmin (`roleMiddleware.js`). Staf dibersihkan dari bidang uang oleh `sembunyikanUangStaf`.
- `aktivitasMiddleware.js` mencatat aksi tulis hanya untuk modul yang terdaftar di `MODUL`.
- Kartu stok (`laporanController.js` baris 159-221) = gabungan `barang_masuk` + `barang_keluar` dengan saldo berjalan `stok_sesudah`.

## 3. Kebutuhan
### Fungsional
| No | Kebutuhan |
|---|---|
| FR-SO-01 | Menu dan halaman `/stok-opname` hanya untuk admin. Peran lain tidak melihat menu dan ditolak 403 di API. |
| FR-SO-02 | Halaman memuat semua obat: kode, nama, kategori, satuan, stok sistem terbaru (tanpa bidang uang). Bisa dicari dan difilter kategori. |
| FR-SO-03 | Admin mengisi stok fisik per obat (bilangan bulat >= 0, satuan terkecil). Selisih = fisik - sistem tampil otomatis. Kolom fisik kosong = obat tidak dihitung, dilewati. |
| FR-SO-04 | Tiap baris selisih != 0 wajib beralasan: Rusak, Hilang, Salah catat, atau Lainnya. Rusak dan Hilang hanya untuk selisih minus. Lainnya wajib diisi catatan. Catatan lain opsional. |
| FR-SO-05 | Tombol Simpan mengirim sekaligus semua baris berselisih, didahului dialog ringkasan. Baris selisih 0 atau kosong tidak dikirim dan tidak disimpan. Simpan bersifat semua-atau-tidak-sama-sekali (satu transaksi database). |
| FR-SO-06 | Saat simpan, per baris: satu catatan di `penyesuaian_stok` (stok_sebelum, stok_sesudah, selisih, alasan, catatan, user, tanggal) dan `obat.stok` diset ke stok fisik. Selisih boleh plus atau minus. |
| FR-SO-07 | Konkuren: klien mengirim `stok_sistem` yang dilihat admin. Bila stok obat sekarang berbeda untuk satu baris saja, seluruh simpan ditolak 409 beserta daftar obat yang berubah. Halaman memuat ulang stok sistem dan mempertahankan isian fisik. |
| FR-SO-08 | Riwayat opname: tanggal-jam, pencatat, obat, stok sebelum, stok sesudah, selisih, alasan, catatan. Bisa dicari (nama/kode obat), difilter alasan dan rentang tanggal, berpaginasi di server. |
| FR-SO-09 | Tidak ada fitur ubah atau hapus penyesuaian (tidak ada PUT/DELETE). Koreksi lewat opname baru. |
| FR-SO-10 | Penyesuaian tidak memengaruhi: riwayat Stok masuk, Stok keluar, laporan pembelian dan penjualan, serta demand/EOQ/ROP. Stok yang berubah dipakai apa adanya untuk status stok, Reorder, dan notifikasi. |
| FR-SO-11 | Kartu stok ikut memuat penyesuaian sebagai baris jenis "Penyesuaian" supaya saldo berjalan tidak melompat (lihat bagian 9, K3). |
| FR-SO-12 | Simpan opname tercatat di log aktivitas dengan label "Menyimpan stok opname". |

### Non-fungsional
| No | Kebutuhan |
|---|---|
| NFR-SO-01 | Atomik: gagal satu baris, tidak ada yang tersimpan, stok tidak berubah. |
| NFR-SO-02 | Aman dari balapan: obat dikunci `FOR UPDATE` urut `id` sebelum dibandingkan dan diubah. |
| NFR-SO-03 | Maksimal 200 baris berselisih per simpan (sama dengan Stok keluar). |
| NFR-SO-04 | Kalkulasi turunan (`updateExpiredTerdekat`, `hitungUlangObat`) dijalankan setelah commit; kegagalannya tidak membatalkan opname. `perbaruiDemandObat` TIDAK dipanggil. |
| NFR-SO-05 | Tampilan mengikuti `docs/DESIGN.md` 4.x dan pola halaman 4.8 (PageHeader, FilterBar, `useFilterUrl` + Suspense, `TabelSkeleton`, keadaan kosong/gagal jujur, `IconAction`). Wajib baca juga `docs/design/halaman/stok-keluar.md` sebelum membangun UI. |
| NFR-SO-06 | Tidak ada nilai rupiah di halaman, API, maupun riwayat opname (selisih hanya dalam satuan). |

## 4. Use case ringkas
| No | Use case | Aktor |
|---|---|---|
| UC-SO-01 | Menghitung dan menyimpan opname | Admin |
| UC-SO-02 | Melihat riwayat opname | Admin |
| UC-SO-03 | Menangani stok yang berubah saat simpan (409) | Admin |

## 5. Alur utama
```mermaid
flowchart TD
  A[Admin buka Stok Opname] --> B[Muat obat + stok sistem terbaru]
  B --> C[Isi stok fisik tiap obat yang dihitung]
  C --> D{Ada selisih tidak nol?}
  D -- Tidak --> C
  D -- Ya --> E[Pilih alasan + catatan per baris selisih]
  E --> F[Simpan, dialog ringkasan, Konfirmasi]
  F --> G[API: BEGIN, kunci obat urut id]
  G --> H{stok_sistem sama dengan stok sekarang?}
  H -- Beda --> I[ROLLBACK, 409 + daftar obat berubah]
  I --> B
  H -- Sama --> J[INSERT penyesuaian_stok, UPDATE obat.stok, COMMIT]
  J --> K[Hitung ulang status stok, catat aktivitas]
  K --> L[Toast berhasil + muat ulang, riwayat bertambah]
```

## 6. Rancangan data
### Tabel baru `penyesuaian_stok`
| Kolom | Tipe | Constraint |
|---|---|---|
| id | SERIAL | PK |
| tanggal | DATE | NOT NULL; diisi server = hari ini WIB |
| obat_id | INTEGER | NOT NULL, FK obat(id) ON DELETE RESTRICT |
| stok_sebelum | INTEGER | NOT NULL, CHECK >= 0 |
| stok_sesudah | INTEGER | NOT NULL, CHECK >= 0 |
| selisih | INTEGER | NOT NULL, CHECK selisih <> 0 AND selisih = stok_sesudah - stok_sebelum |
| alasan | VARCHAR(20) | NOT NULL, CHECK IN ('Rusak','Hilang','Salah catat','Lainnya') |
| catatan | TEXT | boleh kosong |
| user_id | INTEGER | FK users(id) ON DELETE SET NULL |
| created_at | TIMESTAMPTZ | NOT NULL DEFAULT NOW() (baris satu simpan berbagi nilai yang sama, dipakai mengelompokkan seperti "Per transaksi" Stok keluar) |

### Sketsa migrasi 027 (teks rancangan, BUKAN berkas; terapkan manual setelah Boss setuju)
```sql
-- Migration 027: tabel penyesuaian_stok (stok opname). Hanya CREATE, tidak mengubah data lama.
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
```
Dampak data lama: tidak ada (tabel baru, tidak ada backfill). Risiko migrasi: rendah. Risiko fitur: sedang, karena fitur ini mengubah `obat.stok` (data inti); itu sebabnya dibatasi admin dan atomik. Aturan "Rusak/Hilang hanya minus" dan "Lainnya wajib catatan" dijaga di backend, tidak di CHECK, supaya mudah diubah.

## 7. Kontrak API (tingkat spesifikasi)
Semua di bawah `/api/stok-opname`, `verifyToken` + `requireRole('admin')`. Bentuk respons mengikuti pola yang ada (`success`, `data`, `message`, `meta`).

| Method + path | Fungsi | Input | Respons sukses | Error |
|---|---|---|---|---|
| GET `/obat` | Daftar obat untuk opname | `?q=&kategori=` (opsional) | 200 `data:[{id,kode,nama,kategori,satuan,stok}]` (semua obat, tanpa paginasi, tanpa uang) | 401, 403, 500 |
| POST `/` | Simpan opname sekaligus | `{ items:[{ obat_id, stok_sistem, stok_fisik, alasan, catatan? }] }` | 201 `data:[{id,obat_id,nama_obat,satuan,stok_sebelum,stok_sesudah,selisih,alasan}]`, `reorder_alerts:[{obat_id,nama_obat,stok_sesudah,rop}]`, `message:"N obat disesuaikan"` | 400 (item kosong, > 200, obat_id/angka tidak valid, fisik negatif atau bukan bulat, selisih 0, alasan tidak valid, Rusak/Hilang pada selisih plus, Lainnya tanpa catatan, obat_id ganda), 404 obat tidak ditemukan, **409** `{success:false, message:"Stok berubah", data:{berubah:[{obat_id,nama_obat,stok_dikirim,stok_sekarang}]}}`, 403, 503, 500 |
| GET `/` | Riwayat opname | `?q=&alasan=&dari=&sampai=&hal=&limit=` | 200 `data:[{id,tanggal,created_at,obat_id,kode_obat,nama_obat,satuan,stok_sebelum,stok_sesudah,selisih,alasan,catatan,nama_user,username}]`, `meta` paginasi | 401, 403, 500 |

Tidak ada `PUT` atau `DELETE`. Urutan riwayat: `created_at` terbaru dulu. Perubahan di endpoint lain: `GET /api/laporan/kartu-stok` menambah baris `jenis:'Penyesuaian'` (masuk = selisih bila plus, keluar = -selisih bila minus, sisa = stok_sesudah, keterangan "Opname: <alasan>").

### Hak akses per peran
| Peran | Halaman/menu | GET obat, GET riwayat | POST simpan |
|---|---|---|---|
| admin | ya | ya | ya |
| staf | tidak | 403 | 403 |
| superadmin | tidak | 403 | 403 |

## 8. Sketsa tampilan (`/stok-opname`, pola halaman Stok keluar)
Menu sidebar: "Stok Opname" (ikon Lucide `ClipboardCheck`) tepat di bawah "Stok keluar", hanya admin. Satu tombol biru per halaman.
```
Stok Opname                                              (PageHeader, judul text-2xl)
Cocokkan stok sistem dengan hasil hitung fisik di rak.
[ Hitung stok | Riwayat ]                    (Segmented, ?tampil=riwayat)

 Tab "Hitung stok" -- satu Panel
 [Cari obat...] [Kategori v] [Hanya yang berselisih]  [Atur ulang]
 Obat                 | Stok sistem | Stok fisik | Selisih | Alasan      | Catatan
 Paracetamol 500mg    |  120 tablet | [ 118 ]    | -2      | [Rusak v]   | [        ]
  OBT-001             |             |            |         |             |
 Amoxicillin 500mg    |   40 kapsul | [      ]   |   -     |  -          |
 Vitamin C 1000       |   15 strip  | [ 18  ]    | +3      | [Salah catat v] [    ]
 (tabel bisa digulir; Catatan mulai xl; kolom Selisih berteks "+3"/"-2" dan sr-only
  "plus/minus", tanpa merah; Alasan aktif hanya bila selisih != 0)

 [Bilah simpan menempel di bawah]  2 obat berselisih, 1 alasan belum dipilih
                                              [ Kosongkan isian ]  [ Simpan opname ]

 Dialog konfirmasi: "Simpan 2 penyesuaian?"
   Paracetamol 500mg  120 -> 118  (-2)  Rusak
   Vitamin C 1000      15 -> 18   (+3)  Salah catat
   "Stok obat akan diubah dan tidak bisa dibatalkan, hanya dikoreksi lewat opname baru."
   [ Batal ]  [ Ya, simpan ]
 Konflik 409: banner di atas tabel "Stok 1 obat berubah sejak halaman dibuka" + daftar,
   stok sistem dimuat ulang, isian fisik tetap.

 Tab "Riwayat" -- satu Panel + paginasi
 [Cari obat...] [Alasan v] [Dari tgl] [Sampai tgl]
 Tanggal   | Dicatat oleh | Obat              | Sebelum | Sesudah | Selisih | Alasan      | Catatan
 29 Nov 14:05 | Admin     | Paracetamol 500mg |   120   |   118   | -2      | Rusak       | pecah
 Kosong: "Belum ada opname." Gagal: "Riwayat belum bisa dimuat, ini bukan berarti belum ada opname."
```
Tambahan visual lain (ubin ringkasan, grafik) tidak ada di arahan Boss dan tidak dirancang.

## 9. Dampak ke fitur lain
| Bagian | Perlu ikut membaca `penyesuaian_stok`? | Catatan |
|---|---|---|
| Kartu stok (`laporanController.js` 159-221) + tampilan/PDF-nya | **Ya** (FR-SO-11) | Tanpa ini saldo berjalan melompat tanpa penjelasan. Frontend laporan belum dibaca; Kiri periksa tabel dan PDF kartu stok. |
| Dashboard, Data Obat, Reorder, notifikasi lonceng, nilai persediaan | Tidak | Membaca `obat.stok` sehingga otomatis ikut. |
| Laporan pembelian/penjualan, Stok masuk/keluar, riwayat faktur | Tidak | Sengaja terpisah. |
| `demandService`, EOQ/ROP, jendela cut-off | Tidak | `perbaruiDemandObat` tidak dipanggil. |
| Log aktivitas / pemantauan | Ya, kecil | Daftarkan `'stok-opname'` di `MODUL` plus label khusus agar tidak tampil "Menambah stok opname". |
| Hitungan transaksi per user (`userController.js` 15-16, 189) | Tidak | Opname tidak dihitung sebagai transaksi pengguna; FK `SET NULL` aman. |
| Edit/hapus `barang_keluar`/`barang_masuk` lama setelah opname | Tidak diubah | Mengubah `obat.stok` seperti biasa; snapshot opname tetap catatan historis (sifat ledger sekarang). |
Catatan: opname bukan cara memasukkan stok awal; stok awal tetap lewat Stok masuk agar pembelian tercatat.

## 10. Acceptance criteria
Angka contoh: obat A stok sistem 120, B 40, C 15.
| No | Menguji | Kriteria (dapat diuji) |
|---|---|---|
| AC-SO-01 | FR-SO-01 | Login admin: menu "Stok Opname" tampil dan halaman terbuka. Login staf dan superadmin: menu tidak tampil. |
| AC-SO-02 | FR-SO-01 | `GET/POST /api/stok-opname*` dengan token staf, superadmin, atau tanpa token menghasilkan 403/401, stok tidak berubah. |
| AC-SO-03 | FR-SO-02 | `GET /obat` mengembalikan semua obat dengan stok sama dengan `obat.stok` saat itu; respons tidak memuat harga, biaya, atau bidang uang lain. |
| AC-SO-04 | FR-SO-03 | Isi fisik A = 118: selisih tampil "-2" tanpa muat ulang. Isi 125: "+5". Kosongkan: selisih "-" dan A tidak ikut dihitung. Input "-1", "1,5", atau huruf ditolak di form. |
| AC-SO-05 | FR-SO-04 | Selisih A -2 tanpa alasan: Simpan ditolak dengan pesan di baris A. Alasan "Rusak" atau "Hilang" pada selisih plus ditolak (form dan API 400). Alasan "Lainnya" tanpa catatan ditolak. |
| AC-SO-06 | FR-SO-05, FR-SO-06 | Isi A=118 (Rusak), B=40 (sama), C=18 (Salah catat), Simpan: terbentuk tepat 2 baris `penyesuaian_stok` (A: 120/118/-2, C: 15/18/+3); B tidak punya baris. `obat.stok` A=118, B=40, C=18. |
| AC-SO-07 | FR-SO-05 | API menolak item dengan selisih 0 (400), `items` kosong (400), lebih dari 200 baris (400), dan `obat_id` ganda (400). |
| AC-SO-08 | FR-SO-05, NFR-SO-01 | Kirim dua item, item kedua memakai `obat_id` tidak ada: 404, item pertama TIDAK tersimpan dan stoknya tidak berubah. |
| AC-SO-09 | FR-SO-07 | Buka halaman (A=120), catat penjualan A -10 dari sesi lain (stok 110), lalu Simpan opname dengan `stok_sistem` 120: 409, daftar berisi A (120 vs 110), tidak ada baris baru, stok A tetap 110. Halaman memuat ulang stok sistem 110, isian fisik tetap. |
| AC-SO-10 | NFR-SO-02 | Dua simpan opname bersamaan untuk obat yang sama dengan urutan item terbalik: keduanya selesai tanpa deadlock; paling banyak satu berhasil, yang lain 409. |
| AC-SO-11 | FR-SO-08 | Riwayat menampilkan semua kolom FR-SO-08, terbaru di atas. Pencarian nama/kode, filter alasan, dan rentang tanggal menyaring benar. Paginasi bekerja di server. |
| AC-SO-12 | FR-SO-09 | `PUT` dan `DELETE /api/stok-opname/:id` menghasilkan 404; di UI tidak ada tombol ubah atau hapus. |
| AC-SO-13 | FR-SO-10 | Setelah opname A: jumlah baris dan isi `barang_masuk`/`barang_keluar` tidak berubah; `demand_harian`, `std_dev_demand`, `demand_tahunan` A sama dengan sebelumnya; total penjualan di Laporan tidak berubah. |
| AC-SO-14 | FR-SO-10 | Opname menurunkan stok A hingga <= ROP: status A menjadi "Harus reorder" di Data Obat/Reorder dan respons simpan memuat A di `reorder_alerts`. |
| AC-SO-15 | FR-SO-11 | Kartu stok A pada rentang yang memuat opname menampilkan baris "Penyesuaian" (keluar 2, sisa 118, keterangan "Opname: Rusak"); saldo berjalan baris berikutnya konsisten. Untuk C tampil masuk 3. |
| AC-SO-16 | FR-SO-12 | Setelah simpan sukses ada satu entri `log_aktivitas` berlabel "Menyimpan stok opname" milik admin tersebut; simpan gagal (4xx) tidak mencatat. |
| AC-SO-17 | NFR-SO-06 | Respons semua endpoint stok-opname dan halaman tidak memuat bidang uang (harga_beli, harga_jual, total_biaya, dll). |
| AC-SO-18 | NFR-SO-05 | Halaman memakai komponen pola 4.8, filter di URL, keadaan memuat/kosong/gagal tertulis jujur, selisih terbaca pembaca layar ("minus 2") tanpa bergantung warna. Lint dan build lolos. |

Keterlacakan: FR-SO-01 -> AC-01, 02 | 02 -> 03 | 03 -> 04 | 04 -> 05 | 05 -> 06, 07, 08 | 06 -> 06 | 07 -> 09, 10 | 08 -> 11 | 09 -> 12 | 10 -> 13, 14 | 11 -> 15 | 12 -> 16 | NFR-SO-01 -> 08 | NFR-SO-02 -> 10 | NFR-SO-05 -> 18 | NFR-SO-06 -> 17. NFR-SO-03 (maks 200) -> AC-07. NFR-SO-04 -> AC-13.

## 11. Di luar scope
Penjadwalan opname, approval berlapis, opname per batch/tanggal kedaluwarsa, sesi opname bertahap/draf tersimpan, input stok fisik per dus, nilai rupiah selisih, ekspor/PDF berita acara opname, pembatalan penyesuaian.

## 12. KEPUTUSAN BOSS (3 Des 2026: semua ikut rekomendasi)
| No | Pertanyaan | Rekomendasi Sylpha | Alasan |
|---|---|---|---|
| K1 | Siapa boleh opname? | **Admin saja** (staf dan superadmin ditolak). Alternatif: staf boleh juga. | Opname mengubah stok tanpa transaksi pendukung dan bisa menutupi selisih. "Staf boleh isi tapi tak bisa simpan" tidak ada gunanya di sistem ini. Staf yang menghitung di rak cukup menyerahkan angka ke admin. |
| K2 | Bila stok berubah saat simpan: | **Tolak seluruh simpan (409)**, tampilkan obat yang berubah. Alternatif: lewati baris yang berubah dan simpan sisanya. | Konsisten dengan `createBulk` (semua atau tidak sama sekali); hasil sebagian membingungkan. |
| K3 | Kartu stok ikut menampilkan penyesuaian? | **Ya.** | Kartu stok sudah dipakai sebagai laporan; tanpa ini saldo berjalannya tampak salah. Mengubah satu laporan yang sudah ada (kecil). |
| K4 | Riwayat: tab di halaman sama atau halaman terpisah? | **Tab di halaman sama** (`?tampil=riwayat`). | Mengikuti pola Per obat/Per transaksi di Stok keluar; satu menu cukup. |
| K5 | Tanggal opname | **Otomatis hari ini (WIB), tidak bisa diubah.** | Tanggal mundur membuat urutan kartu stok tidak cocok dengan saldo. |
| K6 | Aturan alasan | **Rusak/Hilang hanya untuk selisih minus; "Lainnya" wajib catatan.** | Menjaga data riwayat masuk akal. Tambahan kecil dari saya, belum ada di arahan; boleh dicabut. |
| K7 | Boleh dibatalkan/dihapus? | **Tidak.** Koreksi lewat opname baru. | Riwayat jadi bukti audit dan snapshot stok tetap benar. Berbeda dengan Stok masuk/keluar karena opname bukan transaksi yang bisa "salah ketik" tanpa jejak. |
Semua keputusan di atas sudah disetujui Boss (3 Des 2026). Implementasi: branch `feat/stok-opname`.
