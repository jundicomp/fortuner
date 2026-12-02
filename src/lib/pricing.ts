import type { JenisHarga, PriceRow } from '@/types';

/** Kolom tier pada price_history, urut sama dengan sheet "Basis data" lama. */
export const TIERS = [
  { key: 'rb', label: 'Reseller · Banyak' },
  { key: 'rb_bb', label: 'Reseller · Banyak BB' },
  { key: 'rs', label: 'Reseller · Sedikit' },
  { key: 'rs_bb', label: 'Reseller · Sedikit BB' },
  { key: 'eb', label: 'End user · Banyak' },
  { key: 'eb_bb', label: 'End user · Banyak BB' },
  { key: 'es', label: 'End user · Sedikit' },
  { key: 'es_bb', label: 'End user · Sedikit BB' },
] as const;
export type TierKey = (typeof TIERS)[number]['key'];

/** Untuk produk cutting, kolom price_history dipakai sebagai harga per ukuran stiker.
 * Reseller memakai 4 kolom pertama, End user 4 kolom terakhir. */
export const CUT_SIZES = ['di atas 5 cm', '3,1 – 5 cm', '2 – 3 cm', 'di bawah 2 cm'] as const;
export const CUT_KEYS: TierKey[] = ['rb', 'rb_bb', 'rs', 'rs_bb']; // Reseller × 4 ukuran (kompat lama)
export const CUT_KEYS_R: TierKey[] = ['rb', 'rb_bb', 'rs', 'rs_bb']; // Reseller × 4 ukuran
export const CUT_KEYS_E: TierKey[] = ['eb', 'eb_bb', 'es', 'es_bb']; // End user × 4 ukuran

/** Ambang "banyak" efektif per produk: pakai min_banyak bila diisi (≥2), selain itu default toko. */
export const effBanyak = (minBanyak: unknown, def: number): number => {
  const n = Number(minBanyak);
  return Number.isFinite(n) && n >= 2 ? n : def;
};

export const JENIS_HARGA: { value: JenisHarga; label: string; hint: string }[] = [
  { value: 'matriks', label: 'Matriks 4 tier', hint: 'Reseller/End user × Banyak/Sedikit. Cetak 1 sisi dan 2 sisi (BB) dibuat sebagai produk terpisah.' },
  { value: 'bertingkat', label: 'Bertingkat (tangga jumlah)', hint: 'Reseller/End user × tangga jumlah bebas (mis. laminating: <25 / ≥25 / ≥100 / ≥1000).' },
  { value: 'cutting', label: 'Cutting per ukuran', hint: 'Reseller/End user × 4 ukuran stiker' },
  { value: 'tetap', label: 'Harga tetap', hint: 'Satu harga untuk semua konsumen' },
  { value: 'manual', label: 'Manual', hint: 'Harga diisi CS saat transaksi' },
];

/** Satu anak tangga harga bertingkat: mulai dari qty `q`, dengan harga reseller `r` & end user `e`. */
export interface Tingkat { q: number; r: number | null; e: number | null }

/** Baca kolom "tingkat" (string JSON di sheet atau array yang sudah terurai) jadi array tangga. */
export function parseTingkat(raw: unknown): Tingkat[] {
  let a: unknown = raw;
  if (typeof raw === 'string') { const s = raw.trim(); if (!s) return []; try { a = JSON.parse(s); } catch { return []; } }
  if (!Array.isArray(a)) return [];
  return a
    .map((t) => ({ q: Math.max(0, Math.round(Number((t as Tingkat)?.q) || 0)), r: numOrNull((t as Tingkat)?.r), e: numOrNull((t as Tingkat)?.e) }))
    .sort((x, y) => x.q - y.q);
}
export const stringifyTingkat = (arr: Tingkat[]): string => JSON.stringify(parseTingkat(arr));
const numOrNull = (v: unknown): number | null => { const n = Number(v); return Number.isFinite(n) && String(v).trim() !== '' ? n : null; };

/** Pilih anak tangga untuk suatu qty: tangga dengan q terbesar yang ≤ qty. */
export function pilihTingkat(tiers: Tingkat[], qty: number): { tier: Tingkat; next?: Tingkat } | null {
  if (!tiers.length) return null;
  const s = parseTingkat(tiers);
  let idx = 0;
  for (let k = 0; k < s.length; k++) if (qty >= s[k].q) idx = k;
  return { tier: s[idx], next: s[idx + 1] };
}

