import { useQuery } from '@tanstack/react-query';
import { ChevronRight, Download } from 'lucide-react';
import { useState } from 'react';
import { LineChart, type LineSeries } from '@/components/LineChart';
import { DateRangeFilter, rangeFor, periodeLabel, type DateRange } from '@/components/table/DateRangeFilter';
import { Modal } from '@/components/ui/Modal';
import { ErrorBox, PageHeader } from '@/components/ui/Field';
import { NotaStrukModal } from '@/components/NotaStrukModal';
import { exportXlsx } from '@/components/table/exportXlsx';
import { api } from '@/lib/api';
import { nf, tgl, tglJam } from '@/lib/format';

const PALETTE = ['#f59e0b', '#60a5fa', '#34d399', '#a78bfa', '#f472b6', '#f87171', '#2dd4bf', '#fbbf24'];
const lblShort = (k: string) => { const [, m, d] = k.split('-'); return `${+d}/${+m}`; };

interface Row { id: string; nama: string; series: number[] }
interface FoRow extends Row { nota: number; file: number; klik: number; omzet: number; rata: number }
interface KasirRow extends Row { transaksi: number; nota: number; tunai: number; transfer: number; total: number }
interface OpRow extends Row { item: number; klik: number; hari: number; rata: number }
interface TeamRes { from: string; to: string; days: string[]; fo: FoRow[]; kasir: KasirRow[]; operator: OpRow[] }

type Tab = 'fo' | 'kasir' | 'operator';
const TABS: { key: Tab; label: string }[] = [{ key: 'fo', label: 'FO' }, { key: 'kasir', label: 'Kasir' }, { key: 'operator', label: 'Operator' }];

export function KinerjaTeamPage() {
  const [range, setRange] = useState<DateRange>(() => rangeFor('bulan_ini'));
  const [tab, setTab] = useState<Tab>('fo');
  const from = range.from, to = range.to;
  const q = useQuery({ queryKey: ['report', 'team', from, to], queryFn: () => api<TeamRes>('report.team', { from, to }) });
  const d = q.data;

  return (
    <div className="space-y-4">
      <PageHeader title="Kinerja Team" desc="Kinerja tiap peran (FO, Kasir, Operator) pada rentang tanggal yang dipilih — lengkap dengan tren harian dan rincian pekerjaan." />
      <div className="flex flex-wrap items-center gap-2">
        <DateRangeFilter id="kinerja" value={range} onChange={(r) => setRange(r.preset === 'semua' ? rangeFor('bulan_ini') : r)} />
        <span className="text-xs text-muted">{periodeLabel(from, to)}</span>
      </div>

      <div className="flex gap-1 overflow-x-auto border-b border-line">
        {TABS.map((t) => {
          const n = d ? d[t.key].length : 0;
          return (
            <button key={t.key} onClick={() => setTab(t.key)} className={`-mb-px flex items-center gap-2 whitespace-nowrap border-b-2 px-4 py-2.5 text-sm font-bold ${tab === t.key ? 'border-brand text-brand' : 'border-transparent text-muted hover:text-ink'}`}>
              {t.label}{d && <span className={`rounded-full px-2 py-0.5 text-[10px] font-extrabold ${tab === t.key ? 'bg-brand/20 text-brand' : 'bg-sunk text-muted'}`}>{n}</span>}
            </button>
          );
        })}
      </div>

      {q.isError && <ErrorBox error={q.error as Error} />}
      {q.isLoading || !d ? <p className="py-10 text-center text-sm text-muted">Memuat…</p> : (
        <>
          {tab === 'fo' && <FoTab rows={d.fo} days={d.days} from={from} to={to} />}
          {tab === 'kasir' && <KasirTab rows={d.kasir} days={d.days} from={from} to={to} />}
          {tab === 'operator' && <OperatorTab rows={d.operator} days={d.days} from={from} to={to} />}
        </>
      )}
    </div>
  );
}

/** Grafik garis harian: satu garis per user (maks 8 teratas agar terbaca). */
function TeamChart({ rows, days, title, unit }: { rows: Row[]; days: string[]; title: string; unit: 'rp' | 'num' }) {
  const top = rows.slice(0, 8);
  if (!top.length || days.length < 2) return null;
  const data = days.map((k, i) => { const o: Record<string, number | string> = { k }; top.forEach((r) => { o[r.id] = r.series[i] || 0; }); return o; });
  const series: LineSeries[] = top.map((r, i) => ({ key: r.id, label: r.nama, color: PALETTE[i % PALETTE.length] }));
  return (
    <div className="rounded-xl border border-line bg-surface p-4">
      <div className="mb-1 text-sm font-bold">{title}</div>
      <div className="mb-2 text-[11px] text-muted">Per hari{rows.length > 8 ? ` · menampilkan 8 teratas dari ${rows.length}` : ''}{unit === 'rp' ? ' · dalam Rupiah' : ''}</div>
      <LineChart data={data} xKey="k" series={series} xLabel={lblShort} xLabelLong={tgl} height={240} ariaLabel={title} />
    </div>
  );
}

