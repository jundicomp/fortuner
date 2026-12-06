import { useQuery } from '@tanstack/react-query';
import { useState } from 'react';
import type { ColumnDef } from '@tanstack/react-table';
import { DataTable } from '@/components/table/DataTable';
import { DateRangeFilter, periodeLabel, rangeFor, type DateRange } from '@/components/table/DateRangeFilter';
import { api } from '@/lib/api';
import { useAuth } from '@/auth/AuthContext';
import { nf, rp, tgl, tglJam } from '@/lib/format';

interface HistoriRow {
  id: string; nomor: string; tanggal: string; waktu: string; kasir_id: string; kasir_nama: string;
  nominal: number; tujuan: string; status: string; status_label: string;
  diputus_oleh: string; diputus_at: string; catatan: string; catatan_owner: string; debet: number; kredit: number;
}
interface HistoriData { semua: boolean; me: string; rows: HistoriRow[]; menunggu: number; disetujui: number; ditolak: number; total: number }

const PILL: Record<string, string> = { menunggu: 'pill-warn', diterima: 'pill-ok', ditolak: 'pill-bad', dibatalkan: 'pill-mute' };

function Tile({ label, value, sub, tint, tone = '' }: { label: string; value: string; sub?: string; tint: string; tone?: string }) {
  return (
    <section className={`card tint tint-${tint} p-4`}>
      <div className="text-[11px] font-bold uppercase tracking-wider text-muted">{label}</div>
      <div className={`num mt-1 text-xl font-extrabold ${tone}`}>{value}</div>
      {sub && <div className="mt-0.5 text-[11px] text-muted">{sub}</div>}
    </section>
  );
}

/**
 * Histori setoran kasir. Owner/keuangan melihat semua kasir; tiap kasir hanya melihat miliknya sendiri,
 * lengkap dengan kolom Debet (uang kembali ke laci) & Kredit (uang disetor keluar laci).
 */
