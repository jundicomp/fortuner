import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { HandCoins, KeyRound, Trash2, Wallet } from 'lucide-react';
import { useState } from 'react';
import type { ColumnDef } from '@tanstack/react-table';
import { DataTable } from '@/components/table/DataTable';
import { DateRangeFilter, periodeLabel, rangeFor, type DateRange } from '@/components/table/DateRangeFilter';
import { ErrorBox, Field } from '@/components/ui/Field';
import { Modal } from '@/components/ui/Modal';
import { useToast } from '@/components/ui/Toast';
import { CekModal, type CekTarget } from '@/components/CekModal';
import { useKasSaldo, type KasSaldo } from '@/components/SumberKas';
import { api } from '@/lib/api';
import { useAuth } from '@/auth/AuthContext';
import { nf, rp, tgl, tglJam, ymd } from '@/lib/format';

interface BayarRow {
  id: string; nomor: string; tanggal: string; waktu: string; kasir_id: string; kasir_nama: string;
  kategori: string; kategori_label: string; keterangan: string; nominal: number; saldo_laci: number; saldo_setelah: number;
  oleh: string; perlu_cek: boolean; cek_status: string; cek_oleh: string; cek_catatan: string; cek_at: string;
}
interface BayarData { semua: boolean; me: string; bisa_cek: boolean; bisa_hapus: boolean; rows: BayarRow[]; total: number; total_bulan: number; perlu_cek: number; kasir_count: number }

const numIn = (s: string) => Number(String(s).replace(/[^\d]/g, '')) || 0;
const KATEGORI: [string, string][] = [['bahan', 'Bahan'], ['operasional', 'Operasional'], ['ongkir', 'Ongkir'], ['lainnya', 'Lainnya']];
const INVALIDATE = ['lacibayar', 'kas-saldo', 'kas-mutasi', 'kas-rekap', 'setoran', 'riwayat', 'notif', 'dashboard'];

function Tile({ label, value, sub, tint, tone = '' }: { label: string; value: string; sub?: string; tint: string; tone?: string }) {
  return (
    <section className={`card tint tint-${tint} p-4`}>
      <div className="text-[11px] font-bold uppercase tracking-wider text-muted">{label}</div>
      <div className={`num mt-1 text-xl font-extrabold ${tone}`}>{value}</div>
      {sub && <div className="mt-0.5 text-[11px] text-muted">{sub}</div>}
    </section>
  );
}

