import { CUT_KEYS_R, CUT_KEYS_E, CUT_SIZES, parseTingkat, type TierKey, type Tingkat } from '@/lib/pricing';
import { nf } from '@/lib/format';
import type { JenisHarga, PriceRow } from '@/types';
import { X } from 'lucide-react';

type Vals = Partial<Record<TierKey, number | null>>;

/** Sedikit dulu (oranye), lalu Banyak (hijau). */
const COLS: { key: 'rs' | 'rb'; e: TierKey; label: string; sub: (m: number) => string; head: string; bg: string }[] = [
  { key: 'rs', e: 'es', label: 'Sedikit', sub: (m) => `< ${m}`, head: '#B45309', bg: 'rgb(180 83 9 / 0.07)' },
  { key: 'rb', e: 'eb', label: 'Banyak', sub: (m) => `≥ ${m}`, head: '#14532D', bg: 'rgb(21 128 61 / 0.07)' },
];

interface Cost { modal?: number | null; marginMin?: number }

/** Laba kotor per unit & persentasenya dari harga jual; hijau aman, kuning tipis, merah rugi. */
export function Laba({ harga, modal, marginMin = 20 }: { harga?: number | null; modal?: number | null; marginMin?: number }) {
  if (!harga || modal == null || !(modal > 0)) return null;
  const laba = harga - modal;
  const pct = (laba / harga) * 100;
  const cls = laba < 0 ? 'text-bad' : pct < marginMin ? 'text-warn' : 'text-ok';
  return (
    <div className={`num mt-0.5 flex justify-between gap-1 text-[10.5px] font-bold ${cls}`}>
      <span>{laba >= 0 ? '+' : '−'}{nf(Math.abs(laba))}</span><span>{pct.toFixed(1).replace('.', ',')}%{laba < 0 ? ' rugi' : pct < marginMin ? ' tipis' : ''}</span>
    </div>
  );
}

function Cell({ k, vals, before, onChange, idPrefix, modal, marginMin }: { k: TierKey; vals: Vals; before?: Vals | null; onChange?: (k: TierKey, v: number | null) => void; idPrefix: string } & Cost) {
  const v = vals[k];
  const b = before?.[k];
  const pct = b && v != null && v !== b ? ((v - b) / b) * 100 : null;
  if (!onChange) return <div><span className="num font-semibold">{v == null ? <span className="text-muted/60">–</span> : nf(v)}</span><Laba harga={v} modal={modal} marginMin={marginMin} /></div>;
  return (
    <div className="flex flex-col">
      <input id={`${idPrefix}-${k}`} className="input num px-2 py-1.5 text-right font-bold" inputMode="numeric" value={v == null ? '' : nf(v)} placeholder="–"
        onChange={(e) => { const s = e.target.value.replace(/[^\d]/g, ''); onChange(k, s === '' ? null : Number(s)); }} />
      {pct != null && <span className={`num text-right text-[10.5px] font-bold ${pct > 0 ? 'text-bad' : 'text-ok'}`}>{pct > 0 ? '+' : ''}{pct.toFixed(1)}% dari harga lama</span>}
      <Laba harga={v} modal={modal} marginMin={marginMin} />
    </div>
  );
}

const RE = 'rgb(120 100 220)';

