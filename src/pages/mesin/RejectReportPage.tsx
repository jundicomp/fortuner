import { useState } from 'react';
import { useQuery } from '@tanstack/react-query';
import { PageHeader, Field, ErrorBox } from '@/components/ui/Field';
import { api } from '@/lib/api';
import { nf, rp, tgl, ymd } from '@/lib/format';

interface Row { id: string; tanggal: string; jenis: string; mesin: string; operator: string; nomor: string; customer_nama: string; penyebab_label: string; kertas: string; jumlah: number; sumber: string; kerugian: number | null; keterangan: string }
interface Res {
  rows: Row[]; total: number; lihat_harga: boolean;
  stats: { lembar_toko: number; lembar_konsumen: number; kerugian: number | null; kejadian: number; penyebab: { key: string; label: string; lembar: number }[]; operator: { nama: string; kejadian: number; lembar: number; kerugian: number | null }[] };
  machines: { id: string; nama: string }[]; operators: { id: string; nama: string }[];
}

const firstOfMonth = () => { const d = new Date(); return ymd(new Date(d.getFullYear(), d.getMonth(), 1)); };

export function RejectReportPage() {
  const [from, setFrom] = useState(firstOfMonth());
  const [to, setTo] = useState(ymd());
  const [mesin, setMesin] = useState('');
  const [operator, setOperator] = useState('');
  const q = useQuery({ queryKey: ['reject-report', from, to, mesin, operator], queryFn: () => api<Res>('reject.list', { from, to, mesin_id: mesin, operator_id: operator }), retry: 0 });
  const d = q.data;
  const maxCause = Math.max(1, ...(d?.stats.penyebab || []).map((p) => p.lembar));
  const totalLbr = d ? d.stats.lembar_toko + d.stats.lembar_konsumen : 0;

  return (
    <div className="flex flex-col gap-4">
      <PageHeader title="Laporan Kesalahan Cetak" desc="Rekap cetakan bermasalah (reject) — lembar terbuang, kerugian bahan, per penyebab & operator." />

      <div className="card flex flex-wrap items-end gap-3">
        <Field label="Dari"><input type="date" className="input" value={from} max={to} onChange={(e) => setFrom(e.target.value)} /></Field>
        <Field label="Sampai"><input type="date" className="input" value={to} min={from} max={ymd()} onChange={(e) => setTo(e.target.value)} /></Field>
        <Field label="Mesin"><select className="input" value={mesin} onChange={(e) => setMesin(e.target.value)}><option value="">Semua mesin</option>{d?.machines.map((m) => <option key={m.id} value={m.id}>{m.nama}</option>)}</select></Field>
        <Field label="Operator"><select className="input" value={operator} onChange={(e) => setOperator(e.target.value)}><option value="">Semua operator</option>{d?.operators.map((o) => <option key={o.id} value={o.id}>{o.nama}</option>)}</select></Field>
      </div>

      <ErrorBox error={q.error} />
      {q.isLoading && <div className="card h-40 animate-pulse" />}

      {d && (
        <>
          <div className="grid gap-3 sm:grid-cols-4">
            <Stat n={nf(totalLbr)} l="Lembar terbuang" />
            {d.lihat_harga && <Stat n={rp(d.stats.kerugian)} l="Kerugian bahan (kertas toko)" bad />}
            <Stat n={nf(d.stats.lembar_konsumen)} l="Lembar kertas konsumen (KS)" />
            <Stat n={nf(d.stats.kejadian)} l="Jumlah kejadian" />
          </div>

          <div className="grid gap-4 lg:grid-cols-2">
            <div className="card">
              <h3 className="mb-3 text-sm font-bold">Berdasar penyebab</h3>
              {d.stats.penyebab.length === 0 && <p className="text-xs text-muted">Tidak ada data.</p>}
              <div className="flex flex-col gap-2.5">
                {d.stats.penyebab.map((p) => (
                  <div key={p.key} className="flex items-center gap-2 text-xs">
                    <span className="w-40 shrink-0 font-semibold text-muted">{p.label}</span>
                    <div className="h-3.5 flex-1 overflow-hidden rounded-full bg-sunk"><div className="h-full rounded-full bg-brand" style={{ width: `${Math.max(3, (p.lembar / maxCause) * 100)}%` }} /></div>
                    <span className="num w-14 text-right font-bold">{nf(p.lembar)} lbr</span>
                  </div>
                ))}
              </div>
            </div>
            <div className="card">
              <h3 className="mb-3 text-sm font-bold">Berdasar operator</h3>
              <table className="tbl w-full text-sm">
                <thead><tr><th className="px-2 py-1.5 text-left text-xs font-bold text-muted">Operator</th><th className="px-2 py-1.5 text-right text-xs font-bold text-muted">Kejadian</th><th className="px-2 py-1.5 text-right text-xs font-bold text-muted">Lembar</th>{d.lihat_harga && <th className="px-2 py-1.5 text-right text-xs font-bold text-muted">Kerugian</th>}</tr></thead>
                <tbody>
                  {d.stats.operator.map((o) => <tr key={o.nama} className="border-t border-line"><td className="px-2 py-1.5 font-semibold">{o.nama}</td><td className="num px-2 py-1.5 text-right">{nf(o.kejadian)}</td><td className="num px-2 py-1.5 text-right">{nf(o.lembar)}</td>{d.lihat_harga && <td className="num px-2 py-1.5 text-right text-warn">{rp(o.kerugian)}</td>}</tr>)}
                  {d.stats.operator.length === 0 && <tr><td colSpan={4} className="px-2 py-3 text-center text-xs text-muted">Tidak ada data.</td></tr>}
                </tbody>
              </table>
            </div>
          </div>

          <div className="card overflow-hidden p-0">
            <div className="border-b border-line px-4 py-2.5 text-sm font-bold">Rincian kejadian {d.total > d.rows.length && <span className="font-normal text-muted">· menampilkan {d.rows.length} dari {d.total}</span>}</div>
            <div className="overflow-x-auto">
              <table className="tbl w-full min-w-[820px] text-xs">
                <thead><tr>
                  {['Tgl', 'Mesin', 'Operator', 'Jenis', 'Nota / Konsumen', 'Penyebab', 'Lbr', 'Kertas', 'Sumber'].map((h) => <th key={h} className="px-3 py-2 text-left font-bold text-muted">{h}</th>)}
                  {d.lihat_harga && <th className="px-3 py-2 text-right font-bold text-muted">Kerugian</th>}
                </tr></thead>
                <tbody>
                  {d.rows.map((r) => (
                    <tr key={r.id} className="border-t border-line">
                      <td className="px-3 py-2 whitespace-nowrap">{tgl(r.tanggal)}</td>
                      <td className="px-3 py-2">{r.mesin}</td>
                      <td className="px-3 py-2">{r.operator}</td>
                      <td className="px-3 py-2">{r.jenis === 'produksi' ? <span className="rounded bg-brand/10 px-1.5 py-0.5 font-bold text-brand">Nota</span> : <span className="rounded bg-warn/15 px-1.5 py-0.5 font-bold text-warn">Operator</span>}</td>
                      <td className="px-3 py-2">{r.nomor ? <span className="whitespace-nowrap">{r.nomor} · <span className="text-muted">{r.customer_nama}</span></span> : <span className="text-muted">—</span>}</td>
                      <td className="px-3 py-2">{r.penyebab_label}</td>
                      <td className="num px-3 py-2 text-right">{nf(r.jumlah)}</td>
                      <td className="px-3 py-2">{r.kertas || <span className="text-muted">–</span>}</td>
                      <td className="px-3 py-2">{r.sumber === 'toko' ? <span className="rounded bg-ok/10 px-1.5 py-0.5 font-bold text-ok">toko</span> : <span className="rounded bg-sunk px-1.5 py-0.5 font-bold text-muted">konsumen</span>}</td>
                      {d.lihat_harga && <td className="num px-3 py-2 text-right text-warn">{r.kerugian ? rp(r.kerugian) : '—'}</td>}
                    </tr>
                  ))}
                  {d.rows.length === 0 && <tr><td colSpan={10} className="px-3 py-4 text-center text-xs text-muted">Tidak ada kejadian pada periode ini.</td></tr>}
                </tbody>
              </table>
            </div>
          </div>
        </>
      )}
    </div>
  );
}

function Stat({ n, l, bad }: { n: string; l: string; bad?: boolean }) {
  return <div className={`card ${bad ? 'border-bad/30 bg-bad/5' : ''}`}><div className={`text-2xl font-extrabold ${bad ? 'text-bad' : ''}`}>{n}</div><div className="text-xs font-semibold text-muted">{l}</div></div>;
}
