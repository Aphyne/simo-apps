'use client'

import { useEffect, useMemo, useState, type KeyboardEvent } from 'react'
import { isAxiosError } from 'axios'
import { ClipboardCheck, SearchX, TriangleAlert } from 'lucide-react'
import { toast } from 'sonner'
import Panel from '@/components/dashboard/Panel'
import { FilterBar, SearchField } from '@/components/shared/FilterBar'
import Segmented from '@/components/shared/Segmented'
import StateMessage from '@/components/shared/StateMessage'
import TabelSkeleton, { type KolomSkeleton } from '@/components/shared/TabelSkeleton'
import { useCariTertunda, type UbahParam } from '@/components/shared/useFilterUrl'
import PilihanCombobox from '@/components/ui/PilihanCombobox'
import { Button } from '@/components/ui/button'
import { Input } from '@/components/ui/input'
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '@/components/ui/select'
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from '@/components/ui/table'
import {
  AlertDialog, AlertDialogAction, AlertDialogCancel, AlertDialogContent, AlertDialogDescription, AlertDialogFooter,
  AlertDialogHeader, AlertDialogTitle,
} from '@/components/ui/alert-dialog'
import {
  ALASAN_MINUS_SAJA, ALASAN_OPNAME, useObatOpname, useSimpanOpname,
  type AlasanOpname, type ItemOpname, type ObatOpname, type StokBerubah,
} from '@/hooks/useStokOpname'
import { cn } from '@/lib/utils'

interface Isian { fisik: string; alasan: AlasanOpname | ''; catatan: string }
const KOSONG: Isian = { fisik: '', alasan: '', catatan: '' }

// Isian disimpan di sessionStorage (per tab, pola keranjang Reorder) supaya hitungan 30-60 menit tidak hilang saat
// berpindah ke Riwayat, membuka menu lain, atau memuat ulang halaman. Dibuang setelah tersimpan atau dikosongkan.
const KUNCI_ISIAN = 'simo-stok-opname-isian'

function bacaIsian(): Record<number, Isian> {
  if (typeof window === 'undefined') return {}
  try {
    const mentah = JSON.parse(window.sessionStorage.getItem(KUNCI_ISIAN) ?? '{}') as Record<string, Partial<Isian>>
    const hasil: Record<number, Isian> = {}
    for (const [id, v] of Object.entries(mentah)) {
      if (!/^\d+$/.test(id) || !v || typeof v !== 'object') continue
      const alasan = (ALASAN_OPNAME as readonly string[]).includes(v.alasan ?? '') ? (v.alasan as AlasanOpname) : ''
      hasil[Number(id)] = { fisik: String(v.fisik ?? '').slice(0, 12), alasan, catatan: String(v.catatan ?? '').slice(0, 500) }
    }
    return hasil
  } catch {
    return {}
  }
}

// Selisih ditulis "+3" / "−2" (tanda minus sungguhan) dan dibacakan "plus 3" / "minus 2"; tanpa warna (bukan status stok).
function TeksSelisih({ n }: { n: number }) {
  const teks = n > 0 ? `+${n.toLocaleString('id-ID')}` : `−${Math.abs(n).toLocaleString('id-ID')}`
  return (
    <span className="font-semibold tabular-nums text-foreground">
      <span aria-hidden="true">{teks}</span>
      <span className="sr-only">{n > 0 ? 'plus' : 'minus'} {Math.abs(n)}</span>
    </span>
  )
}

const Strip = () => <span aria-hidden="true" className="text-muted-foreground">-</span>

interface Baris {
  obat: ObatOpname
  isian: Isian
  // null = kolom fisik kosong (obat tidak dihitung)
  fisik: number | null
  fisikSalah: boolean
  selisih: number | null
  // Masalah alasan/catatan (hanya untuk baris berselisih). `di` = kolom yang harus diperbaiki.
  masalah: { pesan: string; di: 'alasan' | 'catatan' } | null
}

