'use client'

import { History, SearchX, TriangleAlert } from 'lucide-react'
import Panel from '@/components/dashboard/Panel'
import { FilterBar, SearchField } from '@/components/shared/FilterBar'
import Pagination from '@/components/shared/Pagination'
import StateMessage from '@/components/shared/StateMessage'
import TabelSkeleton, { type KolomSkeleton } from '@/components/shared/TabelSkeleton'
import DicatatOleh from '@/components/shared/DicatatOleh'
import { useCariTertunda, type UbahParam } from '@/components/shared/useFilterUrl'
import PilihanCombobox from '@/components/ui/PilihanCombobox'
import { Badge } from '@/components/ui/badge'
import { Button } from '@/components/ui/button'
import { Input } from '@/components/ui/input'
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from '@/components/ui/table'
import { ALASAN_OPNAME, useRiwayatOpname } from '@/hooks/useStokOpname'
import { formatTanggalPendek } from '@/lib/utils'

const PER_HALAMAN = 20
const TANGGAL = /^\d{4}-\d{2}-\d{2}$/

const KOLOM_SKELETON: KolomSkeleton[] = [
  { garis: ['w-20', 'w-12'] },
  { garis: ['w-40', 'w-24'] },
  { kanan: true, kelas: 'hidden xl:table-cell', garis: ['w-16'] },
  { kanan: true, garis: ['w-10'] },
  { kelas: 'hidden md:table-cell', bentuk: 'badge', garis: ['w-20'] },
  { kelas: 'hidden 2xl:table-cell', garis: ['w-32'] },
  { kelas: 'hidden xl:table-cell', garis: ['w-24'] },
]

function jam(iso: string) {
  return new Date(iso).toLocaleTimeString('id-ID', { hour: '2-digit', minute: '2-digit', timeZone: 'Asia/Jakarta' })
}

function Selisih({ n, satuan }: { n: number; satuan: string }) {
  return (
    <span className="whitespace-nowrap font-semibold tabular-nums text-foreground">
      <span aria-hidden="true">{n > 0 ? `+${n.toLocaleString('id-ID')}` : `−${Math.abs(n).toLocaleString('id-ID')}`}</span>
      <span className="sr-only">{n > 0 ? 'plus' : 'minus'} {Math.abs(n)}</span>
      <span className="block text-xs font-normal text-muted-foreground">{satuan}</span>
    </span>
  )
}