/** Satu tangga harga bertingkat: input mulai-qty + harga Reseller & End user, atau tampilan baca-saja. */
function Ladder({ tiers, onChange, modal, marginMin }: { tiers: Tingkat[]; onChange?: (next: Tingkat[]) => void; modal?: number | null; marginMin?: number }) {
  const list = parseTingkat(tiers);
  if (!onChange) {
    if (!list.length) return <p className="text-sm text-bad">Belum ada tangga harga.</p>;
    return (
      <div className="flex flex-col gap-1">
        {list.map((t, i) => {
          const next = list[i + 1];
          const rentang = next ? (t.q === 0 ? `< ${nf(next.q)}` : `${nf(t.q)} – ${nf(next.q - 1)}`) : `≥ ${nf(t.q || 1)}`;
          return (
            <div key={i} className="flex items-center justify-between gap-3 border-b border-line py-1.5 text-[13px] last:border-0">
              <span className="font-semibold" style={{ width: 96 }}>{rentang}</span>
              <span className="num flex-1 text-right" style={{ color: RE }}>R {t.r == null ? '–' : nf(t.r)}</span>
              <span className="num flex-1 text-right" style={{ color: RE }}>E {t.e == null ? '–' : nf(t.e)}</span>
            </div>
          );
        })}
      </div>
    );
  }
  const rows = list.length ? list : [{ q: 0, r: null, e: null }];
  const setRow = (i: number, patch: Partial<Tingkat>) => onChange(rows.map((t, j) => (j === i ? { ...t, ...patch } : t)));
  const add = () => { const lastQ = rows[rows.length - 1]?.q || 0; onChange([...rows, { q: lastQ + (lastQ === 0 ? 25 : lastQ), r: null, e: null }]); };
  const del = (i: number) => onChange(rows.filter((_, j) => j !== i));
  const numIn = (v: number | null, on: (n: number | null) => void, ph = '–') => (
    <input className="input num px-2 py-1.5 text-right font-bold" inputMode="numeric" value={v == null ? '' : nf(v)} placeholder={ph}
      onChange={(e) => { const s = e.target.value.replace(/[^\d]/g, ''); on(s === '' ? null : Number(s)); }} />
  );
  return (
    <div className="flex flex-col gap-1.5">
      <div className="grid grid-cols-[92px_1fr_1fr_26px] gap-2 px-1 text-[10px] font-bold uppercase tracking-wider text-muted">
        <span>Mulai qty</span><span style={{ color: RE }}>Reseller</span><span style={{ color: RE }}>End user</span><span />
      </div>
      {rows.map((t, i) => (
        <div key={i} className="grid grid-cols-[92px_1fr_1fr_26px] items-start gap-2">
          <div>
            {i === 0
              ? <div className="input flex items-center justify-center bg-sunk px-2 py-1.5 text-xs text-muted" title="Tingkat terkecil, mulai dari qty 1">dari 1</div>
              : <input className="input num px-2 py-1.5 text-center font-bold" inputMode="numeric" value={t.q ? nf(t.q) : ''} placeholder="qty"
                  onChange={(e) => { const s = e.target.value.replace(/[^\d]/g, ''); setRow(i, { q: s === '' ? 0 : Number(s) }); }} />}
          </div>
          <div>{numIn(t.r, (n) => setRow(i, { r: n }))}<Laba harga={t.r} modal={modal} marginMin={marginMin} /></div>
          <div>{numIn(t.e, (n) => setRow(i, { e: n }))}<Laba harga={t.e} modal={modal} marginMin={marginMin} /></div>
          {i === 0 ? <span /> : <button type="button" className="mt-2 text-muted hover:text-bad" aria-label="Hapus tingkat" onClick={() => del(i)}><X size={15} /></button>}
        </div>
      ))}
      <button type="button" className="self-start text-xs font-bold text-brand" onClick={add}>+ tambah tingkat</button>
      <p className="text-[11px] text-muted">Tingkat terkecil berlaku dari qty 1. Isi "Mulai qty" tiap tingkat berikutnya (mis. 25, 100, 1000). Harga End user kosong → otomatis pakai Reseller.</p>
    </div>
  );
}