function periksa(obat: ObatOpname, isian: Isian): Baris {
  const t = isian.fisik.trim()
  if (t === '') return { obat, isian, fisik: null, fisikSalah: false, selisih: null, masalah: null }
  if (!/^\d+$/.test(t) || Number(t) > 2147483647) return { obat, isian, fisik: null, fisikSalah: true, selisih: null, masalah: null }
  const fisik = Number(t)
  const selisih = fisik - obat.stok
  let masalah: Baris['masalah'] = null
  if (selisih !== 0) {
    if (!isian.alasan) masalah = { pesan: 'Pilih alasan selisih', di: 'alasan' }
    else if (ALASAN_MINUS_SAJA.includes(isian.alasan) && selisih > 0) masalah = { pesan: `"${isian.alasan}" hanya untuk stok fisik yang lebih sedikit`, di: 'alasan' }
    else if (isian.alasan === 'Lainnya' && !isian.catatan.trim()) masalah = { pesan: 'Tulis catatan untuk alasan "Lainnya"', di: 'catatan' }
  }
  return { obat, isian, fisik, fisikSalah: false, selisih, masalah }
}

type Saring = 'semua' | 'belum' | 'selisih'

// Lebar kolom dikunci (table-fixed) supaya kolom tidak melompat saat selisih atau pesan pertama muncul.
const KOLOM_SKELETON: KolomSkeleton[] = [
  { garis: ['w-40', 'w-24'] },
  { kanan: true, garis: ['w-12', 'w-10'] },
  { garis: ['w-24'] },
  { kanan: true, garis: ['w-8'] },
  { garis: ['w-32'] },
  { kelas: 'hidden xl:table-cell', garis: ['w-32'] },
]

interface Props {
  sp: URLSearchParams
  ubahParam: UbahParam
  onLihatRiwayat: () => void
}