/** Belanja insidentil kasir dari lacinya sendiri + histori. Owner lihat semua, kasir lihat miliknya. */
export function BayarLaciTab() {
  const { can, user } = useAuth();
  const [range, setRange] = useState<DateRange>(() => rangeFor('semua'));
  const q = useQuery({ queryKey: ['lacibayar', range.from, range.to], queryFn: () => api<BayarData>('lacibayar.list', { from: range.from, to: range.to }) });
  const ks = useKasSaldo();
  const laciSaya = ks.data?.find((a) => a.jenis === 'laci' && a.user_id === String(user?.id || ''));
  const [form, setForm] = useState(false);
  const [cek, setCek] = useState<CekTarget | null>(null);
  const [del, setDel] = useState<BayarRow | null>(null);
  const d = q.data;
  const semua = !!d?.semua;

  const cols: ColumnDef<BayarRow, any>[] = [
    { accessorKey: 'nomor', header: 'No.', meta: { hideOnCard: true }, cell: (c) => <span className="num text-xs text-muted">{c.getValue()}</span> },
    { accessorKey: 'tanggal', header: 'Tanggal', cell: (c) => <span className="num whitespace-nowrap">{tgl(c.getValue())}<span className="block text-[11px] text-muted">{tglJam(c.row.original.waktu).slice(-5)}</span></span> },
    ...(semua ? [{ accessorKey: 'kasir_nama', header: 'Kasir', meta: { filter: 'select' }, cell: (c: { getValue: () => any }) => <b>{c.getValue()}</b> } as ColumnDef<BayarRow, any>] : []),
    { accessorKey: 'keterangan', header: 'Untuk apa', cell: (c) => <span>{c.getValue()}</span> },
    { accessorKey: 'kategori_label', header: 'Kategori', meta: { filter: 'select' }, cell: (c) => <span className="pill pill-mute">{c.getValue()}</span> },
    { accessorKey: 'nominal', header: 'Nominal', meta: { align: 'right', money: true, total: true }, cell: (c) => <b className="num">{nf(c.getValue())}</b> },
    { accessorKey: 'saldo_setelah', header: 'Saldo laci stlh', meta: { align: 'right', money: true, hideOnCard: true }, cell: (c) => <span className="num text-muted">{nf(c.getValue())}</span> },
    { id: 'cek', accessorFn: (r) => r.cek_status || 'perlu', header: 'Cek owner', meta: { filter: 'select', filterLabel: (v: unknown) => ({ perlu: 'Perlu dicek', sesuai: 'Sesuai', bermasalah: 'Bermasalah' } as Record<string, string>)[String(v)] || String(v) },
      cell: (c) => {
        const r = c.row.original;
        if (r.cek_status) return <span className={`pill ${r.cek_status === 'sesuai' ? 'pill-ok' : 'pill-bad'}`} title={r.cek_catatan || ''}>{r.cek_status === 'sesuai' ? 'Sesuai' : 'Bermasalah'}{r.cek_oleh ? ` · ${r.cek_oleh}` : ''}</span>;
        if (!d?.bisa_cek) return <span className="pill pill-warn">Perlu dicek</span>;
        const t = { tabel: 'laci_payments', id: r.id, judul: r.keterangan, nominal: r.nominal };
        return <span className="flex gap-1"><button className="btn btn-sm px-2 text-xs" onClick={() => setCek({ ...t, status: 'sesuai' })}>Sesuai</button><button className="btn btn-sm px-2 text-xs text-bad" onClick={() => setCek({ ...t, status: 'bermasalah' })}>Bermasalah</button></span>;
      } },
    ...(d?.bisa_hapus ? [{ id: 'aksi', header: '', enableSorting: false, meta: { noExport: true, hideOnCard: true }, cell: (c: { row: { original: BayarRow } }) => <button className="btn btn-ghost btn-sm px-1.5 text-bad" aria-label="Hapus" onClick={(e) => { e.stopPropagation(); setDel(c.row.original); }}><Trash2 size={14} /></button> } as ColumnDef<BayarRow, any>] : []),
  ];

  return (
    <div className="flex flex-col gap-4">
      {laciSaya ? (
        <section className="card flex flex-wrap items-center gap-3 p-4">
          <span className="grid h-10 w-10 place-items-center rounded-lg bg-emerald-500/15 text-emerald-600 dark:text-emerald-300"><Wallet size={20} /></span>
          <div className="flex-1"><b>Belanja cepat dari laci saya</b><div className="text-xs text-muted">Saldo {laciSaya.nama} saat ini <b className={laciSaya.saldo < 0 ? 'text-bad' : 'text-ink'}>{rp(laciSaya.saldo)}</b>. Untuk beli bahan dsb. tanpa perlu owner — tercatat &amp; dicek owner.</div></div>
          <button id="bl-buka" className="btn btn-primary" disabled={laciSaya.saldo <= 0} onClick={() => setForm(true)}><HandCoins size={16} />Bayar dari laci</button>
        </section>
      ) : null}

      <div className="grid grid-cols-2 gap-3 lg:grid-cols-4">
        <Tile tint="orange" label="Belanja laci (bulan ini)" value={rp(d?.total_bulan || 0)} sub={`${(d?.rows || []).filter((r) => r.tanggal.startsWith(ymd().slice(0, 7))).length} transaksi`} />
        <Tile tint="blue" label="Total (periode)" value={rp(d?.total || 0)} sub={`${d?.rows.length || 0} transaksi`} />
        <Tile tint="purple" label="Perlu dicek owner" value={String(d?.perlu_cek || 0)} sub="belum ditandai" tone={d?.perlu_cek ? 'text-amber-600 dark:text-amber-400' : ''} />
        {semua && <Tile tint="green" label="Kasir belanja" value={`${d?.kasir_count || 0} orang`} sub="pada periode ini" />}
      </div>

      <DataTable<BayarRow> data={d?.rows || []} loading={q.isLoading} columns={cols} title="Belanja_laci" storageKey={semua ? 'lacibayar-owner' : 'lacibayar-kasir'}
        initialSort={[{ id: 'tanggal', desc: true }]} canExport={can('kas', 'ekspor')} exportSubtitle={periodeLabel(range.from, range.to)}
        searchPlaceholder="Cari keterangan, kasir…" emptyText="Belum ada belanja dari laci pada periode ini."
        toolbar={<DateRangeFilter value={range} onChange={setRange} id="bl-range" />}
        cardTitle={(r) => <span className="flex justify-between gap-2"><span>{(semua ? r.kasir_nama + ' · ' : '') + r.kategori_label}</span><span className="num">{rp(r.nominal)}</span></span>} />
      <p className="text-[11px] text-muted">Uang keluar langsung dari laci kasir yang bersangkutan, jadi saldo laci &amp; setoran otomatis menyesuaikan. Tiap belanja ditandai perlu dicek owner.</p>

      {form && laciSaya && <FormBayar laci={laciSaya} onClose={() => setForm(false)} />}
      {cek && <CekModal t={cek} onClose={() => setCek(null)} />}
      <Modal open={!!del} onClose={() => setDel(null)} size="sm" title="Hapus belanja laci?" subtitle={del ? `${del.keterangan} · ${rp(del.nominal)} · ${tgl(del.tanggal)}` : undefined}
        footer={<><button className="btn" onClick={() => setDel(null)}>Batal</button><DeleteBtn row={del} onDone={() => setDel(null)} /></>}>
        <p className="text-sm text-muted">Belanja akan dihapus dan saldo laci kembali. Alasan tercatat di log.</p>
      </Modal>
    </div>
  );
}