/** Tampilan/isian harga sesuai jenis harga produk. `modal` = modal per unit untuk menampilkan laba kotor. */
export function PriceGrid({ jenis, vals, before, onChange, tingkat, onTingkat, minQty = 26, idPrefix = 'price', sisi, modal, marginMin }: { jenis: JenisHarga; vals: Vals | PriceRow; before?: Vals | PriceRow | null; onChange?: (k: TierKey, v: number | null) => void; tingkat?: Tingkat[] | unknown; onTingkat?: (next: Tingkat[]) => void; minQty?: number; idPrefix?: string; sisi?: number } & Cost) {
  const V = vals as Vals, B = before as Vals | null | undefined;
  const cp = { vals: V, before: B, onChange, idPrefix, modal, marginMin };
  if (jenis === 'manual') return <p className="text-sm text-muted">Harga produk ini diisi CS saat transaksi.</p>;
  if (jenis === 'bertingkat') return <Ladder tiers={parseTingkat(tingkat)} onChange={onTingkat} modal={modal} marginMin={marginMin} />;
  if (jenis === 'tetap') {
    return (
      <div className="max-w-[360px]">
        <div className="mb-1 text-xs font-semibold text-muted">Satu harga per tipe konsumen</div>
        <div className="grid grid-cols-2 gap-3">
          {([['rb', 'Reseller'], ['eb', 'End user']] as [TierKey, string][]).map(([k, lbl]) => (
            <div key={k}><div className="mb-1 text-[11px] font-bold uppercase tracking-wider" style={{ color: 'rgb(120 100 220)' }}>{lbl}</div><Cell k={k} {...cp} /></div>
          ))}
        </div>
      </div>
    );
  }
  if (jenis === 'cutting') {
    return (
      <div className="overflow-x-auto">
        <table className="w-full min-w-[320px] border-collapse text-[13px]">
          <thead>
            <tr>
              <th className="w-[84px]" />
              {CUT_SIZES.map((s, i) => (
                <th key={s} className={`bg-brand px-2 py-1.5 text-center text-[11px] font-bold uppercase tracking-wider text-white ${i === 0 ? 'rounded-tl-lg' : ''} ${i === CUT_SIZES.length - 1 ? 'rounded-tr-lg' : ''}`}>{s}</th>
              ))}
            </tr>
          </thead>
          <tbody>
            {([['r', CUT_KEYS_R], ['e', CUT_KEYS_E]] as ['r' | 'e', TierKey[]][]).map(([t, keys]) => (
              <tr key={t}>
                <td className="border border-line py-2 pl-2 pr-1 font-semibold" style={{ color: 'rgb(120 100 220)' }}>{t === 'r' ? 'Reseller' : 'End user'}</td>
                {keys.map((k) => (
                  <td key={k} className="border border-line px-1.5 py-1.5 align-top"><Cell k={k} {...cp} /></td>
                ))}
              </tr>
            ))}
          </tbody>
        </table>
      </div>
    );
  }
  return (
    <div className="overflow-x-auto">
      {sisi != null && modal == null && <div className="mb-1.5 text-xs text-muted">Harga per lembar untuk cetak <b className="text-ink">{Number(sisi) === 2 ? '2 sisi (BB)' : '1 sisi'}</b>.</div>}
      <table className="w-full min-w-[300px] border-collapse text-[13px]">
        <thead>
          <tr>
            <th className="w-[84px]" />
            {COLS.map((c, i) => (
              <th key={c.key} className={`px-2 py-1.5 text-center text-[11px] font-bold uppercase tracking-wider text-white ${i === 0 ? 'rounded-tl-lg' : 'rounded-tr-lg'}`} style={{ background: c.head }}>
                {c.label} {c.sub(minQty)}
              </th>
            ))}
          </tr>
        </thead>
        <tbody>
          {(['r', 'e'] as const).map((t) => (
            <tr key={t}>
              <td className="border border-line py-2 pl-2 pr-1 font-semibold">{t === 'r' ? 'Reseller' : 'End user'}</td>
              {COLS.map((c) => {
                const k = (t === 'r' ? c.key : c.e) as TierKey;
                return <td key={k} className="border border-line px-1.5 py-1.5 align-top" style={{ background: c.bg }}><Cell k={k} {...cp} /></td>;
              })}
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}

/** Ringkasan satu baris untuk tabel produk. */
export function priceSummary(jenis: JenisHarga, h?: PriceRow | null) {
  if (jenis === 'manual') return 'Manual';
  if (!h) return '';
  if (jenis === 'tetap') return `R ${nf(h.rb)} · E ${nf(h.eb ?? h.rb)}`;
  if (jenis === 'bertingkat') {
    const t = parseTingkat(h.tingkat);
    if (!t.length) return '';
    const first = t[0], last = t[t.length - 1];
    return `${t.length} tingkat · R ${nf(first.r)}${t.length > 1 ? `→${nf(last.r)}` : ''}`;
  }
  if (jenis === 'cutting') return `R ${CUT_KEYS_R.map((k) => nf(h[k])).join('/')} · E ${CUT_KEYS_E.map((k, i) => nf(h[k] ?? h[CUT_KEYS_R[i]])).join('/')}`;
  return `R ${nf(h.rb)} · E ${nf(h.eb ?? h.rb)}`;
}