function Legend({ items }: { items: [string, string][] }) {
  return (
    <div className="rounded-xl border border-dashed border-line bg-surface p-3 text-[12px] leading-relaxed text-muted">
      <b className="text-ink">Keterangan kolom:</b>{' '}
      {items.map(([k, v], i) => (<span key={k}>{i > 0 && ' · '}<b className="text-ink">{k}</b>: {v}</span>))}
    </div>
  );
}

const Th = ({ children, right }: { children: React.ReactNode; right?: boolean }) => <th className={`bg-[rgb(21_86_60)] px-3 py-2.5 text-[10.5px] font-extrabold uppercase tracking-wider text-white ${right ? 'text-right' : 'text-left'}`}>{children}</th>;
const Bar = ({ v, max }: { v: number; max: number }) => (
  <span className="inline-flex items-center justify-end gap-2"><span className="inline-block h-1.5 rounded bg-brand" style={{ width: `${max ? Math.max(3, (v / max) * 56) : 0}px` }} /><span className="text-muted">{max ? ((v / max) * 100).toFixed(1) : '0'}%</span></span>
);

/* ---------------- FO ---------------- */
function FoTab({ rows, days, from, to }: { rows: FoRow[]; days: string[]; from: string; to: string }) {
  const [file, setFile] = useState<FoRow | null>(null);
  const tot = rows.reduce((a, r) => ({ nota: a.nota + r.nota, file: a.file + r.file, klik: a.klik + r.klik, omzet: a.omzet + r.omzet }), { nota: 0, file: 0, klik: 0, omzet: 0 });
  const ekspor = () => exportXlsx(rows.map((r) => ({ FO: r.nama, Nota: r.nota, File: r.file, Klik: r.klik, Omzet: r.omzet, 'Rata²/nota': r.rata })),
    `KinerjaFO_${from}_${to}.xlsx`, 'Kinerja FO', { title: 'Kinerja FO', subtitle: periodeLabel(from, to), money: ['Omzet', 'Rata²/nota'], totals: { FO: 'Total', Nota: tot.nota, File: tot.file, Klik: tot.klik, Omzet: tot.omzet } });
  return (
    <div className="space-y-3">
      <TeamChart rows={rows} days={days} title="Tren omzet harian per FO" unit="rp" />
      <div className="flex justify-end"><button className="btn btn-sm" disabled={!rows.length} onClick={ekspor}><Download size={15} />Export Excel</button></div>
      <div className="overflow-x-auto rounded-xl border border-line">
        <table className="w-full min-w-[640px] text-[13px]">
          <thead><tr><Th>FO</Th><Th right>Nota</Th><Th right>File</Th><Th right>Klik</Th><Th right>Omzet</Th><Th right>Rata²/nota</Th><Th right>Porsi</Th></tr></thead>
          <tbody>
            {rows.map((r) => (
              <tr key={r.id} className="border-t border-line hover:bg-sunk/40">
                <td className="px-3 py-2.5 font-bold">{r.nama}</td>
                <td className="px-3 py-2.5 text-right num">{nf(r.nota)}</td>
                <td className="px-3 py-2.5 text-right">{r.file ? <button className="num inline-flex items-center gap-0.5 font-bold text-brand hover:underline" onClick={() => setFile(r)}>{nf(r.file)}<ChevronRight size={13} /></button> : <span className="num text-muted">0</span>}</td>
                <td className="px-3 py-2.5 text-right num">{nf(r.klik)}</td>
                <td className="px-3 py-2.5 text-right num font-bold">{nf(r.omzet)}</td>
                <td className="px-3 py-2.5 text-right num text-muted">{nf(r.rata)}</td>
                <td className="px-3 py-2.5 text-right"><Bar v={r.omzet} max={tot.omzet} /></td>
              </tr>
            ))}
            {!rows.length && <tr><td colSpan={7} className="px-3 py-6 text-center text-muted">Belum ada aktivitas FO di periode ini.</td></tr>}
          </tbody>
          {rows.length > 0 && <tfoot><tr className="border-t-2 border-line bg-sunk/30 font-extrabold"><td className="px-3 py-2.5">Total ({rows.length})</td><td className="px-3 py-2.5 text-right num">{nf(tot.nota)}</td><td className="px-3 py-2.5 text-right num">{nf(tot.file)}</td><td className="px-3 py-2.5 text-right num">{nf(tot.klik)}</td><td className="px-3 py-2.5 text-right num">{nf(tot.omzet)}</td><td /><td /></tr></tfoot>}
        </table>
      </div>
      <Legend items={[['Nota', 'jumlah nota/SPK yang dibuat'], ['File', 'jumlah item dalam nota (klik untuk rincian & struk)'], ['Klik', 'total klik mesin dari semua item'], ['Omzet', 'nilai nota'], ['Rata²/nota', 'omzet dibagi jumlah nota'], ['Porsi', 'kontribusi omzet terhadap total tim']]} />
      {file && <FoFileModal row={file} from={from} to={to} onClose={() => setFile(null)} />}
    </div>
  );
}

