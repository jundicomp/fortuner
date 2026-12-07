import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { BellRing, Check, CheckCheck, X } from 'lucide-react';
import { useState } from 'react';
import type { ColumnDef } from '@tanstack/react-table';
import { DataTable } from '@/components/table/DataTable';
import { DateRangeFilter, periodeLabel, rangeFor, type DateRange } from '@/components/table/DateRangeFilter';
import { PageHeader } from '@/components/ui/Field';
import { CekModal, type CekTarget } from '@/components/CekModal';
import { CancelDecideModal, RefundDecideModal, type RefundRow } from '@/components/Pembatalan';
import { TitipDecideById } from '@/components/Titip';
import { DecideModal } from '@/pages/kas/SetoranTab';
import { api } from '@/lib/api';
import { useAuth } from '@/auth/AuthContext';
import { nf, tglJam } from '@/lib/format';

interface NItem {
  id: string; created_at: string; tipe: string; judul: string; detail: string; nominal: number; scope: string;
  oleh: string; tindakan: string; ref_tabel: string; ref_id: string; baru: boolean; masih_tindakan: boolean; setuju: string; setuju_at: string;
}
interface NData { items: NItem[]; bisa_putuskan: boolean; belum_dibaca: number; perlu_tindakan: number; read_at: string }

// tipe → kategori (Jenis) & status (label, tone)
const JENIS: Record<string, string> = {
  setoran_baru: 'Setoran', setoran_terima: 'Setoran', setoran_tolak: 'Setoran', setoran_batal: 'Setoran',
  cek_sesuai: 'Pengecekan', cek_bermasalah: 'Pengecekan', belanja_laci: 'Bayar dari laci',
  pindah_dana: 'Pindah dana', pindah_batal: 'Pindah dana', rekonsiliasi: 'Rekonsiliasi',
  pengeluaran: 'Pengeluaran', bayar_hutang: 'Bayar hutang', titip_baru: 'Titipan', titip_konfirmasi: 'Titipan', titip_tolak: 'Titipan',
  batal_ajukan: 'Pembatalan', batal_cepat: 'Pembatalan', batal_setuju: 'Pembatalan', batal_tolak: 'Pembatalan',
  deposit_topup: 'Deposit', cair_ajukan: 'Pencairan', cair_setuju: 'Pencairan', cair_tolak: 'Pencairan',
};
const ST: Record<string, [string, string]> = {
  setoran_baru: ['Menunggu', 'pill-warn'], setoran_terima: ['Diterima', 'pill-ok'], setoran_tolak: ['Ditolak', 'pill-bad'], setoran_batal: ['Dibatalkan', 'pill-mute'],
  cek_sesuai: ['Sesuai', 'pill-ok'], cek_bermasalah: ['Bermasalah', 'pill-bad'], belanja_laci: ['Perlu dicek', 'pill-warn'],
  pindah_dana: ['Sah', 'pill-ok'], pindah_batal: ['Batal', 'pill-bad'], rekonsiliasi: ['Dicatat', 'pill-brand'],
  pengeluaran: ['Tercatat', 'pill-mute'], bayar_hutang: ['Tercatat', 'pill-mute'], titip_baru: ['Menunggu', 'pill-warn'], titip_konfirmasi: ['Dikonfirmasi', 'pill-ok'], titip_tolak: ['Ditolak', 'pill-bad'],
  batal_ajukan: ['Menunggu', 'pill-warn'], batal_cepat: ['Jalur cepat', 'pill-mute'], batal_setuju: ['Disetujui', 'pill-ok'], batal_tolak: ['Ditolak', 'pill-bad'],
  deposit_topup: ['Masuk', 'pill-ok'], cair_ajukan: ['Menunggu', 'pill-warn'], cair_setuju: ['Disetujui', 'pill-ok'], cair_tolak: ['Ditolak', 'pill-bad'],
};
const jenisOf = (t: string) => JENIS[t] || 'Lainnya';
const statusOf = (t: string): [string, string] => ST[t] || ['Info', 'pill-mute'];

/** Selisih waktu dari sebuah ISO sampai sekarang, versi ringkas (mnt/jam/hari). */
function sejak(iso: string) {
  if (!iso) return '';
  const ms = Date.now() - new Date(iso).getTime();
  if (ms < 60000) return 'baru saja';
  const m = Math.floor(ms / 60000); if (m < 60) return `${m} mnt`;
  const h = Math.floor(m / 60); if (h < 24) return `${h} jam`;
  const d = Math.floor(h / 24); return `${d} hari`;
}

