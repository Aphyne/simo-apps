'use client'

import { Suspense } from 'react'
import AdminOnly from '@/components/layout/AdminOnly'
import PageHeader from '@/components/shared/PageHeader'
import Segmented from '@/components/shared/Segmented'
import { useFilterUrl } from '@/components/shared/useFilterUrl'
import HitungStok from '@/components/stok-opname/HitungStok'
import RiwayatOpname from '@/components/stok-opname/RiwayatOpname'

// Stok opname (admin saja, K1): cocokkan stok sistem dengan hitung fisik. Spesifikasi: docs/spec/stok-opname.md.
// Dua tampilan di URL (?tampil=riwayat, K4); berpindah tampilan membuang filter tampilan sebelumnya.
function IsiStokOpname() {
  const { sp, ubahParam } = useFilterUrl()
  const riwayat = sp.get('tampil') === 'riwayat'
  const pindah = (keRiwayat: boolean) =>
    ubahParam({ tampil: keRiwayat ? 'riwayat' : null, q: null, kategori: null, saring: null, alasan: null, dari: null, sampai: null })

  return (
    <div className="mx-auto flex max-w-7xl flex-col gap-4">
      <PageHeader
        title="Stok Opname"
        description="Isi stok fisik obat yang sudah dihitung (satuan terkecil). Kolom kosong berarti belum dihitung, dan obat yang hasilnya sama tidak disimpan."
        actionsAlign="end"
        actions={
          <Segmented
            label="Tampilan stok opname"
            value={riwayat ? 'riwayat' : 'hitung'}
            onChange={(v) => pindah(v === 'riwayat')}
            options={[{ value: 'hitung', label: 'Hitung stok' }, { value: 'riwayat', label: 'Riwayat' }]}
          />
        }
      />
      {/* Isian hitung disimpan di sessionStorage, jadi berpindah ke Riwayat tidak membuang hitungan. */}
      {riwayat ? <RiwayatOpname sp={sp} ubahParam={ubahParam} /> : <HitungStok sp={sp} ubahParam={ubahParam} onLihatRiwayat={() => pindah(true)} />}
    </div>
  )
}

export default function StokOpnamePage() {
  return (
    <AdminOnly>
      {/* Filter dibaca dari URL (useSearchParams), jadi dibungkus Suspense agar build produksi tidak gagal. */}
      <Suspense fallback={<div className="mx-auto max-w-7xl py-16 text-center text-sm text-muted-foreground" role="status">Memuat stok opname</div>}>
        <IsiStokOpname />
      </Suspense>
    </AdminOnly>
  )
}
