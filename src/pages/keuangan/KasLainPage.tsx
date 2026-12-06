import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { ArrowDownCircle, ArrowUpCircle, Plus, Trash2 } from 'lucide-react';
import { useState } from 'react';
import type { ColumnDef } from '@tanstack/react-table';
import { DataTable } from '@/components/table/DataTable';
import { DateRangeFilter, rangeFor, periodeLabel, type DateRange } from '@/components/table/DateRangeFilter';
import { Modal } from '@/components/ui/Modal';
import { ErrorBox, Field, PageHeader, Switch } from '@/components/ui/Field';
import { useToast } from '@/components/ui/Toast';
import { SumberKas } from '@/components/SumberKas';
import { api } from '@/lib/api';
import { useAuth } from '@/auth/AuthContext';
import { nf, rp, tgl, tglJam, ymd } from '@/lib/format';

interface Entry { id: string; nomor: string; tanggal: string; jenis: 'masuk' | 'keluar'; kategori: string; keterangan: string; nominal: number; method_id: string; method_nama: string; non_beban: boolean; oleh: string; created_at: string }
const numIn = (s: string) => Number(String(s).replace(/[^\d]/g, '')) || 0;

export function KasLainPage() {
  const { can } = useAuth();
  const [tab, setTab] = useState<'masuk' | 'keluar'>('masuk');
  return (
    <div className="space-y-4">
      <PageHeader title="Pendapatan & Pengeluaran Lain" desc="Catat uang masuk di luar penjualan dan uang keluar di luar pembelian/beban rutin — memengaruhi saldo kas/bank langsung." />
      <div className="flex gap-1 border-b border-line">
        <button onClick={() => setTab('masuk')} className={`-mb-px flex items-center gap-2 border-b-2 px-4 py-2.5 text-sm font-bold ${tab === 'masuk' ? 'border-brand text-brand' : 'border-transparent text-muted hover:text-ink'}`}><ArrowDownCircle size={16} />Pendapatan</button>
        <button onClick={() => setTab('keluar')} className={`-mb-px flex items-center gap-2 border-b-2 px-4 py-2.5 text-sm font-bold ${tab === 'keluar' ? 'border-brand text-brand' : 'border-transparent text-muted hover:text-ink'}`}><ArrowUpCircle size={16} />Pengeluaran</button>
      </div>
      {tab === 'masuk' ? <TabTable key="masuk" jenis="masuk" canAdd={can('kas_lain', 'tambah')} canExport={can('kas_lain', 'ekspor')} canDel={can('kas_lain', 'hapus')} />
        : <TabTable key="keluar" jenis="keluar" canAdd={can('kas_lain', 'tambah')} canExport={can('kas_lain', 'ekspor')} canDel={can('kas_lain', 'hapus')} />}
    </div>
  );
}