/* ---------------- Kasir ---------------- */
function KasirTab({ rows, days, from, to }: { rows: KasirRow[]; days: string[]; from: string; to: string }) {
  const [det, setDet] = useState<KasirRow | null>(null);
  const tot = rows.reduce((a, r) => ({ transaksi: a.transaksi + r.transaksi, nota: a.nota + r.nota, tunai: a.tunai + r.tunai, transfer: a.transfer + r.transfer, total: a.total + r.total }), { transaksi: 0, nota: 0, tunai: 0, transfer: 0, total: 0 });
  const ekspor = () => exportXlsx(rows.map((r) => ({ Kasir: r.nama, Transaksi: r.transaksi, 'Nota dilayani': r.nota, Tunai: r.tunai, Transfer: r.transfer, 'Total diterima': r.total })),
    `KinerjaKasir_${from}_${to}.xlsx`, 'Kinerja Kasir', { title: 'Kinerja Kasir', subtitle: periodeLabel(from, to), money: ['Tunai', 'Transfer', 'Total diterima'], totals: { Kasir: 'Total', Transaksi: tot.transaksi, 'Nota dilayani': tot.nota, Tunai: tot.tunai, Transfer: tot.transfer, 'Total diterima': tot.total } });
  return (
    <div className="space-y-3">
      <TeamChart rows={rows} days={days} title="Tren uang diterima harian per kasir" unit="rp" />
      <div className="flex justify-end"><button className="btn btn-sm" disabled={!rows.length} onClick={ekspor}><Download size={15} />Export Excel</button></div>
      <div className="overflow-x-auto rounded-xl border border-line">
        <table className="w-full min-w-[640px] text-[13px]">
          <thead><tr><Th>Kasir</Th><Th right>Transaksi</Th><Th right>Nota dilayani</Th><Th right>Tunai</Th><Th right>Transfer</Th><Th right>Total diterima</Th></tr></thead>
          <tbody>
            {rows.map((r) => (
              <tr key={r.id} className="border-t border-line hover:bg-sunk/40">
                <td className="px-3 py-2.5 font-bold">{r.nama}</td>
                <td className="px-3 py-2.5 text-right">{r.transaksi ? <button className="num inline-flex items-center gap-0.5 font-bold text-brand hover:underline" onClick={() => setDet(r)}>{nf(r.transaksi)}<ChevronRight size={13} /></button> : <span className="num text-muted">0</span>}</td>
                <td className="px-3 py-2.5 text-right num">{nf(r.nota)}</td>
                <td className="px-3 py-2.5 text-right num">{nf(r.tunai)}</td>
                <td className="px-3 py-2.5 text-right num">{nf(r.transfer)}</td>
                <td className="px-3 py-2.5 text-right num font-bold">{nf(r.total)}</td>
              </tr>
            ))}
            {!rows.length && <tr><td colSpan={6} className="px-3 py-6 text-center text-muted">Belum ada aktivitas kasir di periode ini.</td></tr>}
          </tbody>
          {rows.length > 0 && <tfoot><tr className="border-t-2 border-line bg-sunk/30 font-extrabold"><td className="px-3 py-2.5">Total ({rows.length})</td><td className="px-3 py-2.5 text-right num">{nf(tot.transaksi)}</td><td className="px-3 py-2.5 text-right num">{nf(tot.nota)}</td><td className="px-3 py-2.5 text-right num">{nf(tot.tunai)}</td><td className="px-3 py-2.5 text-right num">{nf(tot.transfer)}</td><td className="px-3 py-2.5 text-right num">{nf(tot.total)}</td></tr></tfoot>}
        </table>
      </div>
      <Legend items={[['Transaksi', 'jumlah pembayaran yang diproses (DP & pelunasan dihitung masing-masing; klik untuk rincian)'], ['Nota dilayani', 'jumlah nota unik yang dibayar lewat kasir ini'], ['Tunai', 'uang tunai diterima'], ['Transfer', 'uang non-tunai (transfer/QRIS) diterima'], ['Total diterima', 'tunai + transfer']]} />
      {det && <KasirDetailModal row={det} from={from} to={to} onClose={() => setDet(null)} />}
    </div>
  );
}