export default function RiwayatOpname({ sp, ubahParam }: { sp: URLSearchParams; ubahParam: UbahParam }) {
  const search = sp.get('q') ?? ''
  const alasanUrl = sp.get('alasan') ?? ''
  const alasan = (ALASAN_OPNAME as readonly string[]).includes(alasanUrl) ? alasanUrl : ''
  const dari = TANGGAL.test(sp.get('dari') ?? '') ? (sp.get('dari') as string) : ''
  const sampai = TANGGAL.test(sp.get('sampai') ?? '') ? (sp.get('sampai') as string) : ''
  const halaman = Math.max(1, parseInt(sp.get('hal') ?? '1', 10) || 1)
  const [cari, setCari] = useCariTertunda(search, ubahParam)

  const { data, isLoading, isError, refetch } = useRiwayatOpname({
    page: halaman, limit: PER_HALAMAN,
    ...(search.trim() ? { q: search.trim() } : {}), ...(alasan ? { alasan } : {}), ...(dari ? { dari } : {}), ...(sampai ? { sampai } : {}),
  })
  const rows = data?.data ?? []
  const meta = data?.meta
  const adaFilter = Boolean(search.trim() || alasan || dari || sampai)

  function aturUlang() {
    setCari('')
    ubahParam({ q: null, alasan: null, dari: null, sampai: null })
  }

  return (
    <Panel title="Riwayat opname" count={isLoading || isError ? undefined : meta?.total} bodyClassName="px-0 pb-0">
      <FilterBar className="grid grid-cols-2 px-5 pb-4 sm:flex sm:flex-wrap">
        <SearchField value={cari} onChange={setCari} placeholder="Cari nama atau kode obat" label="Cari obat di riwayat" className="col-span-2" />
        <PilihanCombobox
          aria-label="Filter alasan" className="col-span-2 sm:w-44" value={alasan} noun="alasan"
          onChange={(v) => ubahParam({ alasan: v || null })}
          options={[{ value: '', label: 'Semua alasan' }, ...ALASAN_OPNAME.map((a) => ({ value: a, label: a }))]}
        />
        {/* Label tanggal terlihat: kolom tanggal kosong hanya menampilkan pola hh/bb/tttt yang tidak menjelaskan apa pun. */}
        <label className="flex items-center gap-2 text-sm text-muted-foreground">
          Dari
          <Input type="date" value={dari} max={sampai || undefined}
            onChange={(e) => ubahParam({ dari: e.target.value || null })} className="h-10 w-full rounded-xl text-foreground sm:w-40" />
        </label>
        <label className="flex items-center gap-2 text-sm text-muted-foreground">
          Sampai
          <Input type="date" value={sampai} min={dari || undefined}
            onChange={(e) => ubahParam({ sampai: e.target.value || null })} className="h-10 w-full rounded-xl text-foreground sm:w-40" />
        </label>
        {adaFilter && (
          <Button type="button" variant="ghost" className="col-span-2 h-10 rounded-xl px-3 text-primary sm:col-span-1" onClick={aturUlang}>
            Atur ulang
          </Button>
        )}
      </FilterBar>

      {isError ? (
        <StateMessage
          icon={TriangleAlert} title="Riwayat belum bisa dimuat" description="Ini bukan berarti belum ada opname. Coba muat lagi."
          action={<Button variant="outline" className="h-10 rounded-xl px-4" onClick={() => refetch()}>Coba lagi</Button>}
          className="pb-8"
        />
      ) : !isLoading && rows.length === 0 ? (
        <StateMessage
          icon={adaFilter ? SearchX : History}
          title={adaFilter ? 'Tidak ada opname yang cocok' : 'Belum ada opname'}
          description={adaFilter ? 'Ubah pencarian, alasan, atau tanggalnya.' : 'Hasil opname yang disimpan akan muncul di sini.'}
          action={adaFilter ? <Button variant="ghost" className="h-10 rounded-xl px-3 text-primary" onClick={aturUlang}>Atur ulang</Button> : undefined}
          className="pb-8"
        />
      ) : (
        <>
          <div aria-busy={isLoading} className="overflow-x-auto">
            <Table>
              <TableHeader>
                <TableRow className="hover:bg-transparent">
                  <TableHead className="h-10 pl-5 text-xs font-medium text-muted-foreground">Tanggal</TableHead>
                  <TableHead className="h-10 text-xs font-medium text-muted-foreground">Obat</TableHead>
                  <TableHead className="hidden h-10 text-right text-xs font-medium text-muted-foreground xl:table-cell">Sebelum → sesudah</TableHead>
                  <TableHead className="h-10 text-right text-xs font-medium text-muted-foreground">Selisih</TableHead>
                  <TableHead className="hidden h-10 text-xs font-medium text-muted-foreground md:table-cell">Alasan</TableHead>
                  <TableHead className="hidden h-10 text-xs font-medium text-muted-foreground 2xl:table-cell">Catatan</TableHead>
                  <TableHead className="hidden h-10 pr-5 text-xs font-medium text-muted-foreground xl:table-cell">Dicatat oleh</TableHead>
                </TableRow>
              </TableHeader>
              <TableBody>
                {isLoading ? <TabelSkeleton kolom={KOLOM_SKELETON} baris={8} /> : rows.map((r) => (
                  <TableRow key={r.id}>
                    <TableCell className="whitespace-nowrap py-3 pl-5 align-top tabular-nums">
                      <span className="block text-foreground">{formatTanggalPendek(r.tanggal)}</span>
                      <span className="block text-xs text-muted-foreground">{jam(r.created_at)}</span>
                    </TableCell>
                    <TableCell className="whitespace-normal py-3 align-top">
                      <span className="block max-w-[14rem] break-words font-medium leading-tight text-foreground">{r.nama_obat}</span>
                      <span className="mt-0.5 block font-mono text-xs text-muted-foreground">{r.kode_obat}</span>
                      {/* Kolom yang disembunyikan di layar sempit ikut di bawah nama obat. */}
                      <span className="mt-1 block text-xs text-muted-foreground xl:hidden">Stok {r.stok_sebelum} → {r.stok_sesudah}</span>
                      <span className="mt-1.5 block md:hidden"><Badge variant="outline">{r.alasan}</Badge></span>
                      {r.catatan && <span className="mt-1 block max-w-[16rem] text-xs text-muted-foreground 2xl:hidden">“{r.catatan}”</span>}
                      <DicatatOleh nama={r.nama_user} role={r.role_user} className="mt-0.5 xl:hidden" />
                    </TableCell>
                    <TableCell className="hidden whitespace-nowrap py-3 text-right align-top tabular-nums text-foreground xl:table-cell">
                      {r.stok_sebelum.toLocaleString('id-ID')} → {r.stok_sesudah.toLocaleString('id-ID')}
                    </TableCell>
                    <TableCell className="py-3 text-right align-top"><Selisih n={r.selisih} satuan={r.satuan} /></TableCell>
                    <TableCell className="hidden py-3 align-top md:table-cell"><Badge variant="outline">{r.alasan}</Badge></TableCell>
                    <TableCell className="hidden max-w-[16rem] whitespace-normal py-3 align-top text-muted-foreground 2xl:table-cell">{r.catatan || '-'}</TableCell>
                    <TableCell className="hidden py-3 pr-5 align-top text-foreground xl:table-cell">{r.nama_user ?? 'Tidak tercatat'}</TableCell>
                  </TableRow>
                ))}
              </TableBody>
            </Table>
          </div>
          {meta && meta.last_page > 1 && (
            <Pagination
              page={meta.current_page} lastPage={meta.last_page} total={meta.total} perPage={meta.per_page} noun="penyesuaian"
              onPageChange={(n) => ubahParam({ hal: n === 1 ? null : String(n) }, { resetHalaman: false })}
            />
          )}
        </>
      )}
    </Panel>
  )
}
