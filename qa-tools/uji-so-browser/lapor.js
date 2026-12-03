// Pencatat hasil uji Stok Opname. Tiap skenario menambah satu baris ke hasil/uji-so-baris.json lalu menulis ulang
// hasil/uji-browser-stok-opname.md (supaya progres tidak hilang bila sesi terputus). Bagian catatan tambahan dibaca dari
// hasil/uji-so-catatan.md bila ada. Jalankan `node uji-so-browser/lapor.js` untuk menyusun ulang laporan tanpa menguji.
const fs = require('fs');
const path = require('path');

const HASIL = path.join(__dirname, '..', 'hasil');
const JSON_BARIS = path.join(HASIL, 'uji-so-baris.json');
const LAPORAN = path.join(HASIL, 'uji-browser-stok-opname.md');
const CATATAN = path.join(HASIL, 'uji-so-catatan.md');
const URUT = ['AC-SO-01', 'AC-SO-04', 'AC-SO-05', 'AC-SO-06', 'AC-SO-11', 'AC-SO-12', 'AC-SO-15', 'AC-SO-18'];

const sel = (s) => String(s ?? '').replace(/\|/g, '\\|').replace(/\r?\n/g, '<br>');

function baca() { try { return JSON.parse(fs.readFileSync(JSON_BARIS, 'utf8')); } catch { return []; } }

function tulis() {
  const baris = baca();
  const out = [];
  out.push('# Uji browser Stok Opname (SIMO)');
  out.push('');
  out.push(`Diperbarui: ${new Date().toISOString()} | Penguji: Tessa (QA) | Sasaran: server dev port 3000 + backend uji lokal 8039 + Postgres lokal 54329 (BUKAN Neon).`);
  out.push('');
  out.push('Ringkasan per AC:');
  out.push('');
  out.push('| AC | Lulus | Gagal | Tidak bisa diuji |');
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
    out.push(`## ${ac}`);
    out.push('');
    out.push('| Skenario | Langkah | Diharapkan | Aktual | Hasil | Bukti |');
    out.push('|---|---|---|---|---|---|');
    for (const x of b) out.push(`| ${sel(x.skenario)} | ${sel(x.langkah)} | ${sel(x.diharapkan)} | ${sel(x.aktual)} | **${x.status}** | ${sel(x.bukti || '-')} |`);
    out.push('');
  }
  if (fs.existsSync(CATATAN)) out.push(fs.readFileSync(CATATAN, 'utf8'));
  fs.writeFileSync(LAPORAN, out.join('\n'));
}

// meta: { ac, skenario, langkah, diharapkan, bukti }. fn mengembalikan teks "aktual" (atau melempar bila gagal).
async function skenario(meta, fn) {
  let aktual = '';
  let status = 'Lulus';
  try {
    aktual = (await fn()) || '';
  } catch (e) {
    status = e && e.tidakBisaDiuji ? 'Tidak bisa diuji' : 'Gagal';
    aktual = String((e && e.message) || e).split('\n').slice(0, 6).join(' ').slice(0, 500);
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