/* ---------------- Operator ---------------- */
function OperatorTab({ rows, days, from, to }: { rows: OpRow[]; days: string[]; from: string; to: string }) {
  const [det, setDet] = useState<OpRow | null>(null);
  const tot = rows.reduce((a, r) => ({ item: a.item + r.item, klik: a.klik + r.klik }), { item: 0, klik: 0 });
  const ekspor = () => exportXlsx(rows.map((r) => ({ Operator: r.nama, 'Item selesai': r.item, 'Klik selesai': r.klik, 'Rata²/hari': r.rata, 'Hari aktif': r.hari })),
    `KinerjaOperator_${from}_${to}.xlsx`, 'Kinerja Operator', { title: 'Kinerja Operator', subtitle: periodeLabel(from, to), totals: { Operator: 'Total', 'Item selesai': tot.item, 'Klik selesai': tot.klik } });
  return (
    <div className="space-y-3">
      <TeamChart rows={rows} days={days} title="Tren klik selesai harian per operator" unit="num" />
      <div className="flex justify-end"><button className="btn btn-sm" disabled={!rows.length} onClick={ekspor}><Download size={15} />Export Excel</button></div>
      <div className="overflow-x-auto rounded-xl border border-line">
        <table className="w-full min-w-[640px] text-[13px]">
          <thead><tr><Th>Operator</Th><Th right>Item selesai</Th><Th right>Klik selesai</Th><Th right>Rata²/hari</Th><Th right>Hari aktif</Th><Th right>Porsi klik</Th></tr></thead>
          <tbody>
            {rows.map((r) => (
              <tr key={r.id} className="border-t border-line hover:bg-sunk/40">
                <td className="px-3 py-2.5 font-bold">{r.nama}</td>
                <td className="px-3 py-2.5 text-right">{r.item ? <button className="num inline-flex items-center gap-0.5 font-bold text-brand hover:underline" onClick={() => setDet(r)}>{nf(r.item)}<ChevronRight size={13} /></button> : <span className="num text-muted">0</span>}</td>
                <td className="px-3 py-2.5 text-right num font-bold">{nf(r.klik)}</td>
                <td className="px-3 py-2.5 text-right num text-muted">{nf(r.rata)}</td>
                <td className="px-3 py-2.5 text-right num text-muted">{nf(r.hari)}</td>
                <td className="px-3 py-2.5 text-right"><Bar v={r.klik} max={tot.klik} /></td>
              </tr>
            ))}
            {!rows.length && <tr><td colSpan={6} className="px-3 py-6 text-center text-muted">Belum ada item yang ditandai selesai di periode ini.</td></tr>}
          </tbody>
          {rows.length > 0 && <tfoot><tr className="border-t-2 border-line bg-sunk/30 font-extrabold"><td className="px-3 py-2.5">Total ({rows.length})</td><td className="px-3 py-2.5 text-right num">{nf(tot.item)}</td><td className="px-3 py-2.5 text-right num">{nf(tot.klik)}</td><td /><td /><td /></tr></tfoot>}
        </table>
      </div>
      <Legend items={[['Item selesai', 'jumlah item yang ditandai status "Selesai" (klik untuk rincian)'], ['Klik selesai', 'total klik dari item-item yang selesai'], ['Rata²/hari', 'klik selesai dibagi jumlah hari aktif'], ['Hari aktif', 'jumlah hari ada item yang diselesaikan'], ['Porsi klik', 'kontribusi klik selesai terhadap total tim']]} />
      {det && <OperatorDetailModal row={det} from={from} to={to} onClose={() => setDet(null)} />}
    </div>
  );
}

