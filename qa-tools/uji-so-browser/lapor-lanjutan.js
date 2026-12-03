// Pencatat uji lanjutan Stok Opname (3 Des 2026): HP/tablet, banner 409, perilaku form, bukti ulang.
// Menyimpan hasil ke hasil/uji-so-lanjutan.json dan menyisipkan bagian "Uji lanjutan" di akhir
// hasil/uji-browser-stok-opname.md (bagian lama di atas penanda tidak diubah). Catatan tambahan: hasil/uji-so-lanjutan-catatan.md.
const fs = require('fs');
const path = require('path');

const HASIL = path.join(__dirname, '..', 'hasil');
const JSON_BARIS = path.join(HASIL, 'uji-so-lanjutan.json');
const LAPORAN = path.join(HASIL, 'uji-browser-stok-opname.md');
const CATATAN = path.join(HASIL, 'uji-so-lanjutan-catatan.md');
const PENANDA = '<!-- LANJUTAN-MULAI -->';
const URUT = ['Butir 1: HP 390px dan tablet 768px', 'Butir 2: banner 409 (AC-SO-09 sisi UI)', 'Butir 3: perilaku form', 'Butir 4: bukti ulang 04-selisih-118'];

const sel = (s) => String(s ?? '').replace(/\|/g, '\\|').replace(/\r?\n/g, '<br>');
function baca() { try { return JSON.parse(fs.readFileSync(JSON_BARIS, 'utf8')); } catch { return []; } }

function tulis() {
  const baris = baca();
  let utama = fs.readFileSync(LAPORAN, 'utf8');
  const i = utama.indexOf(PENANDA);
  if (i >= 0) utama = utama.slice(0, i);
  const out = [PENANDA, '', '# Uji lanjutan Stok Opname (3 Des 2026)', ''];
  out.push(`Diperbarui: ${new Date().toISOString()} | Penguji: Tessa (QA) | Cara sama dengan bagian di atas (server dev 3000 + backend uji 8039 + Postgres lokal 54329). Skrip: \`qa-tools/uji-so-browser/stok-opname-lanjutan.spec.js\`. Bagian "Tidak diuji" di atas yang menyebut HP 390px, banner 409, Enter, sessionStorage, Kosongkan isian, toast ROP, dan saringan Belum dihitung digantikan oleh bagian ini.`);
  out.push('');
  out.push('| Butir | Lulus | Gagal | Tidak bisa diuji |');
  out.push('|---|---|---|---|');
  for (const ac of URUT) {
    const b = baris.filter((x) => x.ac === ac);
    if (!b.length) { out.push(`| ${ac} | - | - | belum dijalankan |`); continue; }
    out.push(`| ${ac} | ${b.filter((x) => x.status === 'Lulus').length} | ${b.filter((x) => x.status === 'Gagal').length} | ${b.filter((x) => x.status === 'Tidak bisa diuji').length} |`);
  }
  out.push('');
  for (const ac of URUT) {
    const b = baris.filter((x) => x.ac === ac);
    if (!b.length) continue;
    out.push(`## ${ac}`, '', '| Skenario | Langkah | Diharapkan | Aktual | Hasil | Bukti |', '|---|---|---|---|---|---|');
    for (const x of b) out.push(`| ${sel(x.skenario)} | ${sel(x.langkah)} | ${sel(x.diharapkan)} | ${sel(x.aktual)} | **${x.status}** | ${sel(x.bukti || '-')} |`);
    out.push('');
  }
  if (fs.existsSync(CATATAN)) out.push(fs.readFileSync(CATATAN, 'utf8'));
  fs.writeFileSync(LAPORAN, utama.replace(/\s*$/, '\n\n') + out.join('\n'));
}

async function skenario(meta, fn) {
  let aktual = '';
  let status = 'Lulus';
  try {
    aktual = (await fn()) || '';
  } catch (e) {
    status = e && e.tidakBisaDiuji ? 'Tidak bisa diuji' : 'Gagal';
    aktual = String((e && e.message) || e).split('\n').slice(0, 6).join(' ').slice(0, 600);
    throw e;
  } finally {
    const semua = baca().filter((x) => !(x.ac === meta.ac && x.skenario === meta.skenario));
    semua.push({ ...meta, aktual, status });
    fs.writeFileSync(JSON_BARIS, JSON.stringify(semua, null, 1));
    tulis();
  }
}

module.exports = { skenario, tulis };
if (require.main === module) tulis();
