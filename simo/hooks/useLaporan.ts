'use client'

import { useQuery } from '@tanstack/react-query'
import api from '@/lib/api'

export interface LaporanStokItem {
  id: number; kode: string; nama: string; kategori: string; satuan: string
  stok: number; eoq: number | null; safety_stock: number | null; rop: number | null
  total_biaya: number | null; expired_terdekat: string | null; demand_harian: number | null
  // Harga beli per satuan; kolom numeric Postgres tiba sebagai teks. 0 atau kosong berarti belum diisi.
  harga_beli: number | string | null
}

export interface LaporanBarangMasukItem {
  id: number; tanggal: string; kode: string; nama_obat: string; satuan: string; kategori: string
  jumlah_dus: number; jumlah_satuan: number; nama_supplier: string | null
  no_faktur: string | null; catatan: string | null; nama_user: string | null; role_user: string | null
  // Harga beli per satuan sesudah PPN; null bila belum diisi.
  harga_beli: number | string | null
}

export interface LaporanBarangKeluarItem {
  id: number; tanggal: string; kode: string; nama_obat: string; satuan: string; kategori: string
  jumlah: number; keterangan: string; stok_sebelum: number; stok_sesudah: number
  catatan: string | null; nama_user: string | null; role_user: string | null
  // Harga jual per satuan saat dicatat; null bila belum diisi.
  harga_jual: number | string | null
}

export interface LaporanKedaluarsaItem {
  id: number; kode: string; nama: string; kategori: string; satuan: string
  // Nomor batch yang paling cepat expired (null bila batch dicatat tanpa nomor atau tidak ada data batch).
  no_batch?: string | null
  stok: number; expired_terdekat: string; sisa_hari: number
}

export interface LaporanEoqRopItem {
  id: number; kode: string; nama: string; satuan: string; kategori: string
  demand_harian: number | null; demand_tahunan: number | null; std_dev_demand: number | null
  biaya_pesan: number; biaya_simpan: number; lead_time: number; service_level: number
  eoq: number | null; safety_stock: number | null; rop: number | null; total_biaya: number | null
}

export interface LaporanKartuStokItem {
  tanggal: string; jenis: 'Masuk' | 'Keluar' | 'Penyesuaian'; keterangan: string
  masuk: number; keluar: number; sisa: number
  expired_batch: string | null; nama_user: string | null
}

export interface LaporanKartuStokObat {
  id: number; kode: string; nama: string; satuan: string; stok: number
}

export function useLaporanStok(kategori?: string, obatId?: string) {
  return useQuery({
    queryKey: ['laporan-stok', kategori, obatId],
    queryFn: async () => {
      const res = await api.get('/laporan/stok', { params: { kategori, obat_id: obatId } })
      return res.data.data as LaporanStokItem[]
    },
  })
}

export function useLaporanBarangMasuk(dari?: string, sampai?: string, kategori?: string, obatId?: string) {
  return useQuery({
    queryKey: ['laporan-barang-masuk', dari, sampai, kategori, obatId],
    queryFn: async () => {
      const res = await api.get('/laporan/barang-masuk', { params: { dari, sampai, kategori, obat_id: obatId } })
      return res.data.data as LaporanBarangMasukItem[]
    },
  })
}

export function useLaporanBarangKeluar(dari?: string, sampai?: string, keterangan?: string, kategori?: string, obatId?: string) {
  return useQuery({
    queryKey: ['laporan-barang-keluar', dari, sampai, keterangan, kategori, obatId],
    queryFn: async () => {
      const res = await api.get('/laporan/barang-keluar', { params: { dari, sampai, keterangan, kategori, obat_id: obatId } })
      return res.data.data as LaporanBarangKeluarItem[]
    },
  })
}

// status 'lewat' = batch yang sudah lewat tanggal tetapi masih berstok (satu baris per batch, sisa_hari negatif; hari diabaikan).
export function useLaporanKedaluarsa(hari: number = 90, kategori?: string, obatId?: string, status?: 'lewat') {
  return useQuery({
    queryKey: ['laporan-kedaluarsa', hari, kategori, obatId, status ?? 'akan'],
    queryFn: async () => {
      const res = await api.get('/laporan/kedaluarsa', { params: { hari, kategori, obat_id: obatId, status } })
      return res.data.data as LaporanKedaluarsaItem[]
    },
  })
}

export function useLaporanEoqRop(kategori?: string, obatId?: string) {
  return useQuery({
    queryKey: ['laporan-eoq-rop', kategori, obatId],
    queryFn: async () => {
      const res = await api.get('/laporan/eoq-rop', { params: { kategori, obat_id: obatId } })
      return res.data.data as LaporanEoqRopItem[]
    },
  })
}

export function useLaporanKartuStok(obatId?: string, dari?: string, sampai?: string) {
  return useQuery({
    queryKey: ['laporan-kartu-stok', obatId, dari, sampai],
    queryFn: async () => {
      const res = await api.get('/laporan/kartu-stok', { params: { obat_id: obatId, dari, sampai } })
      return res.data as { success: boolean; data: LaporanKartuStokItem[]; obat: LaporanKartuStokObat }
    },
    enabled: !!obatId,
  })
}