/* ---------------- Drill-down modals ---------------- */
interface NotaRow { id: string; nomor: string; tanggal: string; created_at: string; customer: string; file: number; total: number }
function FoFileModal({ row, from, to, onClose }: { row: FoRow; from: string; to: string; onClose: () => void }) {
  const q = useQuery({ queryKey: ['report', 'cs_notas', row.id, from, to], queryFn: () => api<{ rows: NotaRow[]; total_file: number }>('report.cs_notas', { cs_id: row.id, from, to }) });
  const rows = q.data?.rows || [];
  const [struk, setStruk] = useState('');
  const ekspor = () => exportXlsx(rows.map((r) => ({ 'No. Nota': r.nomor, Tanggal: r.created_at ? tglJam(r.created_at) : tgl(r.tanggal), Konsumen: r.customer, File: r.file, Nilai: r.total })),
    `File_${row.nama}_${from}_${to}.xlsx`, `File ${row.nama}`.slice(0, 31), { title: `Rincian file ${row.nama}`, subtitle: periodeLabel(from, to), money: ['Nilai'] });
  return (
    <Modal open onClose={onClose} size="lg" title={`File ${row.nama}`} subtitle={<>{periodeLabel(from, to)} · {nf(row.nota)} nota · <b>{nf(q.data?.total_file ?? row.file)} file</b></>}
      footer={<button className="btn btn-primary" disabled={!rows.length} onClick={ekspor}><Download size={16} />Export Excel</button>}>
      {q.isLoading ? <p className="py-6 text-center text-sm text-muted">Memuat…</p> : !rows.length ? <p className="py-6 text-center text-sm text-muted">Tidak ada nota.</p> : (
        <div className="overflow-x-auto">
          <table className="w-full min-w-[520px] text-[13px]">
            <thead><tr className="text-left text-[11px] font-bold uppercase tracking-wider text-muted"><th className="px-3 py-2">No. Nota</th><th className="px-3 py-2">Tanggal</th><th className="px-3 py-2">Konsumen</th><th className="px-3 py-2 text-right">File</th><th className="px-3 py-2 text-right">Nilai</th></tr></thead>
            <tbody>{rows.map((r) => (
              <tr key={r.id} className="cursor-pointer border-t border-line hover:bg-sunk" title="Lihat struk Nota/SPK" onClick={() => setStruk(r.id)}>
                <td className="px-3 py-2 font-mono text-xs font-semibold text-brand">{r.nomor}</td><td className="px-3 py-2 text-muted">{r.created_at ? tglJam(r.created_at) : tgl(r.tanggal)}</td><td className="px-3 py-2">{r.customer}</td><td className="px-3 py-2 text-right"><b className="num">{nf(r.file)}</b></td><td className="px-3 py-2 text-right num">{nf(r.total)}</td>
              </tr>))}</tbody>
          </table>
        </div>
      )}
      {struk && <NotaStrukModal orderId={struk} onClose={() => setStruk('')} />}
    </Modal>
  );
}

interface PayRow { id: string; order_id: string; nomor: string; tanggal: string; created_at: string; customer: string; metode: string; jenis: string; nominal: number }
function KasirDetailModal({ row, from, to, onClose }: { row: KasirRow; from: string; to: string; onClose: () => void }) {
  const q = useQuery({ queryKey: ['report', 'kasir_bayar', row.id, from, to], queryFn: () => api<{ rows: PayRow[]; total: number }>('report.kasir_bayar', { kasir_id: row.id, from, to }) });
  const rows = q.data?.rows || [];
  const [struk, setStruk] = useState('');
  const ekspor = () => exportXlsx(rows.map((r) => ({ 'No. Nota': r.nomor, Waktu: r.created_at ? tglJam(r.created_at) : tgl(r.tanggal), Konsumen: r.customer, Metode: r.metode, Nominal: r.nominal })),
    `Pembayaran_${row.nama}_${from}_${to}.xlsx`, `Kasir ${row.nama}`.slice(0, 31), { title: `Pembayaran oleh ${row.nama}`, subtitle: periodeLabel(from, to), money: ['Nominal'] });
  return (
    <Modal open onClose={onClose} size="lg" title={`Pembayaran · ${row.nama}`} subtitle={<>{periodeLabel(from, to)} · {nf(rows.length)} transaksi · <b>{nf(q.data?.total ?? row.total)}</b> diterima</>}
      footer={<button className="btn btn-primary" disabled={!rows.length} onClick={ekspor}><Download size={16} />Export Excel</button>}>
      {q.isLoading ? <p className="py-6 text-center text-sm text-muted">Memuat…</p> : !rows.length ? <p className="py-6 text-center text-sm text-muted">Tidak ada pembayaran.</p> : (
        <div className="overflow-x-auto">
          <table className="w-full min-w-[560px] text-[13px]">
            <thead><tr className="text-left text-[11px] font-bold uppercase tracking-wider text-muted"><th className="px-3 py-2">No. Nota</th><th className="px-3 py-2">Waktu</th><th className="px-3 py-2">Konsumen</th><th className="px-3 py-2">Metode</th><th className="px-3 py-2 text-right">Nominal</th></tr></thead>
            <tbody>{rows.map((r) => (
              <tr key={r.id} className="cursor-pointer border-t border-line hover:bg-sunk" title="Lihat struk Nota/SPK" onClick={() => setStruk(r.order_id)}>
                <td className="px-3 py-2 font-mono text-xs font-semibold text-brand">{r.nomor}</td><td className="px-3 py-2 text-muted">{r.created_at ? tglJam(r.created_at) : tgl(r.tanggal)}</td><td className="px-3 py-2">{r.customer}</td><td className="px-3 py-2">{r.metode}</td><td className="px-3 py-2 text-right num font-semibold">{nf(r.nominal)}</td>
              </tr>))}</tbody>
          </table>
        </div>
      )}
      {struk && <NotaStrukModal orderId={struk} onClose={() => setStruk('')} />}
    </Modal>
  );
}

