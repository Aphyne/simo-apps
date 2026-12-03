'use client'

import { useMemo, useState } from 'react'
import { CalendarClock, CalendarX, Hourglass, TriangleAlert } from 'lucide-react'
import { useLaporanKedaluarsa, type LaporanKedaluarsaItem } from '@/hooks/useLaporan'
import { exportPDF, exportExcel } from '@/lib/export'
import { formatAngka, formatTanggal } from '@/lib/utils'
import { StatTile } from '@/components/dashboard/StatTile'
import Panel from '@/components/dashboard/Panel'
import { FilterBar } from '@/components/shared/FilterBar'
import { useFilterUrl } from '@/components/shared/useFilterUrl'
import {
  AksiEkspor, alasanEkspor, AturUlang, CatatanKolom, FilterKategori, FilterObat, FilterPilihan, PILIHAN_HARI, PreviewLaporan,
  TabelLaporan, useFilterLaporan, useIdentitasApotek, type KolomLaporan,
} from './laporanKit'

// Sisa hari: sudah lewat atau 30 hari atau kurang merah, 31 sampai 60 oranye (selalu dengan ikon dan teks), selebihnya netral.
function SisaHari({ hari }: { hari: number }) {
  if (hari < 0) {
    return (
      <span className="inline-flex items-center gap-1 font-semibold text-danger-700">
        <TriangleAlert className="size-3.5" aria-hidden="true" />
        Lewat {Math.abs(hari)} hari
      </span>
    )
  }
  if (hari <= 60) {
    return (
      <span className={`inline-flex items-center gap-1 font-semibold ${hari <= 30 ? 'text-danger-700' : 'text-warning-700'}`}>
        <TriangleAlert className="size-3.5" aria-hidden="true" />
        {hari} hari
      </span>
    )
  }
  return <span className="text-muted-foreground">{hari} hari</span>
}