export interface PriceInput {
  jenis: JenisHarga;
  harga: PriceRow | null | undefined;
  tipe: 'reseller' | 'enduser';
  qty: number;
  sisi?: 1 | 2; // tidak lagi memengaruhi harga: produk 2 sisi (BB) punya harga sendiri
  ukuran?: number; // index CUT_SIZES
  minQtyBanyak: number; // default 26
}
export interface PriceResult { harga: number | null; tier: TierKey | null; label: string; peringatan?: string }

/** Logika pemilihan harga. Versi yang sama ada di apps-script/Pricing.gs — ubah keduanya bersamaan. */
export function hitungHarga(i: PriceInput): PriceResult {
  const h = i.harga;
  if (i.jenis === 'manual') return { harga: null, tier: null, label: 'Harga manual' };
  if (!h) return { harga: null, tier: null, label: 'Belum ada harga', peringatan: 'Produk ini belum punya harga yang berlaku.' };
  if (i.jenis === 'tetap') {
    let k: TierKey = i.tipe === 'enduser' ? 'eb' : 'rb';
    let tetapFallback = false;
    if (i.tipe === 'enduser' && h[k] == null) { k = 'rb'; tetapFallback = true; }
    return { harga: h[k], tier: k, label: `Harga tetap · ${i.tipe === 'enduser' ? 'End user' : 'Reseller'}`, peringatan: tetapFallback ? 'Harga end user kosong, memakai harga reseller.' : undefined };
  }
  if (i.jenis === 'bertingkat') {
    const pick = pilihTingkat(parseTingkat((h as any).tingkat), i.qty);
    if (!pick) return { harga: null, tier: null, label: 'Belum ada harga', peringatan: 'Tangga harga produk ini belum diisi.' };
    const { tier, next } = pick;
    let val = i.tipe === 'enduser' ? tier.e : tier.r;
    let fb = false;
    if (i.tipe === 'enduser' && val == null) { val = tier.r; fb = true; }
    const rentang = next ? `${tier.q === 0 ? `< ${next.q}` : `${tier.q}–${next.q - 1}`}` : `≥ ${tier.q || 1}`;
    return { harga: val, tier: null, label: `${i.tipe === 'enduser' ? 'End user' : 'Reseller'} · ${rentang}`, peringatan: fb ? 'Harga end user kosong, memakai harga reseller.' : undefined };
  }
  if (i.jenis === 'cutting') {
    const idx = i.ukuran ?? 0;
    let k = (i.tipe === 'enduser' ? CUT_KEYS_E : CUT_KEYS_R)[idx];
    let cutFallback = false;
    if (i.tipe === 'enduser' && h[k] == null) { k = CUT_KEYS_R[idx]; cutFallback = true; }
    return {
      harga: h[k],
      tier: k,
      label: `Cutting · ${i.tipe === 'enduser' ? 'End user' : 'Reseller'} · ${CUT_SIZES[idx]}`,
      peringatan: cutFallback ? 'Harga end user kosong, memakai harga reseller.' : undefined,
    };
  }
  const banyak = i.qty >= i.minQtyBanyak;
  let fallback = false;
  let base: TierKey = (`${i.tipe === 'enduser' ? 'e' : 'r'}${banyak ? 'b' : 's'}`) as TierKey;
  if (i.tipe === 'enduser' && h[base] == null) { base = (`r${banyak ? 'b' : 's'}`) as TierKey; fallback = true; }
  const tier: TierKey = base;
  const label = `${base.startsWith('e') ? 'End user' : 'Reseller'} · ${banyak ? `Banyak (≥${i.minQtyBanyak})` : 'Sedikit'}`;
  return { harga: h[tier], tier, label, peringatan: fallback ? 'Harga end user kosong, memakai harga reseller.' : undefined };
}

/** Nama produk + penanda BB untuk item 2 sisi (tanpa dobel bila nama produk sudah memuat "BB"). */
export const namaSisi = (nama: string, sisi?: number | null) => (Number(sisi) === 2 && !/(^|\s)bb(\s|$)|2 sisi/i.test(nama) ? `${nama} BB` : nama);
export const sisiLabel = (sisi?: number | null) => (Number(sisi) === 2 ? '2 sisi (BB)' : '1 sisi');

/** Pilih baris harga yang berlaku pada tanggal tertentu (YYYY-MM-DD). */
export function hargaBerlaku(rows: PriceRow[], tanggal: string): PriceRow | null {
  const ok = rows.filter((r) => r.berlaku_mulai <= tanggal && (!r.berlaku_sampai || r.berlaku_sampai >= tanggal));
  ok.sort((a, b) => b.berlaku_mulai.localeCompare(a.berlaku_mulai));
  return ok[0] || null;
}
