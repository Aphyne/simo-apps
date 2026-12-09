import { Badge } from '@/components/ui/badge'
import type { StatusStok } from '@/types/obat'

interface Props {
  status: StatusStok
  // Bila diberikan dan stok sudah 0, tampil "Habis" (tingkat tertinggi, DESIGN.md 4.3) menggantikan "Stok menipis".
  stok?: number
}

// Status stok memakai pola badge DESIGN.md 4.3. Warna selalu disertai teks.
// HARUS_REORDER mencakup stok habis dan stok menipis (arahan dosen 3 Des 2026): lencananya "Habis" bila stok 0,
// selain itu "Stok menipis" (bukan "Harus reorder", karena yang habis pun harus di-reorder).
const config: Record<StatusStok, { label: string; variant: 'outline' | 'destructive' | 'secondary'; className?: string }> = {
  AMAN: { label: 'Aman', variant: 'outline' },
  MENDEKATI_ROP: { label: 'Mendekati ROP', variant: 'outline', className: 'border-transparent bg-warning-50 text-warning-700' },
  HARUS_REORDER: { label: 'Stok menipis', variant: 'destructive', className: 'text-danger-700' },
  // Belum ada ROP: netral (DESIGN.md 4.3, keterangan netral = secondary), bukan Aman. Stok 0 tetap tampil Habis.
  BELUM_DIHITUNG: { label: 'Belum dihitung', variant: 'secondary' },
}

export default function StatusBadge({ status, stok }: Props) {
  if (stok !== undefined && stok <= 0) {
    return <Badge className="bg-destructive text-white">Habis</Badge>
  }
  const { label, variant, className } = config[status] ?? config.AMAN
  return (
    <Badge variant={variant} className={className}>
      {label}
    </Badge>
  )
}