function Tile({ label, value, tint, tone = '' }: { label: string; value: string; tint: string; tone?: string }) {
  return (
    <section className={`card tint tint-${tint} p-4`}>
      <div className="text-[11px] font-bold uppercase tracking-wider text-muted">{label}</div>
      <div className={`num mt-1 text-xl font-extrabold ${tone}`}>{value}</div>
    </section>
  );
}

/** Pusat Notifikasi: semua pemberitahuan (setoran, pembatalan, titipan, kas kecil, pindah dana, pencairan, dll) dalam satu tabel. */
export function NotifikasiPage() {
  const { can } = useAuth();
  const qc = useQueryClient();
  const [range, setRange] = useState<DateRange>(() => rangeFor('bulan_ini'));
  const q = useQuery({ queryKey: ['notif-page', range.from, range.to], queryFn: () => api<NData>('notif.page', { from: range.from, to: range.to }) });
  const d = q.data;
  const bisa = !!d?.bisa_putuskan;
  const [decide, setDecide] = useState<{ it: NItem; terima: boolean } | null>(null);
  const [titip, setTitip] = useState<{ id: string; terima: boolean } | null>(null);
  const [cek, setCek] = useState<CekTarget | null>(null);
  const [batal, setBatal] = useState('');
  const [cair, setCair] = useState('');

  const tandaiDibaca = useMutation({ mutationFn: () => api('notif.read', {}), onSuccess: () => { qc.invalidateQueries({ queryKey: ['notif-page'] }); qc.invalidateQueries({ queryKey: ['notif'] }); } });

  const cols: ColumnDef<NItem, any>[] = [
    { accessorKey: 'created_at', header: 'Waktu', cell: (c) => <span className="num whitespace-nowrap text-xs">{tglJam(c.getValue())}{c.row.original.baru && <span className="ml-1.5 inline-block h-1.5 w-1.5 rounded-full bg-brand align-middle" title="Baru" />}</span> },
    { id: 'jenis', accessorFn: (r) => jenisOf(r.tipe), header: 'Jenis', meta: { filter: 'select' }, cell: (c) => <span className="pill pill-mute">{c.getValue()}</span> },
    { accessorKey: 'judul', header: 'Keterangan', cell: (c) => <span className="text-[13px]"><b className={c.row.original.baru ? 'text-ink' : ''}>{c.getValue()}</b>{c.row.original.detail && <span className="block text-xs text-muted">{c.row.original.detail}</span>}</span> },
    { accessorKey: 'oleh', header: 'Oleh', meta: { filter: 'select' } },
    { accessorKey: 'nominal', header: 'Nominal', meta: { align: 'right', money: true }, cell: (c) => (c.getValue() ? <b className="num">{nf(c.getValue())}</b> : <span className="text-muted/50">–</span>) },
    { id: 'status', accessorFn: (r) => statusOf(r.tipe)[0], header: 'Status', meta: { filter: 'select' }, cell: (c) => <span className={`pill ${statusOf(c.row.original.tipe)[1]}`}>{c.getValue()}</span> },
    { id: 'menunggu', accessorFn: (r) => (r.masih_tindakan ? Date.now() - new Date(r.created_at).getTime() : -1), header: 'Lama menunggu', meta: { align: 'right' },
      cell: (c) => (c.row.original.masih_tindakan ? <span className="pill pill-warn">{sejak(c.row.original.created_at)}</span> : <span className="text-muted/50">–</span>) },
    { id: 'setuju', accessorFn: (r) => (r.tipe === 'batal_cepat' ? 'Otomatis (jalur cepat)' : r.setuju), header: 'Disetujui oleh', meta: { filter: 'select', hideOnCard: true },
      cell: (c) => (c.row.original.tipe === 'batal_cepat' ? <span className="text-xs text-muted">Otomatis (jalur cepat)</span> : c.row.original.setuju ? <span className="text-[13px]">{c.row.original.setuju}</span> : <span className="text-muted/50">–</span>) },
    { accessorKey: 'setuju_at', header: 'Disetujui (tgl & jam)', meta: { hideOnCard: true }, cell: (c) => (c.getValue() ? <span className="num whitespace-nowrap text-xs">{tglJam(c.getValue())}</span> : <span className="text-muted/50">–</span>) },
    { id: 'tindakan', header: 'Tindakan', enableSorting: false, meta: { noExport: true, hideOnCard: true }, cell: (c) => {
      const it = c.row.original;
      if (!it.masih_tindakan || !bisa) return <span className="text-muted/50">–</span>;
      if (it.tindakan === 'setoran') return <span className="flex gap-1"><button className="btn btn-sm border-green-700 bg-green-700 px-2 text-xs text-white" onClick={() => setDecide({ it, terima: true })}><Check size={12} />Terima</button><button className="btn btn-sm border-bad px-2 text-xs text-bad" onClick={() => setDecide({ it, terima: false })}><X size={12} />Tolak</button></span>;
      if (it.tindakan === 'titip') return <span className="flex gap-1"><button className="btn btn-sm border-green-700 bg-green-700 px-2 text-xs text-white" onClick={() => setTitip({ id: it.ref_id, terima: true })}><Check size={12} />Konfirmasi</button><button className="btn btn-sm border-bad px-2 text-xs text-bad" onClick={() => setTitip({ id: it.ref_id, terima: false })}><X size={12} />Tolak</button></span>;
      if (it.tindakan === 'batal') return <button className="btn btn-sm btn-primary px-2.5 text-xs" onClick={() => setBatal(it.ref_id)}>Periksa</button>;
      if (it.tindakan === 'cair') return <button className="btn btn-sm btn-primary px-2.5 text-xs" onClick={() => setCair(it.ref_id)}>Periksa</button>;
      if (it.tindakan === 'cek') { const t = { tabel: it.ref_tabel, id: it.ref_id, judul: it.detail.replace(/^Perlu dicek · /, '') || it.judul, nominal: it.nominal }; return <span className="flex gap-1"><button className="btn btn-sm px-2 text-xs" onClick={() => setCek({ ...t, status: 'sesuai' })}>Sesuai</button><button className="btn btn-sm px-2 text-xs text-bad" onClick={() => setCek({ ...t, status: 'bermasalah' })}>Bermasalah</button></span>; }
      return <span className="text-muted/50">–</span>;
    } },
  ];

  return (
    <>
      <PageHeader title="Pusat Notifikasi" desc="Semua pemberitahuan dalam satu tempat: pengajuan setoran, pembatalan, titipan, kas kecil, pindah dana, pencairan, dan lainnya — lengkap status dan lama menunggunya."
        actions={<span className="flex items-center gap-2"><DateRangeFilter value={range} onChange={setRange} id="ntf-range" /><button className="btn" disabled={tandaiDibaca.isPending || !d?.belum_dibaca} onClick={() => tandaiDibaca.mutate()}><CheckCheck size={16} />Tandai semua dibaca</button></span>} />
      <div className="mb-4 grid grid-cols-2 gap-3 lg:grid-cols-4">
        <Tile tint="orange" label="Perlu tindakan" value={String(d?.perlu_tindakan || 0)} tone={d?.perlu_tindakan ? 'text-amber-600 dark:text-amber-400' : ''} />
        <Tile tint="brand" label="Belum dibaca" value={String(d?.belum_dibaca || 0)} />
        <Tile tint="blue" label="Total (periode)" value={String(d?.items.length || 0)} />
        <Tile tint="green" label="Ditampilkan" value={String(d?.items.length || 0)} />
      </div>
      <DataTable<NItem> data={d?.items || []} loading={q.isLoading} columns={cols} title="Notifikasi" storageKey="notifikasi"
        initialSort={[{ id: 'created_at', desc: true }]} canExport={can('notifikasi', 'ekspor')} exportSubtitle={periodeLabel(range.from, range.to)}
        searchPlaceholder="Cari judul, nama…" emptyText="Belum ada notifikasi pada periode ini."
        cardTitle={(r) => <span className="flex items-center gap-2">{r.baru && <BellRing size={14} className="text-brand" />}<span>{jenisOf(r.tipe)}</span></span>} />
      {decide && <DecideModal s={{ id: decide.it.ref_id, kasir_nama: decide.it.oleh, nominal: decide.it.nominal, tanggal: decide.it.created_at.slice(0, 10) }} terima={decide.terima} onClose={() => setDecide(null)} />}
      {titip && <TitipDecideById id={titip.id} terima={titip.terima} onClose={() => setTitip(null)} />}
      {cek && <CekModal t={cek} onClose={() => setCek(null)} />}
      {batal && <CancelDecideModal id={batal} onClose={() => setBatal('')} />}
      {cair && <CairById id={cair} onClose={() => setCair('')} />}
    </>
  );
}

/** Ambil refund by id lalu tampilkan modal keputusan pencairan. */
function CairById({ id, onClose }: { id: string; onClose: () => void }) {
  const q = useQuery({ queryKey: ['refunds', 'one', id], queryFn: async () => (await api<RefundRow[]>('refund.list', {})).find((r) => r.id === id) || null });
  if (q.isLoading || !q.data) return null;
  return <RefundDecideModal r={q.data} onClose={onClose} />;
}