function DeleteBtn({ row, onDone }: { row: BayarRow | null; onDone: () => void }) {
  const qc = useQueryClient();
  const toast = useToast();
  const [alasan, setAlasan] = useState('');
  const m = useMutation({
    mutationFn: () => api('lacibayar.delete', { id: row!.id, alasan }),
    onSuccess: () => { INVALIDATE.forEach((k) => qc.invalidateQueries({ queryKey: [k] })); toast('Belanja laci dihapus'); onDone(); },
  });
  return (
    <div className="flex w-full flex-col gap-2">
      <Field label="Alasan (wajib)"><input id="bl-alasan" className="input" value={alasan} onChange={(e) => setAlasan(e.target.value)} /></Field>
      <ErrorBox error={m.error} />
      <button className="btn btn-danger self-end" disabled={!alasan.trim() || m.isPending} onClick={() => m.mutate()}>Hapus</button>
    </div>
  );
}

function FormBayar({ laci, onClose }: { laci: KasSaldo; onClose: () => void }) {
  const qc = useQueryClient();
  const toast = useToast();
  const [nominal, setNominal] = useState('');
  const [ket, setKet] = useState('');
  const [kategori, setKategori] = useState('bahan');
  const [pw, setPw] = useState('');
  const n = numIn(nominal);
  const kurang = n > laci.saldo;
  const m = useMutation({
    mutationFn: () => api('lacibayar.create', { nominal: n, keterangan: ket, kategori, password: pw }),
    onSuccess: () => { INVALIDATE.forEach((k) => qc.invalidateQueries({ queryKey: [k] })); toast(`Belanja ${rp(n)} dari ${laci.nama} dicatat`); onClose(); },
  });
  return (
    <Modal open onClose={onClose} size="sm" title="Bayar dari laci saya" subtitle={`${laci.nama} · saldo ${rp(laci.saldo)}`}
      footer={<><button className="btn" onClick={onClose}>Batal</button><button id="bl-ok" className="btn btn-primary" disabled={!n || kurang || !ket.trim() || !pw || m.isPending} onClick={() => m.mutate()}><HandCoins size={15} />Bayar {n ? rp(n) : ''}</button></>}>
      <div className="flex flex-col gap-3">
        <div>
          <Field label="Nominal (Rp)"><input id="bl-nominal" className="input num text-right text-xl font-bold" inputMode="numeric" autoFocus placeholder="0" value={nominal ? nf(n) : ''} onChange={(e) => setNominal(e.target.value)} /></Field>
          {n > 0 && <div className={`mt-1 flex justify-between text-xs ${kurang ? 'font-semibold text-bad' : 'text-muted'}`}><span>{laci.nama} setelah bayar</span><b className="num">{kurang ? 'saldo laci tidak cukup' : rp(laci.saldo - n)}</b></div>}
        </div>
        <Field label="Untuk apa (wajib)"><input id="bl-ket" className="input" placeholder="mis. beli tinta + kertas, stok habis" value={ket} onChange={(e) => setKet(e.target.value)} /></Field>
        <Field label="Kategori">
          <div className="flex flex-wrap gap-2">
            {KATEGORI.map(([k, l]) => <button key={k} type="button" className={`chip ${kategori === k ? 'border-brand bg-brand/15 text-brand' : 'text-muted hover:border-muted'}`} onClick={() => setKategori(k)}>{l}</button>)}
          </div>
        </Field>
        <Field label="Password Anda (verifikasi)">
          <div className="relative"><KeyRound size={15} className="pointer-events-none absolute left-3 top-1/2 -translate-y-1/2 text-muted" />
            <input id="bl-pw" type="password" autoComplete="current-password" className="input pl-9" placeholder="Masukkan password login" value={pw} onChange={(e) => setPw(e.target.value)} /></div>
        </Field>
        <p className="rounded-lg border border-amber-200 bg-amber-50 px-3 py-2 text-xs text-amber-900 dark:border-amber-500/30 dark:bg-amber-500/10 dark:text-amber-200">Uang langsung keluar dari laci Anda. Owner &amp; keuangan mendapat notifikasi dan akan mengecek.</p>
        <ErrorBox error={m.error} />
      </div>
    </Modal>
  );
}