export default function TabKedaluarsa() {
  const f = useFilterLaporan()
  const { sp } = useFilterUrl()
  // ?kondisi=lewat: tabel berganti menjadi batch yang SUDAH kedaluarsa tetapi masih berstok (dipasang lewat ubin keempat).
  const lewat = sp.get('kondisi') === 'lewat'
  const [preview, setPreview] = useState(false)
  const akan = useLaporanKedaluarsa(f.hari, f.kategori || undefined, f.obat || undefined)
  const sudah = useLaporanKedaluarsa(f.hari, f.kategori || undefined, f.obat || undefined, 'lewat')
  const rowsAkan = useMemo(() => akan.data ?? [], [akan.data])
  const rowsLewat = useMemo(() => sudah.data ?? [], [sudah.data])
  const { isLoading, isError, refetch } = lewat ? sudah : akan
  const rows = lewat ? rowsLewat : rowsAkan
  const { namaApotek, alamatApotek } = useIdentitasApotek()

  const ringkasan = lewat ? `${rows.length} batch sudah kedaluarsa` : `${rows.length} jenis obat akan kedaluarsa`
  const footerBaris: (string | number)[][] = rows.length > 0 ? [[ringkasan, '', '', '', '', '', '', '']] : []

  const judulLaporan = lewat ? 'Laporan Obat Sudah Kedaluarsa' : 'Laporan Obat Kedaluarsa'
  const keteranganFilter = [lewat ? 'Sudah lewat tanggal expired, masih tercatat berstok' : `Dalam ${f.hari} hari ke depan`, f.kategori ? `Kategori: ${f.kategori}` : ''].filter(Boolean).join(' | ')
  const kolomEkspor = ['Kode', 'Nama Obat', 'Kategori', 'Satuan', 'No. Batch', 'Stok', 'Tgl. Expired', 'Sisa Hari']
  const teksSisa = (h: number) => (h < 0 ? `Lewat ${Math.abs(h)} hari` : `${h} hari`)
  const baris = rows.map(r => [r.kode, r.nama, r.kategori, r.satuan, r.no_batch ?? '-', r.stok, formatTanggal(r.expired_terdekat), teksSisa(r.sisa_hari)])

  function handlePDF() { exportPDF(judulLaporan, kolomEkspor, baris, keteranganFilter, footerBaris, namaApotek, alamatApotek) }
  function handleExcel() {
    const barisXls = rows.map(r => [r.kode, r.nama, r.kategori, r.satuan, r.no_batch ?? '-', r.stok, r.expired_terdekat, r.sisa_hari])
    exportExcel(lewat ? 'Laporan_Sudah_Kedaluarsa' : 'Laporan_Kedaluarsa', kolomEkspor, barisXls, footerBaris)
  }

  // Selalu: Obat, Stok, Sisa hari. md: Batch dan Tanggal expired (di bawah md, batch ikut di bawah nama obat).
  const kolom: KolomLaporan<LaporanKedaluarsaItem>[] = [
    {
      id: 'obat', judul: 'Obat', skeleton: 'w-40',
      sel: (r) => (
        <>
          <span className="block font-medium text-foreground">{r.nama}</span>
          <span className="mt-0.5 block text-xs text-muted-foreground"><span className="font-mono">{r.kode}</span> · {r.kategori}</span>
          <span className="mt-0.5 block text-xs text-muted-foreground md:hidden">{r.no_batch ? `Batch ${r.no_batch}` : 'Batch tanpa nomor'}</span>
        </>
      ),
    },
    {
      id: 'batch', judul: 'Batch', kelas: 'hidden md:table-cell', skeleton: 'w-24',
      sel: (r) => (r.no_batch ? <span className="font-mono text-xs text-foreground">{r.no_batch}</span> : <span className="text-xs text-muted-foreground">Tanpa nomor</span>),
    },
    {
      id: 'stok', judul: 'Stok', kanan: true, skeleton: 'w-12',
      sel: (r) => (
        <>
          <span className="block font-medium tabular-nums text-foreground">{r.stok.toLocaleString('id-ID')}</span>
          <span className="block text-xs text-muted-foreground">{r.satuan}</span>
        </>
      ),
    },
    { id: 'sisa', judul: 'Sisa hari', skeleton: 'w-16', sel: (r) => <SisaHari hari={r.sisa_hari} /> },
    { id: 'tgl', judul: 'Tanggal expired', kelas: 'hidden md:table-cell', skeleton: 'w-24', sel: (r) => <span className="whitespace-nowrap">{formatTanggal(r.expired_terdekat)}</span> },
  ]

  const adaFilter = Boolean(f.obat || f.kategori)
  // Ubin tiga pertama selalu tentang yang AKAN kedaluarsa; ubin keempat tentang yang SUDAH lewat. Gagal muat ditulis "-", bukan 0.
  const angkaAkan = (n: number) => (akan.isError ? null : n)
  const dalam30 = rowsAkan.filter(r => r.sisa_hari <= 30).length
  const tercepat = rowsAkan.length > 0 ? Math.min(...rowsAkan.map(r => r.sisa_hari)) : null
  const jumlahLewat = rowsLewat.length

  return (
    <>
      <div className="grid grid-cols-1 gap-4 sm:grid-cols-2 lg:grid-cols-4">
        <StatTile compact icon={CalendarClock} label="Akan kedaluarsa" value={angkaAkan(rowsAkan.length)} sublabel={`obat, dalam ${f.hari} hari`} isLoading={akan.isLoading} />
        <StatTile compact icon={TriangleAlert} label="Dalam 30 hari" value={angkaAkan(dalam30)} sublabel="paling mendesak" isLoading={akan.isLoading} />
        <StatTile
          compact icon={Hourglass} label="Paling cepat" value={null} teks={akan.isError || tercepat === null ? '-' : String(tercepat)}
          sublabel={akan.isError || tercepat === null ? '' : 'hari lagi'} isLoading={akan.isLoading}
        />
        {/* Bisa diklik untuk menampilkan daftarnya (klik lagi untuk kembali), pola yang sama dengan ubin di Reorder. */}
        <StatTile
          compact icon={CalendarX} label="Sudah kedaluarsa" value={sudah.isError ? null : jumlahLewat}
          sublabel={jumlahLewat > 0 ? 'batch, tarik dari rak' : 'batch'} isLoading={sudah.isLoading}
          onSelect={jumlahLewat > 0 || lewat ? () => f.ubah({ kondisi: lewat ? null : 'lewat' }) : undefined}
          selected={lewat}
        />
      </div>

      <Panel title={lewat ? 'Laporan obat sudah kedaluarsa' : 'Laporan obat kedaluarsa'} count={isLoading || isError ? undefined : rows.length} action={<AksiEkspor onPreview={() => setPreview(true)} onExcel={handleExcel} onPDF={handlePDF} alasanNonaktif={alasanEkspor(isLoading, isError, rows.length)} />} bodyClassName="px-0 pb-0">
        <FilterBar className="grid grid-cols-2 px-5 pb-4 sm:flex sm:flex-wrap">
          <FilterObat nilai={f.obat} onUbah={(v) => f.ubah({ obat: v || null })} />
          <FilterKategori nilai={f.kategori} onUbah={(v) => f.ubah({ kategori: v || null })} />
          {/* Jangka waktu: 4 pilihan, jadi Select (bukan Segmented). 90 hari adalah bawaan dan tidak ditulis di URL. */}
          {!lewat && <FilterPilihanHari nilai={f.hari} onUbah={(h) => f.ubah({ hari: h === 90 ? null : String(h) })} />}
          {adaFilter && <AturUlang onClick={() => f.aturUlang('obat', 'kategori')} />}
        </FilterBar>
        <TabelLaporan
          kolom={kolom} baris={rows} kunci={(r) => `${r.id}-${r.expired_terdekat}`} isLoading={isLoading} isError={isError} onCobaLagi={() => refetch()}
          footer={[{ label: lewat ? `${formatAngka(rows.length, 0)} batch sudah kedaluarsa` : `${formatAngka(rows.length, 0)} jenis obat akan kedaluarsa` }]}
          kosong={lewat
            ? { icon: CalendarX, judul: 'Tidak ada batch yang sudah kedaluarsa', keterangan: adaFilter ? 'Ubah obat atau kategori.' : 'Semua batch yang masih berstok belum lewat tanggal expired.', aksi: adaFilter ? <AturUlang onClick={() => f.aturUlang('obat', 'kategori')} /> : undefined }
            : { icon: CalendarClock, judul: `Tidak ada obat yang kedaluarsa dalam ${f.hari} hari`, keterangan: adaFilter ? 'Ubah obat atau kategori, atau perpanjang jangka waktunya.' : 'Coba jangka waktu yang lebih panjang.', aksi: adaFilter ? <AturUlang onClick={() => f.aturUlang('obat', 'kategori')} /> : undefined }}
          halaman={f.halaman} onHalaman={(n) => f.ubah({ hal: n === 1 ? null : String(n) }, { resetHalaman: false })} noun={lewat ? 'batch' : 'obat'}
        />
      </Panel>
      <CatatanKolom />

      <PreviewLaporan open={preview} onClose={() => setPreview(false)}
        judul={judulLaporan} keterangan={keteranganFilter}
        namaApotek={namaApotek} alamatApotek={alamatApotek}
        kolom={kolomEkspor} baris={baris} footerBaris={footerBaris} onDownloadPDF={handlePDF} onDownloadExcel={handleExcel} />
    </>
  )
}

function FilterPilihanHari({ nilai, onUbah }: { nilai: number; onUbah: (h: number) => void }) {
  return (
    <FilterPilihan
      label="Jangka waktu" nilai={nilai === 90 ? "" : String(nilai)} onUbah={(v) => onUbah(Number(v) || 90)}
      semua="Dalam 90 hari"
      opsi={PILIHAN_HARI.filter((d) => d !== 90).map((d) => ({ value: String(d), label: `Dalam ${d} hari` }))}
      className="col-span-2 sm:col-span-1"
    />
  )
}
