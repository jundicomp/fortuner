import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { ChevronLeft, ChevronRight, Download, Gauge, Save } from 'lucide-react';
import { useEffect, useMemo, useState } from 'react';
import type { ColumnDef } from '@tanstack/react-table';
import { DataTable } from '@/components/table/DataTable';
import { DateRangeFilter, periodeLabel, rangeFor, type DateRange } from '@/components/table/DateRangeFilter';
import { exportXlsx } from '@/components/table/exportXlsx';
import { ErrorBox, Field, PageHeader } from '@/components/ui/Field';
import { useToast } from '@/components/ui/Toast';
import { api } from '@/lib/api';
import { useAuth } from '@/auth/AuthContext';
import { addDays, nf, tgl, ymd } from '@/lib/format';

interface Rencana { mesin_id: string; mesin_nama: string; antrian: number; proses: number; selesai: number; total: number }
interface CRow {
  id: string; tanggal: string; mesin_id: string; mesin_nama: string; counter_awal: number | null; counter_akhir: number | null;
  klik_mesin: number | null; klik_selesai: number; reject: number; selisih: number | null; keterangan: string; awal_saran: number | null;
}
interface CList { machines: { id: string; nama: string; aktif: boolean }[]; rencana: Rencana[]; rows: CRow[]; last_akhir: Record<string, number | null> }
const numIn = (s: string) => (s === '' ? null : Number(String(s).replace(/[^\d]/g, '')));

/**
 * Mesin & Operator. Dua sisi dibandingkan:
 *  - RENCANA: klik semua nota (antrian/proses/selesai) — "kalau semua jalan".
 *  - REALISASI: klik yang BENAR dicetak = item 'selesai' (dihitung pada tanggal selesai), reject dari Kesalahan Cetak,
 *    dibanding counter fisik mesin. Selisih = klik mesin − klik selesai − reject = KPI kedisiplinan pindah status.
 */