export default function HitungStok({ sp, ubahParam, onLihatRiwayat }: Props) {
  const { data: daftar = [], isLoading, isError, refetch } = useObatOpname()
  const simpan = useSimpanOpname()

  const search = sp.get('q') ?? ''
  const kategori = sp.get('kategori') ?? ''
  const saringUrl = sp.get('saring')
  const saring: Saring = saringUrl === 'belum' || saringUrl === 'selisih' ? saringUrl : 'semua'
  const [cari, setCari] = useCariTertunda(search, ubahParam)

  const [isian, setIsian] = useState<Record<number, Isian>>(bacaIsian)
  // Pesan alasan/catatan baru ditampilkan setelah admin menekan Simpan sekali, supaya tidak memarahi saat masih mengetik.
  const [cobaSimpan, setCobaSimpan] = useState(false)
  const [konfirmasi, setKonfirmasi] = useState(false)
  const [kosongkan, setKosongkan] = useState(false)
  const [berubah, setBerubah] = useState<StokBerubah[]>([])
  // Saringan Belum dihitung / Berselisih: daftar baris dibekukan saat isian pertama diubah, supaya baris yang sedang
  // diisi tidak hilang di tengah ketikan. Berlaku selama saringan, cari, dan kategori tidak berubah.
  const [beku, setBeku] = useState<{ kunci: string; ids: Set<number> } | null>(null)
  const kunciSaring = `${saring}|${search}|${kategori}`
  // Beku dibuang begitu saringan/cari/kategori berganti (termasuk lewat "Semua"), supaya kembali ke saringan yang sama
  // tidak memakai daftar lama. Disesuaikan saat render (pola React untuk state turunan), bukan lewat efek.
  if (beku && beku.kunci !== kunciSaring) setBeku(null)

  useEffect(() => {
    try {
      const terisi = Object.fromEntries(Object.entries(isian).filter(([, v]) => v.fisik.trim() !== '' || v.alasan || v.catatan.trim()))
      if (Object.keys(terisi).length) window.sessionStorage.setItem(KUNCI_ISIAN, JSON.stringify(terisi))
      else window.sessionStorage.removeItem(KUNCI_ISIAN)
    } catch {
      // penyimpanan tidak tersedia (mode privat); isian tetap berjalan di memori
    }
  }, [isian])

  const semuaBaris = useMemo(() => daftar.map((o) => periksa(o, isian[o.id] ?? KOSONG)), [daftar, isian])
  const berselisih = semuaBaris.filter((b) => b.selisih !== null && b.selisih !== 0)
  const bermasalah = berselisih.filter((b) => b.masalah)
  const fisikSalah = semuaBaris.filter((b) => b.fisikSalah)
  const dihitung = semuaBaris.filter((b) => b.fisik !== null).length
  const adaIsian = semuaBaris.some((b) => b.isian.fisik.trim() !== '')

  const kategoriOpsi = useMemo(() => {
    const hitung = new Map<string, number>()
    daftar.forEach((o) => hitung.set(o.kategori, (hitung.get(o.kategori) ?? 0) + 1))
    return [
      { value: '', label: 'Semua kategori' },
      ...[...hitung.entries()].sort((a, b) => a[0].localeCompare(b[0], 'id')).map(([k, n]) => ({ value: k, label: `${k} (${n})` })),
    ]
  }, [daftar])

  const tampil = useMemo(() => {
    const kata = search.trim().toLowerCase()
    const idsBeku = beku?.kunci === kunciSaring ? beku.ids : null
    return semuaBaris.filter((b) => {
      if (kata && !b.obat.nama.toLowerCase().includes(kata) && !b.obat.kode.toLowerCase().includes(kata)) return false
      if (kategori && b.obat.kategori !== kategori) return false
      if (saring === 'semua') return true
      if (idsBeku) return idsBeku.has(b.obat.id)
      if (saring === 'belum') return b.isian.fisik.trim() === '' || b.fisikSalah
      return (b.selisih !== null && b.selisih !== 0) || b.fisikSalah
    })
  }, [semuaBaris, search, kategori, saring, beku, kunciSaring])

  const adaFilter = search.trim() !== '' || kategori !== '' || saring !== 'semua'

  function ubahIsian(id: number, patch: Partial<Isian>) {
    if (saring !== 'semua' && beku?.kunci !== kunciSaring) setBeku({ kunci: kunciSaring, ids: new Set(tampil.map((b) => b.obat.id)) })
    setIsian((prev) => ({ ...prev, [id]: { ...(prev[id] ?? KOSONG), ...patch } }))
  }

  // Enter di kolom stok fisik melompat ke stok fisik baris berikutnya (alur menghitung satu per satu dari atas).
  function lompatBerikut(e: KeyboardEvent<HTMLInputElement>, id: number) {
    if (e.key !== 'Enter') return
    e.preventDefault()
    const i = tampil.findIndex((b) => b.obat.id === id)
    const berikut = tampil[i + 1]
    if (berikut) document.querySelector<HTMLInputElement>(`[data-fisik="${berikut.obat.id}"]`)?.focus()
  }

  function bersihkan() {
    setIsian({})
    setCobaSimpan(false)
    setBerubah([])
    setBeku(null)
  }

  function mintaSimpan() {
    setCobaSimpan(true)
    if (fisikSalah.length > 0 || bermasalah.length > 0) {
      const pertama = fisikSalah[0] ?? bermasalah[0]
      document.getElementById(`opname-${pertama.obat.id}`)?.scrollIntoView({ behavior: 'smooth', block: 'center' })
      toast.error(fisikSalah.length > 0 ? 'Ada stok fisik yang bukan bilangan bulat' : `${bermasalah.length} obat berselisih belum lengkap alasannya`)
      return
    }
    setKonfirmasi(true)
  }

  function jalankanSimpan() {
    const items: ItemOpname[] = berselisih.map((b) => ({
      obat_id: b.obat.id,
      stok_sistem: b.obat.stok,
      stok_fisik: b.fisik as number,
      alasan: b.isian.alasan as AlasanOpname,
      ...(b.isian.catatan.trim() ? { catatan: b.isian.catatan.trim() } : {}),
    }))
    simpan.mutate(items, {
      onSuccess: (hasil) => {
        setKonfirmasi(false)
        bersihkan()
        toast.success(`${hasil.message}. Stok sudah diperbarui.`, { action: { label: 'Lihat riwayat', onClick: onLihatRiwayat } })
        const a = hasil.reorder_alerts
        if (a.length > 0) {
          const nama = a.slice(0, 3).map((x) => x.nama_obat).join(', ')
          toast.warning(`${a.length} obat kini di bawah titik pesan ulang (ROP): ${nama}${a.length > 3 ? `, dan ${a.length - 3} lainnya` : ''}.`, { duration: 8000 })
        }
      },
      onError: (err) => {
        setKonfirmasi(false)
        if (isAxiosError(err) && err.response?.status === 409) {
          // Stok sistem dimuat ulang otomatis (invalidate); isian fisik dipertahankan, selisih dihitung ulang dari stok baru.
          setBerubah(err.response.data?.data?.berubah ?? [])
          window.scrollTo({ top: 0, behavior: 'smooth' })
          return
        }
        const pesan = isAxiosError(err) ? err.response?.data?.message : undefined
        toast.error(pesan ?? 'Opname gagal disimpan. Tidak ada stok yang berubah.')
      },
    })
  }

  return (
    <>
      {berubah.length > 0 && (
        <div role="alert" className="flex flex-wrap items-start justify-between gap-3 rounded-xl bg-destructive/10 px-4 py-3 text-sm text-foreground">
          <div>
            <p className="flex items-center gap-2 font-semibold text-danger-700">
              <TriangleAlert className="size-4" aria-hidden="true" />
              Stok {berubah.length} obat berubah sejak halaman dibuka, jadi opname belum disimpan
            </p>
            <ul className="mt-1.5 list-disc pl-6">
              {berubah.map((b) => (
                <li key={b.obat_id}>{b.nama_obat}: {b.stok_dikirim} menjadi {b.stok_sekarang}</li>
              ))}
            </ul>
            <p className="mt-1.5 text-muted-foreground">Stok sistem sudah dimuat ulang dan isian fisik tetap. Periksa selisihnya, lalu simpan lagi.</p>
          </div>
          <Button type="button" variant="ghost" className="h-10 rounded-xl px-3" onClick={() => setBerubah([])}>Tutup</Button>
        </div>
      )}

      <Panel title="Hitung stok" count={isLoading || isError ? undefined : daftar.length} bodyClassName="px-0 pb-0">
        <FilterBar className="grid grid-cols-2 px-5 pb-4 sm:flex sm:flex-wrap">
          <SearchField value={cari} onChange={setCari} placeholder="Cari nama atau kode obat" label="Cari obat" className="col-span-2" />
          <PilihanCombobox
            aria-label="Filter kategori" className="col-span-2 sm:w-52"
            value={kategori} onChange={(v) => ubahParam({ kategori: v || null })} options={kategoriOpsi} noun="kategori"
          />
          {adaFilter && (
            <Button type="button" variant="ghost" className="col-span-2 h-10 rounded-xl px-3 text-primary sm:col-span-1"
              onClick={() => { setCari(''); ubahParam({ q: null, kategori: null, saring: null }) }}>
              Atur ulang
            </Button>
          )}
          <div className="col-span-2 sm:col-span-1 sm:ml-auto">
            <Segmented
              label="Obat yang ditampilkan"
              value={saring}
              onChange={(v) => ubahParam({ saring: v === 'semua' ? null : v })}
              options={[{ value: 'semua', label: 'Semua' }, { value: 'belum', label: 'Belum dihitung' }, { value: 'selisih', label: 'Berselisih' }]}
            />
          </div>
        </FilterBar>

        {isError ? (
          <StateMessage
            icon={TriangleAlert} title="Daftar obat belum bisa dimuat"
            description="Ini bukan berarti tidak ada obat. Coba muat lagi."
            action={<Button variant="outline" className="h-10 rounded-xl px-4" onClick={() => refetch()}>Coba lagi</Button>}
            className="pb-8"
          />
        ) : !isLoading && tampil.length === 0 ? (
          <StateMessage
            icon={daftar.length === 0 ? ClipboardCheck : SearchX}
            title={daftar.length === 0 ? 'Belum ada obat'
              : saring === 'belum' && !search && !kategori ? 'Semua obat sudah dihitung'
              : saring === 'selisih' && !search && !kategori ? 'Belum ada obat yang berselisih'
              : 'Tidak ada obat yang cocok'}
            description={daftar.length === 0 ? 'Tambahkan obat di Data Obat lebih dulu.' : 'Ubah pencarian atau saringannya.'}
            className="pb-8"
          />
        ) : (
          <div aria-busy={isLoading} className="overflow-x-auto">
            <Table className="min-w-[46rem] table-fixed">
              <TableHeader>
                <TableRow className="hover:bg-transparent">
                  <TableHead className="h-10 pl-5 text-xs font-medium text-muted-foreground">Obat</TableHead>
                  <TableHead className="h-10 w-28 text-right text-xs font-medium text-muted-foreground">Stok sistem</TableHead>
                  <TableHead className="h-10 w-32 text-xs font-medium text-muted-foreground">Stok fisik</TableHead>
                  <TableHead className="h-10 w-28 pr-6 text-right text-xs font-medium text-muted-foreground">Selisih</TableHead>
                  <TableHead className="h-10 w-48 text-xs font-medium text-muted-foreground">Alasan</TableHead>
                  <TableHead className="hidden h-10 w-56 pr-5 text-xs font-medium text-muted-foreground xl:table-cell">Catatan</TableHead>
                </TableRow>
              </TableHeader>
              <TableBody>
                {isLoading ? <TabelSkeleton kolom={KOLOM_SKELETON} baris={8} /> : tampil.map((b) => {
                  const { obat } = b
                  const ada = b.selisih !== null && b.selisih !== 0
                  const masalah = cobaSimpan && ada ? b.masalah : null
                  const idFisik = `opname-fisik-${obat.id}`
                  const idAlasan = `opname-alasan-${obat.id}`
                  const opsiAlasan = ALASAN_OPNAME.filter((a) => !(ALASAN_MINUS_SAJA.includes(a) && (b.selisih ?? 0) > 0))
                  // Isian catatan tampil di kolomnya mulai xl dan di bawah Alasan di bawah xl; id pesannya dibedakan.
                  const catatan = (letak: 'kolom' | 'bawah') => {
                    const idPesan = `opname-catatan-${letak}-${obat.id}`
                    const salah = masalah?.di === 'catatan'
                    return (
                      <>
                        <Input
                          aria-label={`Catatan ${obat.nama}`}
                          aria-invalid={salah || undefined}
                          aria-describedby={salah ? idPesan : undefined}
                          placeholder={b.isian.alasan === 'Lainnya' ? 'Wajib diisi' : 'Opsional'}
                          value={b.isian.catatan}
                          maxLength={500}
                          onChange={(e) => ubahIsian(obat.id, { catatan: e.target.value })}
                          className="h-10 w-full rounded-xl"
                        />
                        {salah && <p id={idPesan} role="alert" className="mt-1 text-xs text-destructive">{masalah.pesan}</p>}
                      </>
                    )
                  }
                  return (
                    <TableRow key={obat.id} id={`opname-${obat.id}`} className={cn(ada && 'bg-accent/60 hover:bg-accent')}>
                      <TableCell className="whitespace-normal py-3 pl-5 align-top">
                        <span className="block break-words font-medium leading-tight text-foreground">{obat.nama}</span>
                        <span className="mt-0.5 block text-xs text-muted-foreground"><span className="font-mono">{obat.kode}</span> · {obat.kategori}</span>
                      </TableCell>
                      <TableCell className="py-3 text-right align-top">
                        <span className="block font-medium tabular-nums text-foreground">{obat.stok.toLocaleString('id-ID')}</span>
                        <span className="block text-xs text-muted-foreground">{obat.satuan}</span>
                      </TableCell>
                      <TableCell className="whitespace-normal py-3 align-top">
                        <Input
                          inputMode="numeric"
                          enterKeyHint="next"
                          data-fisik={obat.id}
                          aria-label={`Stok fisik ${obat.nama}, dalam ${obat.satuan}`}
                          aria-invalid={b.fisikSalah || undefined}
                          aria-describedby={b.fisikSalah ? idFisik : undefined}
                          value={b.isian.fisik}
                          onChange={(e) => ubahIsian(obat.id, { fisik: e.target.value })}
                          onKeyDown={(e) => lompatBerikut(e, obat.id)}
                          className="h-10 w-24 scroll-mb-32 rounded-xl text-right tabular-nums"
                        />
                        {b.fisikSalah && <p id={idFisik} role="alert" className="mt-1 text-xs text-destructive">Isi bilangan bulat 0 atau lebih</p>}
                      </TableCell>
                      <TableCell className="py-3 pr-6 text-right align-top">
                        <span className="inline-flex h-10 items-center">
                          {b.selisih === null ? <Strip />
                            : b.selisih === 0 ? <span className="text-muted-foreground">Sama</span>
                            : <TeksSelisih n={b.selisih} />}
                        </span>
                      </TableCell>
                      <TableCell className="whitespace-normal py-3 align-top">
                        {ada ? (
                          <>
                            <Select value={b.isian.alasan} onValueChange={(v) => ubahIsian(obat.id, { alasan: v as AlasanOpname })}>
                              <SelectTrigger
                                aria-label={`Alasan selisih ${obat.nama}`}
                                aria-invalid={masalah?.di === 'alasan' ? true : undefined}
                                aria-describedby={masalah?.di === 'alasan' ? idAlasan : undefined}
                                className="h-10 w-full rounded-xl data-[size=default]:h-10"
                              >
                                <SelectValue placeholder="Pilih alasan" />
                              </SelectTrigger>
                              <SelectContent>
                                {opsiAlasan.map((a) => <SelectItem key={a} value={a}>{a}</SelectItem>)}
                              </SelectContent>
                            </Select>
                            {masalah?.di === 'alasan' && <p id={idAlasan} role="alert" className="mt-1 text-xs text-destructive">{masalah.pesan}</p>}
                            <div className="mt-2 xl:hidden">{catatan('bawah')}</div>
                          </>
                        ) : <span className="inline-flex h-10 items-center"><Strip /></span>}
                      </TableCell>
                      <TableCell className="hidden whitespace-normal py-3 pr-5 align-top xl:table-cell">
                        {ada ? catatan('kolom') : <span className="inline-flex h-10 items-center"><Strip /></span>}
                      </TableCell>
                    </TableRow>
                  )
                })}
              </TableBody>
            </Table>
          </div>
        )}
      </Panel>

      {/* Bilah simpan menempel (pola Pengaturan): satu tombol biru per tampilan. Tidak berperan status supaya tidak
          dibacakan ulang di setiap ketikan; hasil simpan diumumkan lewat toast. */}
      <div className="sticky bottom-4 z-10 flex flex-wrap items-center justify-between gap-3 rounded-2xl bg-card p-3 pl-5 shadow-md ring-1 ring-foreground/10">
        <p className="text-sm text-muted-foreground">
          <span className="tabular-nums">Dihitung {dihitung} dari {daftar.length} obat</span>
          {berselisih.length > 0 && <span className="font-medium text-foreground">, {berselisih.length} berselisih</span>}
          {cobaSimpan && bermasalah.length > 0 && <span className="text-destructive">, {bermasalah.length} belum lengkap alasannya</span>}
        </p>
        <div className="flex gap-2">
          <Button type="button" variant="outline" className="h-10 rounded-xl px-4" disabled={!adaIsian || simpan.isPending} onClick={() => setKosongkan(true)}>
            Kosongkan isian
          </Button>
          <Button type="button" className="h-10 min-w-36 rounded-xl px-4" disabled={berselisih.length === 0 || simpan.isPending} onClick={mintaSimpan}>
            {simpan.isPending ? 'Menyimpan...' : 'Simpan opname'}
          </Button>
        </div>
      </div>

      {/* Ringkasan sebelum simpan: stok akan diubah dan tidak bisa dibatalkan (K7). */}
      <AlertDialog open={konfirmasi} onOpenChange={(o) => { if (!simpan.isPending) setKonfirmasi(o) }}>
        <AlertDialogContent className="sm:max-w-lg">
          <AlertDialogHeader>
            <AlertDialogTitle>Simpan {berselisih.length} penyesuaian stok?</AlertDialogTitle>
            <AlertDialogDescription>Stok obat di bawah ini akan diganti dengan hasil hitung fisik. Ini tidak bisa dibatalkan, hanya dikoreksi lewat opname baru.</AlertDialogDescription>
          </AlertDialogHeader>
          <ul className="max-h-72 divide-y overflow-y-auto text-sm">
            {berselisih.map((b) => (
              <li key={b.obat.id} className="flex items-baseline justify-between gap-3 py-2">
                <span className="min-w-0">
                  <span className="block font-medium text-foreground">{b.obat.nama}</span>
                  <span className="block text-xs text-muted-foreground">{b.isian.alasan}{b.isian.catatan.trim() ? `: ${b.isian.catatan.trim()}` : ''}</span>
                </span>
                <span className="shrink-0 whitespace-nowrap text-right tabular-nums text-muted-foreground">
                  {b.obat.stok.toLocaleString('id-ID')} → {(b.fisik as number).toLocaleString('id-ID')} {b.obat.satuan}
                  <span className="block"><TeksSelisih n={b.selisih as number} /></span>
                </span>
              </li>
            ))}
          </ul>
          <AlertDialogFooter>
            <AlertDialogCancel disabled={simpan.isPending}>Periksa lagi</AlertDialogCancel>
            <AlertDialogAction disabled={simpan.isPending} onClick={(e) => { e.preventDefault(); jalankanSimpan() }}>
              {simpan.isPending ? 'Menyimpan...' : `Simpan ${berselisih.length} penyesuaian`}
            </AlertDialogAction>
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>

      <AlertDialog open={kosongkan} onOpenChange={setKosongkan}>
        <AlertDialogContent>
          <AlertDialogHeader>
            <AlertDialogTitle>Kosongkan semua isian?</AlertDialogTitle>
            <AlertDialogDescription>Hitungan {dihitung} obat beserta alasan dan catatannya akan dihapus. Stok di sistem tidak berubah.</AlertDialogDescription>
          </AlertDialogHeader>
          <AlertDialogFooter>
            <AlertDialogCancel>Batal</AlertDialogCancel>
            <AlertDialogAction onClick={bersihkan}>Kosongkan</AlertDialogAction>
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>
    </>
  )
}