function TabTable({ jenis, canAdd, canExport, canDel }: { jenis: 'masuk' | 'keluar'; canAdd: boolean; canExport: boolean; canDel: boolean }) {
  const [range, setRange] = useState<DateRange>(() => rangeFor('bulan_ini'));
  const [form, setForm] = useState<Entry | 'new' | null>(null);
  const q = useQuery({ queryKey: ['cashlain', jenis], queryFn: () => api<Entry[]>('cashlain.list', { jenis }) });
  const masuk = jenis === 'masuk';
  const rows = q.data || [];
  const cols: ColumnDef<Entry, any>[] = [
    { accessorKey: 'nomor', header: 'No.', cell: (c) => <span className="font-mono text-xs font-semibold">{c.getValue()}</span> },
    { accessorKey: 'tanggal', header: 'Tanggal', cell: (c) => <span className="whitespace-nowrap">{tgl(c.getValue())}</span> },
    { accessorKey: 'keterangan', header: 'Keterangan', cell: (c) => <span>{c.getValue() || <span className="text-muted">—</span>}</span> },
    { accessorKey: 'kategori', header: 'Kategori', cell: (c) => c.getValue() ? <span className="rounded bg-sunk px-2 py-0.5 text-xs">{c.getValue()}</span> : <span className="text-muted">—</span> },
    { accessorKey: 'method_nama', header: masuk ? 'Masuk ke' : 'Dibayar dari' },
    ...(!masuk ? [{ id: 'sifat', accessorFn: (r: Entry) => (r.non_beban ? 'Pelunasan hutang' : 'Beban'), header: 'Sifat', cell: (c: any) => <span className={`rounded px-2 py-0.5 text-[11px] font-semibold ${c.row.original.non_beban ? 'bg-re/15 text-re' : 'bg-sunk text-muted'}`} style={c.row.original.non_beban ? { color: 'rgb(120 100 220)', background: 'rgb(120 100 220 / 0.14)' } : undefined}>{c.getValue()}</span>, meta: { label: 'Sifat' } }] : []),
    { accessorKey: 'nominal', header: 'Nominal', meta: { align: 'right', money: true }, cell: (c) => <b className={`num ${masuk ? 'text-ok' : 'text-bad'}`}>{masuk ? '+' : '−'} {nf(c.getValue())}</b> },
  ];
  const total = rows.reduce((a, r) => a + r.nominal, 0);
  return (
    <div className="space-y-3">
      <DataTable<Entry> data={rows} loading={q.isLoading} columns={cols} title={masuk ? 'Pendapatan_lain' : 'Pengeluaran_lain'} storageKey={`kaslain-${jenis}`} dateField="tanggal"
        canExport={canExport} exportSubtitle={periodeLabel(range.from, range.to)} searchPlaceholder="Cari no, keterangan, kategori…" emptyText={`Belum ada ${masuk ? 'pendapatan' : 'pengeluaran'} lain.`}
        onRowClick={canAdd ? (r) => setForm(r) : undefined}
        toolbar={<div className="flex items-center gap-2"><DateRangeFilter value={range} onChange={setRange} id={`kl-${jenis}`} />{canAdd && <button className="btn btn-primary btn-sm whitespace-nowrap" onClick={() => setForm('new')}><Plus size={15} />Tambah {masuk ? 'pendapatan' : 'pengeluaran'}</button>}</div>} />
      <div className="flex justify-end px-1 text-sm"><span className="text-muted">Total tampil:&nbsp;</span><b className={`num ${masuk ? 'text-ok' : 'text-bad'}`}>{rp(total)}</b></div>

      <div className="rounded-xl border border-dashed border-line bg-surface p-3.5 text-[12px] leading-relaxed text-muted">
        <b className="text-ink">Alur form ini memengaruhi apa saja:</b>
        {masuk ? (
          <ul className="mt-1 list-disc space-y-0.5 pl-5">
            <li><b className="text-ink">Saldo bertambah</b> di Kas/Bank yang dipilih pada "Masuk ke".</li>
            <li>Tercatat sebagai <b className="text-ink">Pendapatan lain</b> (akun 4900) di <b className="text-ink">Laba Rugi</b> & <b className="text-ink">Buku Besar</b> — <b className="text-ink">tidak</b> menambah angka omzet penjualan.</li>
            <li>Muncul di <b className="text-ink">Riwayat keuangan</b> dan ikut filter tanggal.</li>
          </ul>
        ) : (
          <ul className="mt-1 list-disc space-y-0.5 pl-5">
            <li><b className="text-ink">Saldo berkurang</b> di Kas/Bank yang dipilih pada "Dibayar dari".</li>
            <li>Jika <b className="text-ink">Pelunasan hutang (non-beban)</b> dinyalakan → mengurangi <b className="text-ink">Hutang lain-lain</b> (akun 2190), <b className="text-ink">tidak</b> masuk beban Laba Rugi (karena bebannya sudah diakui periode lalu).</li>
            <li>Jika dimatikan → tercatat sebagai <b className="text-ink">Beban lain-lain</b> (akun 6950) di Laba Rugi periode ini.</li>
            <li>Muncul di <b className="text-ink">Buku Besar</b> & <b className="text-ink">Riwayat keuangan</b>, ikut filter tanggal.</li>
          </ul>
        )}
      </div>

      {form && <EntryModal jenis={jenis} entry={form === 'new' ? null : form} canDel={canDel} onClose={() => setForm(null)} />}
    </div>
  );
}