export function MesinPage() {
  const { can } = useAuth();
  const [tanggal, setTanggal] = useState(ymd());
  const [range, setRange] = useState<DateRange>(rangeFor('30_hari'));
  const day = useQuery({ queryKey: ['counter', tanggal], queryFn: () => api<CList>('counter.list', { from: tanggal, to: tanggal }) });
  const hist = useQuery({ queryKey: ['counter', 'range', range.from, range.to], queryFn: () => api<CList>('counter.list', { from: range.from || '2000-01-01', to: range.to || ymd() }) });
  const machines = (day.data?.machines || []).filter((m) => m.aktif);
  const mName = Object.fromEntries((hist.data?.machines || day.data?.machines || []).map((m) => [m.id, m.nama]));
  const canEdit = can('mesin', 'tambah') || can('mesin', 'ubah');
  const canExport = can('mesin', 'ekspor') || can('mesin', 'lihat');

  const rencana = hist.data?.rencana || [];
  const planTot = useMemo(() => rencana.reduce((a, r) => ({ antrian: a.antrian + r.antrian, proses: a.proses + r.proses, selesai: a.selesai + r.selesai, total: a.total + r.total }), { antrian: 0, proses: 0, selesai: 0, total: 0 }), [rencana]);
  const pct = (sel: number, tot: number) => (tot ? Math.round((sel / tot) * 100) : 0);

  const shiftDay = (d: number) => setTanggal((t) => { const n = addDays(t, d); return n > ymd() ? ymd() : n; });
  const canRange = !!(range.from && range.to);
  const shiftRange = (dir: number) => {
    if (!canRange) return;
    const len = Math.round((Date.parse(range.to) - Date.parse(range.from)) / 86400000) + 1 || 1;
    setRange({ preset: 'custom', from: addDays(range.from, dir * len), to: addDays(range.to, dir * len) });
  };

  const exportRencana = () => {
    const rows = rencana.map((r) => ({ Mesin: r.mesin_nama, 'Antrian (klik)': r.antrian, 'Proses (klik)': r.proses, 'Selesai (klik)': r.selesai, 'Total rencana': r.total, '% selesai': `${pct(r.selesai, r.total)}%` }));
    exportXlsx(rows, `Rencana_klik_${range.from || 'awal'}_sd_${range.to || ymd()}.xlsx`, 'Rencana', {
      title: 'Rencana klik (kalau semua jalan)', subtitle: periodeLabel(range.from, range.to),
      totals: { Mesin: `Total (${rencana.length})`, 'Antrian (klik)': planTot.antrian, 'Proses (klik)': planTot.proses, 'Selesai (klik)': planTot.selesai, 'Total rencana': planTot.total, '% selesai': `${pct(planTot.selesai, planTot.total)}%` },
    });
  };

  const cols: ColumnDef<CRow, any>[] = [
    { accessorKey: 'tanggal', header: 'Tanggal', cell: (c) => <span className="num whitespace-nowrap">{tgl(c.getValue())}</span> },
    { id: 'mesin', accessorFn: (r) => mName[r.mesin_id] || r.mesin_nama || '', header: 'Mesin', meta: { filter: 'select' }, cell: (c) => <span className="font-semibold">{c.getValue()}</span> },
    { accessorKey: 'counter_awal', header: 'Masuk', meta: { align: 'right' }, cell: (c) => nf(c.getValue()) },
    { accessorKey: 'counter_akhir', header: 'Tutup', meta: { align: 'right' }, cell: (c) => nf(c.getValue()) },
    { accessorKey: 'klik_mesin', header: 'Klik mesin', meta: { align: 'right', total: true }, cell: (c) => <b>{nf(c.getValue())}</b> },
    { accessorKey: 'klik_selesai', header: 'Klik selesai', meta: { align: 'right', total: true }, cell: (c) => nf(c.getValue()) },
    { accessorKey: 'reject', header: 'Reject', meta: { align: 'right', total: true }, cell: (c) => nf(c.getValue()) },
    { accessorKey: 'selisih', header: 'Selisih', meta: { align: 'right', total: true }, cell: (c) => <Selisih v={c.getValue()} /> },
    { accessorKey: 'keterangan', header: 'Keterangan', meta: { hideOnCard: true } },
  ];

  return (
    <>
      <PageHeader title="Mesin & Operator" desc="Isi counter masuk & tutup tiap mesin. Klik yang dihitung = pekerjaan yang sudah ditandai Selesai (pada tanggal selesainya); reject otomatis dari menu Kesalahan Cetak. Selisih menunjukkan cetakan yang belum ditandai atau tak tertagih."
        actions={
          <div className="flex items-center gap-1">
            <button className="btn btn-sm px-2" onClick={() => shiftDay(-1)} aria-label="Hari sebelumnya"><ChevronLeft size={16} /></button>
            <input id="mesin-tanggal" type="date" className="input w-auto" value={tanggal} max={ymd()} onChange={(e) => e.target.value && setTanggal(e.target.value)} />
            <button className="btn btn-sm px-2" onClick={() => shiftDay(1)} disabled={tanggal >= ymd()} aria-label="Hari berikutnya"><ChevronRight size={16} /></button>
          </div>
        } />
      <ErrorBox error={day.error} />
      {day.isLoading && <div className="card p-6 text-sm text-muted">Memuat…</div>}
      {!day.isLoading && !machines.length && <div className="card p-6 text-sm text-muted">Belum ada mesin yang memakai counter. Aktifkan "Catat counter klik harian" di Master Data → Mesin.</div>}
      <div className="grid grid-cols-1 gap-4 lg:grid-cols-2 2xl:grid-cols-3">
        {machines.map((m) => (
          <CounterCard key={`${m.id}-${tanggal}`} tanggal={tanggal} mesin={m} row={day.data?.rows.find((r) => r.mesin_id === m.id)} lastAkhir={day.data?.last_akhir[m.id] ?? null} canEdit={canEdit} />
        ))}
      </div>

      {/* filter periode untuk kedua tabel */}
      <div className="mb-3 mt-9 flex flex-wrap items-center gap-2">
        <h2 className="text-base font-bold">Perbandingan periode</h2>
        <div className="ml-auto flex items-center gap-1">
          <button className="btn btn-sm px-2" onClick={() => shiftRange(-1)} disabled={!canRange} aria-label="Periode sebelumnya"><ChevronLeft size={16} /></button>
          <DateRangeFilter value={range} onChange={setRange} id="mesin-range" />
          <button className="btn btn-sm px-2" onClick={() => shiftRange(1)} disabled={!canRange} aria-label="Periode berikutnya"><ChevronRight size={16} /></button>
        </div>
      </div>

      {/* TABEL 1: RENCANA */}
      <div className="mb-2 flex items-center gap-2">
        <span className="rounded-full bg-brand/15 px-2 py-0.5 text-[11px] font-bold uppercase tracking-wider text-brand">Rencana</span>
        <span className="text-sm font-bold">Target klik — kalau semua jalan</span>
        {canExport && <button className="btn btn-excel btn-sm ml-auto" onClick={exportRencana} disabled={!rencana.length}><Download size={14} />Excel</button>}
      </div>
      <div className="mb-3 grid grid-cols-2 gap-2.5 sm:grid-cols-3 lg:grid-cols-5">
        <Stat v={nf(planTot.total)} l="Target klik (semua nota)" c="text-brand" />
        <Stat v={nf(planTot.selesai)} l="Sudah selesai" c="text-ok" />
        <Stat v={nf(planTot.proses)} l="Sedang proses" c="text-warn" />
        <Stat v={nf(planTot.antrian)} l="Masih antrian" />
        <Stat v={`${pct(planTot.selesai, planTot.total)}%`} l="Progres penyelesaian" />
      </div>
      <div className="card mb-8 overflow-x-auto">
        <table className="tbl w-full border-collapse text-[13px]">
          <thead><tr>
            {['Mesin', 'Antrian (klik)', 'Proses (klik)', 'Selesai (klik)', 'Total rencana', '% selesai'].map((h, i) => (
              <th key={h} className={`whitespace-nowrap px-3 py-2.5 text-[11px] font-bold uppercase tracking-wider ${i === 0 ? 'text-left' : 'text-right'}`}>{h}</th>
            ))}
          </tr></thead>
          <tbody>
            {hist.isLoading && <tr><td colSpan={6} className="px-3 py-8 text-center text-muted">Memuat…</td></tr>}
            {!hist.isLoading && !rencana.length && <tr><td colSpan={6} className="px-3 py-8 text-center text-muted">Belum ada rencana di periode ini.</td></tr>}
            {rencana.map((r) => (
              <tr key={r.mesin_id} className="border-t border-line">
                <td className="px-3 py-2.5 font-semibold">{r.mesin_nama}</td>
                <td className="num px-3 py-2.5 text-right text-muted">{nf(r.antrian)}</td>
                <td className="num px-3 py-2.5 text-right text-warn">{nf(r.proses)}</td>
                <td className="num px-3 py-2.5 text-right text-ok">{nf(r.selesai)}</td>
                <td className="num px-3 py-2.5 text-right font-bold">{nf(r.total)}</td>
                <td className="px-3 py-2.5 text-right">
                  <div className="flex items-center justify-end gap-2"><span className="num font-bold">{pct(r.selesai, r.total)}%</span>
                    <span className="relative h-1.5 w-16 overflow-hidden rounded-full bg-sunk"><i className="absolute inset-y-0 left-0 rounded-full bg-ok" style={{ width: `${pct(r.selesai, r.total)}%` }} /></span>
                  </div>
                </td>
              </tr>
            ))}
          </tbody>
          {rencana.length > 0 && (
            <tfoot><tr className="border-t-2 border-ink/80 bg-sunk/60 font-bold">
              <td className="px-3 py-2.5">Total ({rencana.length})</td>
              <td className="num px-3 py-2.5 text-right">{nf(planTot.antrian)}</td>
              <td className="num px-3 py-2.5 text-right">{nf(planTot.proses)}</td>
              <td className="num px-3 py-2.5 text-right">{nf(planTot.selesai)}</td>
              <td className="num px-3 py-2.5 text-right">{nf(planTot.total)}</td>
              <td className="num px-3 py-2.5 text-right">{pct(planTot.selesai, planTot.total)}%</td>
            </tr></tfoot>
          )}
        </table>
      </div>

      {/* TABEL 2: REALISASI */}
      <div className="mb-2 flex items-center gap-2">
        <span className="rounded-full bg-ok/15 px-2 py-0.5 text-[11px] font-bold uppercase tracking-wider text-ok">Realisasi</span>
        <span className="text-sm font-bold">Counter mesin — yang benar dicetak</span>
      </div>
      <p className="mb-3 text-xs text-muted">Klik selesai &amp; Reject otomatis; operator cukup isi Masuk &amp; Tutup di kartu atas. <b className="text-ink">Selisih = Klik mesin − Klik selesai − Reject.</b> Selisih &gt; 0 = ada yang dicetak tapi belum ditandai Selesai, atau tak tercatat.</p>
      <DataTable<CRow> data={hist.data?.rows || []} loading={hist.isLoading} columns={cols} title="Counter_mesin" storageKey="mesin-history"
        initialSort={[{ id: 'tanggal', desc: true }]} canExport={canExport} exportTitle="Realisasi counter mesin" exportSubtitle={periodeLabel(range.from, range.to)}
        emptyText="Belum ada data counter di periode ini." cardTitle={(r) => <span className="flex justify-between"><span>{mName[r.mesin_id] || r.mesin_nama}</span><span className="num text-sm text-muted">{tgl(r.tanggal)}</span></span>} />
    </>
  );
}