interface ItemRow { id: string; order_id: string; nomor: string; nama_produk: string; qty: number; klik: number; selesai_at: string; customer: string }
function OperatorDetailModal({ row, from, to, onClose }: { row: OpRow; from: string; to: string; onClose: () => void }) {
  const q = useQuery({ queryKey: ['report', 'operator_detail', row.id, from, to], queryFn: () => api<{ rows: ItemRow[]; total_item: number; total_klik: number }>('report.operator_detail', { operator_id: row.id, from, to }) });
  const rows = q.data?.rows || [];
  const [struk, setStruk] = useState('');
  const ekspor = () => exportXlsx(rows.map((r) => ({ 'No. Nota': r.nomor, Produk: r.nama_produk, Qty: r.qty, Klik: r.klik, 'Selesai': r.selesai_at ? tglJam(r.selesai_at) : '', Konsumen: r.customer })),
    `ItemSelesai_${row.nama}_${from}_${to}.xlsx`, `Operator ${row.nama}`.slice(0, 31), { title: `Item selesai · ${row.nama}`, subtitle: periodeLabel(from, to) });
  return (
    <Modal open onClose={onClose} size="lg" title={`Item selesai · ${row.nama}`} subtitle={<>{periodeLabel(from, to)} · {nf(q.data?.total_item ?? row.item)} item · <b>{nf(q.data?.total_klik ?? row.klik)} klik</b></>}
      footer={<button className="btn btn-primary" disabled={!rows.length} onClick={ekspor}><Download size={16} />Export Excel</button>}>
      {q.isLoading ? <p className="py-6 text-center text-sm text-muted">Memuat…</p> : !rows.length ? <p className="py-6 text-center text-sm text-muted">Tidak ada item.</p> : (
        <div className="overflow-x-auto">
          <table className="w-full min-w-[560px] text-[13px]">
            <thead><tr className="text-left text-[11px] font-bold uppercase tracking-wider text-muted"><th className="px-3 py-2">No. Nota</th><th className="px-3 py-2">Produk</th><th className="px-3 py-2 text-right">Qty</th><th className="px-3 py-2 text-right">Klik</th><th className="px-3 py-2">Selesai</th></tr></thead>
            <tbody>{rows.map((r) => (
              <tr key={r.id} className="cursor-pointer border-t border-line hover:bg-sunk" title="Lihat struk Nota/SPK" onClick={() => setStruk(r.order_id)}>
                <td className="px-3 py-2 font-mono text-xs font-semibold text-brand">{r.nomor}</td><td className="px-3 py-2">{r.nama_produk}</td><td className="px-3 py-2 text-right num">{nf(r.qty)}</td><td className="px-3 py-2 text-right num font-semibold">{nf(r.klik)}</td><td className="px-3 py-2 text-muted">{r.selesai_at ? tglJam(r.selesai_at) : '–'}</td>
              </tr>))}</tbody>
          </table>
        </div>
      )}
      {struk && <NotaStrukModal orderId={struk} onClose={() => setStruk('')} />}
    </Modal>
  );
}