function EntryModal({ jenis, entry, canDel, onClose }: { jenis: 'masuk' | 'keluar'; entry: Entry | null; canDel: boolean; onClose: () => void }) {
  const qc = useQueryClient();
  const toast = useToast();
  const masuk = jenis === 'masuk';
  const [f, setF] = useState({ tanggal: entry?.tanggal || ymd(), keterangan: entry?.keterangan || '', kategori: entry?.kategori || '', nominal: entry ? String(entry.nominal) : '', method_id: entry?.method_id || '', non_beban: entry?.non_beban ?? false });
  const [confirmDel, setConfirmDel] = useState(false);
  const set = (k: keyof typeof f, v: unknown) => setF((s) => ({ ...s, [k]: v }));
  const total = numIn(f.nominal);
  const invalidate = () => { qc.invalidateQueries({ queryKey: ['cashlain', jenis] }); qc.invalidateQueries({ queryKey: ['kas-saldo'] }); qc.invalidateQueries({ queryKey: ['dashboard'] }); };
  const save = useMutation({
    mutationFn: () => api('cashlain.save', { entry: { id: entry?.id, jenis, tanggal: f.tanggal, keterangan: f.keterangan.trim(), kategori: f.kategori.trim(), nominal: total, method_id: f.method_id, non_beban: f.non_beban } }),
    onSuccess: () => { invalidate(); toast(entry ? 'Perubahan disimpan' : `${masuk ? 'Pendapatan' : 'Pengeluaran'} dicatat`); onClose(); },
    onError: (e) => toast((e as Error).message || 'Gagal menyimpan', 'err'),
  });
  const remove = useMutation({
    mutationFn: () => api('cashlain.delete', { id: entry!.id }),
    onSuccess: () => { invalidate(); toast('Data dihapus'); onClose(); },
    onError: (e) => toast((e as Error).message || 'Gagal menghapus', 'err'),
  });
  const ok = total > 0 && f.method_id;
  return (
    <Modal open onClose={onClose} title={`${entry ? 'Ubah' : 'Tambah'} ${masuk ? 'pendapatan lain' : 'pengeluaran lain'}`} subtitle={masuk ? 'Uang masuk di luar penjualan' : 'Uang keluar di luar pembelian/beban rutin'}
      footer={<div className="flex w-full items-center justify-between">
        <span>{entry && canDel && <button className="btn btn-ghost text-bad" onClick={() => setConfirmDel(true)}><Trash2 size={15} />Hapus</button>}</span>
        <span className="flex gap-2"><button className="btn" onClick={onClose}>Batal</button><button className={`btn ${masuk ? 'btn-primary' : 'btn-primary'}`} disabled={!ok || save.isPending} onClick={() => save.mutate()}>{save.isPending ? 'Menyimpan…' : 'Simpan'}</button></span>
      </div>}>
      {save.isError && <ErrorBox error={save.error as Error} />}
      <div className="flex flex-col gap-3">
        <Field label="Tanggal"><input id="kl-tgl" type="date" className="input" max={ymd()} value={f.tanggal} onChange={(e) => set('tanggal', e.target.value)} /></Field>
        <Field label="Keterangan"><input id="kl-ket" className="input" autoFocus placeholder={masuk ? 'mis. Pelunasan invoice November dari CV Sejahtera' : 'mis. Bayar sisa hutang bahan bulan Oktober'} value={f.keterangan} onChange={(e) => set('keterangan', e.target.value)} /></Field>
        <Field label="Kategori"><input id="kl-kat" className="input" placeholder={masuk ? 'mis. Pendapatan bulan lalu, sewa, bunga' : 'mis. Pelunasan hutang, sumbangan'} value={f.kategori} onChange={(e) => set('kategori', e.target.value)} /></Field>
        <Field label="Nominal (Rp)"><input id="kl-nom" className="input num text-right text-xl font-bold" inputMode="numeric" placeholder="0" value={f.nominal ? nf(total) : ''} onChange={(e) => set('nominal', e.target.value)} /></Field>
        <SumberKas id="kl-akun" label={masuk ? 'Masuk ke (Kas / Bank)' : 'Dibayar dari (Kas / Bank)'} value={f.method_id} onChange={(v) => set('method_id', v)} nominal={masuk ? 0 : total} />
        {!masuk && <Switch id="kl-nonbeban" checked={f.non_beban} onChange={(v) => set('non_beban', v)} label={<span><b>Pelunasan hutang (non-beban)</b><span className="block text-xs text-muted">Nyala = uang keluar tapi tidak dihitung sebagai beban bulan ini (melunasi kewajiban lama).</span></span>} />}
        {entry && <p className="text-[11px] text-muted">Dibuat {entry.created_at ? tglJam(entry.created_at) : '—'}{entry.oleh ? ` · oleh ${entry.oleh}` : ''} · {entry.nomor}</p>}
      </div>
      {confirmDel && (
        <Modal open onClose={() => setConfirmDel(false)} size="sm" title="Hapus data ini?" subtitle={`${entry?.nomor} · ${rp(entry?.nominal || 0)}`}
          footer={<div className="flex justify-end gap-2"><button className="btn" onClick={() => setConfirmDel(false)}>Batal</button><button className="btn btn-primary" style={{ background: 'rgb(240 110 110)', borderColor: 'rgb(240 110 110)' }} disabled={remove.isPending} onClick={() => remove.mutate()}>{remove.isPending ? 'Menghapus…' : 'Ya, hapus'}</button></div>}>
          <p className="text-sm text-muted">Entri akan dihapus dan saldo kas/bank otomatis menyesuaikan.</p>
        </Modal>
      )}
    </Modal>
  );
}
