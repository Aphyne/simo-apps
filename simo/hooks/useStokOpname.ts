'use client'

import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import api from '@/lib/api'
import type { PaginatedResponse } from '@/types/api'

// Stok opname (admin saja). Spesifikasi: docs/spec/stok-opname.md.
export const ALASAN_OPNAME = ['Rusak', 'Hilang', 'Salah catat', 'Lainnya'] as const
export type AlasanOpname = (typeof ALASAN_OPNAME)[number]
// Rusak dan Hilang hanya masuk akal bila stok fisik LEBIH SEDIKIT dari sistem (K6, dijaga juga di backend).
export const ALASAN_MINUS_SAJA: AlasanOpname[] = ['Rusak', 'Hilang']

export interface ObatOpname {
  id: number; kode: string; nama: string; kategori: string; satuan: string; stok: number
}

export interface ItemOpname {
  obat_id: number; stok_sistem: number; stok_fisik: number; alasan: AlasanOpname; catatan?: string
}

export interface HasilOpname {
  success: boolean
  message: string
  data: { id: number; obat_id: number; nama_obat: string; satuan: string; stok_sebelum: number; stok_sesudah: number; selisih: number; alasan: AlasanOpname }[]
  reorder_alerts: { obat_id: number; nama_obat: string; stok_sesudah: number; rop: number }[]
}

// Isi 409: stok obat berubah sejak halaman dibuka; seluruh simpan ditolak (K2).
export interface StokBerubah { obat_id: number; nama_obat: string; stok_dikirim: number; stok_sekarang: number }

export interface RiwayatOpname {
  id: number; tanggal: string; created_at: string; obat_id: number; kode_obat: string; nama_obat: string; satuan: string
  stok_sebelum: number; stok_sesudah: number; selisih: number; alasan: AlasanOpname; catatan: string | null
  nama_user: string | null; username: string | null; role_user: string | null
}

export function useObatOpname() {
  return useQuery({
    queryKey: ['stok-opname', 'obat'],
    queryFn: async () => (await api.get<{ success: boolean; data: ObatOpname[] }>('/stok-opname/obat')).data.data,
  })
}

export function useRiwayatOpname(params: { page: number; limit: number; q?: string; alasan?: string; dari?: string; sampai?: string }) {
  return useQuery({
    queryKey: ['stok-opname', 'riwayat', params],
    queryFn: async () => (await api.get<PaginatedResponse<RiwayatOpname>>('/stok-opname', { params })).data,
  })
}

export function useSimpanOpname() {
  const qc = useQueryClient()
  return useMutation({
    mutationFn: async (items: ItemOpname[]) => (await api.post<HasilOpname>('/stok-opname', { items })).data,
    onSettled: () => {
      // Sukses mengubah stok; 409 berarti stok di server sudah lain. Keduanya: muat ulang semua yang membaca stok.
      qc.invalidateQueries({ queryKey: ['stok-opname'] })
      qc.invalidateQueries({ queryKey: ['obat'] })
      qc.invalidateQueries({ queryKey: ['reorder-alerts'] })
      qc.invalidateQueries({ queryKey: ['dashboard-summary'] })
      qc.invalidateQueries({ queryKey: ['laporan-kartu-stok'] })
      qc.invalidateQueries({ queryKey: ['laporan-stok'] })
    },
  })
}