function Stat({ v, l, c }: { v: React.ReactNode; l: string; c?: string }) {
  return (
    <div className="card px-3.5 py-2.5">
      <div className={`text-xl font-extrabold leading-none ${c || ''}`}>{v}</div>
      <div className="mt-1 text-[11px] font-semibold leading-tight text-muted">{l}</div>
    </div>
  );
}

function Selisih({ v }: { v: number | null }) {
  if (v == null) return <span className="text-muted/60">–</span>;
  if (v === 0) return <span className="pill pill-ok">Cocok</span>;
  return <span className={`num font-bold ${Math.abs(v) > 20 ? 'text-bad' : 'text-warn'}`}>{v > 0 ? '+' : ''}{nf(v)}</span>;
}

function CounterCard({ tanggal, mesin, row, lastAkhir, canEdit }: { tanggal: string; mesin: { id: string; nama: string }; row?: CRow; lastAkhir: number | null; canEdit: boolean }) {
  const qc = useQueryClient();
  const toast = useToast();
  const init = () => ({
    counter_awal: row?.counter_awal != null ? String(row.counter_awal) : row?.awal_saran != null ? String(row.awal_saran) : lastAkhir != null && tanggal === ymd() ? String(lastAkhir) : '',
    counter_akhir: row?.counter_akhir != null ? String(row.counter_akhir) : '',
    keterangan: row?.keterangan || '',
  });
  const [f, setF] = useState(init);
  useEffect(() => setF(init()), [row?.id, row?.counter_akhir]); // eslint-disable-line react-hooks/exhaustive-deps
  const save = useMutation({
    mutationFn: () => api('counter.save', { row: { tanggal, mesin_id: mesin.id, counter_awal: numIn(f.counter_awal), counter_akhir: numIn(f.counter_akhir), keterangan: f.keterangan } }),
    onSuccess: () => { qc.invalidateQueries({ queryKey: ['counter'] }); toast(`Counter ${mesin.nama} disimpan`); },
  });
  const awal = numIn(f.counter_awal), akhir = numIn(f.counter_akhir);
  const klikMesin = awal != null && akhir != null ? akhir - awal : null;
  const klikSelesai = row?.klik_selesai || 0;
  const reject = row?.reject || 0;
  const selisih = klikMesin == null ? null : klikMesin - klikSelesai - reject;
  const id = (k: string) => `cnt-${mesin.id}-${k}`;
  const inp = (k: 'counter_awal' | 'counter_akhir', label: string, hint?: string) => (
    <Field label={label} hint={hint}>
      <input id={id(k)} className="input num text-right" inputMode="numeric" disabled={!canEdit} value={f[k] ? nf(Number(f[k].replace(/\D/g, ''))) : ''} onChange={(e) => setF({ ...f, [k]: e.target.value.replace(/\D/g, '') })} />
    </Field>
  );

  return (
    <section className="card flex flex-col gap-4 p-4">
      <div className="flex items-center gap-3">
        <div className="flex h-9 w-9 items-center justify-center rounded-lg bg-brand/10 text-brand"><Gauge size={18} /></div>
        <div className="min-w-0 flex-1"><div className="font-bold">{mesin.nama}</div><div className="text-xs text-muted">{row?.id ? 'Sudah diisi' : 'Belum diisi'} · {tgl(tanggal)}</div></div>
        <Selisih v={selisih} />
      </div>
      <div className="grid grid-cols-2 gap-3">
        {inp('counter_awal', 'Counter masuk', lastAkhir != null && !row?.id ? `Tutup terakhir ${nf(lastAkhir)}` : undefined)}
        {inp('counter_akhir', 'Counter tutup')}
      </div>
      <dl className="grid grid-cols-2 gap-x-4 gap-y-1 rounded-lg bg-sunk px-3 py-2 text-sm sm:grid-cols-4">
        <div><dt className="text-xs text-muted">Klik mesin</dt><dd className="num font-bold">{nf(klikMesin)}</dd></div>
        <div><dt className="text-xs text-muted">Klik selesai</dt><dd className="num font-bold">{nf(klikSelesai)}</dd></div>
        <div><dt className="text-xs text-muted">Reject</dt><dd className="num font-bold">{nf(reject)}</dd></div>
        <div><dt className="text-xs text-muted">Selisih</dt><dd className="num font-bold"><Selisih v={selisih} /></dd></div>
      </dl>
      <Field label="Keterangan"><input id={id('keterangan')} className="input" disabled={!canEdit} value={f.keterangan} onChange={(e) => setF({ ...f, keterangan: e.target.value })} placeholder="mis. kalibrasi warna, kertas macet" /></Field>
      <ErrorBox error={save.error} />
      {canEdit && <button className="btn btn-primary self-end" disabled={save.isPending} onClick={() => save.mutate()}><Save size={15} />Simpan</button>}
    </section>
  );
}