export function HistoriSetoranTab() {
  const { can } = useAuth();
  const [range, setRange] = useState<DateRange>(() => rangeFor('semua'));
  const q = useQuery({ queryKey: ['setoran-histori', range.from, range.to], queryFn: () => api<HistoriData>('setoran.histori', { from: range.from, to: range.to }) });
  const d = q.data;
  const semua = !!d?.semua;
  const rows = d?.rows || [];
  const nMenunggu = rows.filter((r) => r.status === 'menunggu').length;
  const nDisetujui = rows.filter((r) => r.status === 'diterima').length;
  const nTolak = rows.filter((r) => r.status === 'ditolak' || r.status === 'dibatalkan').length;

  const tglCol: ColumnDef<HistoriRow, any> = { accessorKey: 'tanggal', header: 'Tanggal setor', cell: (c) => <span className="num whitespace-nowrap">{tgl(c.getValue())}<span className="block text-[11px] text-muted">{tglJam(c.row.original.waktu).slice(-5)}</span></span> };
  const nomorCol: ColumnDef<HistoriRow, any> = { accessorKey: 'nomor', header: 'No.', meta: { hideOnCard: true }, cell: (c) => <span className="num text-xs text-muted">{c.getValue()}</span> };
  const tujuanCol: ColumnDef<HistoriRow, any> = { accessorKey: 'tujuan', header: 'Tujuan', cell: (c) => <span className="inline-flex items-center gap-1.5 text-xs"><span className="h-1.5 w-1.5 rounded-full bg-ok" />{c.getValue()}</span> };
  const statusCol: ColumnDef<HistoriRow, any> = { accessorKey: 'status', header: 'Status', meta: { filter: 'select', filterLabel: (v: unknown) => ({ menunggu: 'Menunggu', diterima: 'Disetujui', ditolak: 'Ditolak', dibatalkan: 'Dibatalkan' } as Record<string, string>)[String(v)] || String(v) }, cell: (c) => <span className={`pill ${PILL[String(c.getValue())]}`}>{c.row.original.status_label}</span> };
  const diputusCol: ColumnDef<HistoriRow, any> = { id: 'putusan', accessorFn: (r) => r.diputus_oleh, header: 'Diputuskan', meta: { hideOnCard: true }, cell: (c) => c.row.original.status === 'menunggu' ? <span className="text-xs text-muted">–</span>
    : <span className="text-xs">{c.row.original.diputus_oleh || '—'}{c.row.original.diputus_at && <span className="block text-muted">{tglJam(c.row.original.diputus_at)}</span>}</span> };
  const catatanCol: ColumnDef<HistoriRow, any> = { accessorKey: 'catatan', header: 'Catatan', cell: (c) => <span className="text-xs">{c.getValue() || <span className="text-muted">—</span>}{c.row.original.catatan_owner && <span className="block text-muted">owner: “{c.row.original.catatan_owner}”</span>}</span> };

  const cols: ColumnDef<HistoriRow, any>[] = semua
    ? [
        nomorCol, tglCol,
        { accessorKey: 'kasir_nama', header: 'Kasir', meta: { filter: 'select' }, cell: (c) => <b>{c.getValue()}</b> },
        { accessorKey: 'nominal', header: 'Nominal', meta: { align: 'right', money: true, total: true }, cell: (c) => <b className="num">{nf(c.getValue())}</b> },
        tujuanCol, statusCol, diputusCol, catatanCol,
      ]
    : [
        nomorCol, tglCol, tujuanCol, statusCol,
        { accessorKey: 'debet', header: 'Debet (kembali)', meta: { align: 'right', money: true, total: true }, cell: (c) => (c.getValue() ? <span className="num text-ok">{nf(c.getValue())}</span> : <span className="text-muted/50">—</span>) },
        { accessorKey: 'kredit', header: 'Kredit (disetor)', meta: { align: 'right', money: true, total: true }, cell: (c) => (c.getValue() ? <span className="num text-bad">{nf(c.getValue())}</span> : <span className="text-muted/50">—</span>) },
        catatanCol,
      ];

  return (
    <div className="flex flex-col gap-4">
      <div className="grid grid-cols-2 gap-3 lg:grid-cols-4">
        <Tile tint="orange" label="Menunggu (amplop)" value={rp(d?.menunggu || 0)} sub={`${nMenunggu} setoran · belum masuk kas owner`} tone="text-amber-600 dark:text-amber-400" />
        <Tile tint="green" label="Disetujui (periode)" value={rp(d?.disetujui || 0)} sub={`${nDisetujui} setoran diterima`} tone="text-ok" />
        <Tile tint="purple" label="Ditolak / batal" value={rp(d?.ditolak || 0)} sub={`${nTolak} setoran`} />
        <Tile tint="blue" label="Total setor (periode)" value={rp(d?.total || 0)} sub={`${rows.length} setoran`} />
      </div>
      <DataTable<HistoriRow> data={rows} loading={q.isLoading} columns={cols} title="Histori_setoran" storageKey={semua ? 'setoran-histori-owner' : 'setoran-histori-kasir'}
        initialSort={[{ id: 'tanggal', desc: true }]} canExport={can('kas', 'ekspor')} exportSubtitle={periodeLabel(range.from, range.to)}
        searchPlaceholder="Cari kasir, catatan…" emptyText="Belum ada setoran pada periode ini."
        toolbar={<DateRangeFilter value={range} onChange={setRange} id="sh-range" />}
        cardTitle={(r) => <span className="flex justify-between gap-2"><span>{(semua ? r.kasir_nama + ' · ' : '') + r.status_label}</span><span className="num">{rp(r.nominal)}</span></span>} />
      <p className="text-[11px] text-muted">
        {semua
          ? 'Menampilkan setoran semua kasir. Kolom Tujuan = ke mana uang masuk saat disetujui (saat ini Kas owner). Status Menunggu = masih di amplop, belum menambah kas owner.'
          : 'Kredit = uang keluar dari laci Anda untuk disetor. Debet = uang kembali ke laci karena setoran ditolak/dibatalkan. Selama Menunggu, saldo laci sudah berkurang namun kas owner belum bertambah sampai disetujui.'}
      </p>
    </div>
  );
}
