import { useState } from 'react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { AlertTriangle, Check, Loader2, Package, Search, X } from 'lucide-react';
import { PageHeader, Field, ErrorBox } from '@/components/ui/Field';
import { useToast } from '@/components/ui/Toast';
import { api } from '@/lib/api';
import { nf, rp, tgl, ymd } from '@/lib/format';

interface Meta {
  machines: { id: string; nama: string }[];
  materials: { id: string; nama: string; satuan: string; stok: number; harga: number | null }[];
  penyebab: { key: string; label: string }[];
  lihat_harga: boolean;
}
interface FoundOrder { id: string; nomor: string; tanggal: string; customer_id: string; customer_nama: string; tipe: string; ringkas: string; items: { id: string; nama: string; product_id: string }[] }
interface RejectRow { id: string; tanggal: string; jenis: string; mesin: string; operator: string; nomor: string; customer_nama: string; penyebab_label: string; kertas: string; jumlah: number; sumber: string; kerugian: number | null; keterangan: string; created_at: string }

const SEG = 'flex-1 rounded-lg border px-3 py-2.5 text-left text-sm font-bold transition';

export function RejectPage() {
  const qc = useQueryClient();
  const toast = useToast();
  const today = ymd();
  const meta = useQuery({ queryKey: ['reject-meta'], queryFn: () => api<Meta>('reject.meta'), retry: 0 });
  const list = useQuery({ queryKey: ['reject-list', today], queryFn: () => api<{ rows: RejectRow[] }>('reject.list', { from: today, to: today }), retry: 0 });

  const [jenis, setJenis] = useState<'produksi' | 'operator'>('produksi');
  const [mesin, setMesin] = useState('');
  const [order, setOrder] = useState<FoundOrder | null>(null);
  const [itemId, setItemId] = useState('');
  const [penyebab, setPenyebab] = useState('hasil_rusak');
  const [jumlah, setJumlah] = useState('');
  const [material, setMaterial] = useState('');
  const [sumber, setSumber] = useState<'toko' | 'konsumen'>('toko');
  const [ket, setKet] = useState('');
  const [q, setQ] = useState('');

  const found = useQuery({ queryKey: ['reject-find', q], queryFn: () => api<{ orders: FoundOrder[] }>('reject.findOrder', { q }), enabled: q.trim().length >= 2, retry: 0 });
  const mat = meta.data?.materials.find((m) => m.id === material);
  const jml = Math.round(Number(jumlah)) || 0;
  const kerugian = sumber === 'toko' && mat && mat.harga != null ? jml * mat.harga : 0;
  const sisaStok = mat ? mat.stok - (sumber === 'toko' ? jml : 0) : null;

  const save = useMutation({
    mutationFn: () => api('reject.create', { jenis, tanggal: today, mesin_id: mesin, order_id: order?.id || '', order_item_id: itemId, penyebab, jumlah: jml, material_id: material, sumber, keterangan: ket }),
    onSuccess: () => {
      toast('Kesalahan cetak tercatat.');
      setJumlah(''); setKet(''); setItemId(''); setOrder(null); setQ('');
      qc.invalidateQueries({ queryKey: ['reject-meta'] });
      qc.invalidateQueries({ queryKey: ['reject-list'] });
      qc.invalidateQueries({ queryKey: ['stock'] });
    },
  });

  const canSave = !!mesin && jml >= 1 && (jenis === 'operator' || !!order) && (sumber === 'konsumen' || !!material) && !save.isPending;

  if (meta.isLoading) return <div className="card h-80 animate-pulse" />;

  return (
    <div className="flex flex-col gap-4">
      <PageHeader title="Kesalahan Cetak" desc="Operator mencatat cetakan bermasalah (reject). Kertas toko memotong stok & tercatat sebagai kerugian bahan; kertas konsumen (KS) hanya dicatat." />
      <ErrorBox error={meta.error} />

      <div className="grid gap-4 lg:grid-cols-[1.4fr_1fr]">
        {/* ---- FORM ---- */}
        <div className="card flex flex-col gap-4">
          <div className="grid grid-cols-2 gap-3">
            <Field label="Tanggal"><div className="input bg-sunk">{tgl(today)}</div></Field>
            <Field label="Mesin">
              <select className="input" value={mesin} onChange={(e) => setMesin(e.target.value)}>
                <option value="">— pilih mesin —</option>
                {meta.data?.machines.map((m) => <option key={m.id} value={m.id}>{m.nama}</option>)}
              </select>
            </Field>
          </div>

          <Field label="Jenis kesalahan">
            <div className="flex gap-2">
              <button type="button" className={`${SEG} ${jenis === 'produksi' ? 'border-brand bg-brand/5 text-brand' : 'border-line text-muted'}`} onClick={() => setJenis('produksi')}>
                Kesalahan produksi (terkait nota)<span className="block text-[11px] font-semibold text-muted">cetak ulang/rusak pada order konsumen</span>
              </button>
              <button type="button" className={`${SEG} ${jenis === 'operator' ? 'border-brand bg-brand/5 text-brand' : 'border-line text-muted'}`} onClick={() => { setJenis('operator'); setOrder(null); setItemId(''); }}>
                Kelalaian operator (tanpa nota)<span className="block text-[11px] font-semibold text-muted">cetak berlebih, salah setting, dll</span>
              </button>
            </div>
          </Field>

          {jenis === 'produksi' && (
            <Field label="Nota / konsumen terkait">
              {order ? (
                <div className="flex items-center gap-3 rounded-lg border border-line bg-sunk/60 px-3 py-2.5">
                  <div className="grid h-8 w-8 place-items-center rounded-lg bg-brand/10 text-brand">🧾</div>
                  <div className="min-w-0 flex-1"><b className="font-mono text-sm">{order.nomor}</b><div className="truncate text-xs text-muted">{order.customer_nama} <span className={order.tipe === 'reseller' ? 'tag-r' : 'tag-e'}>{order.tipe === 'reseller' ? '01' : '02'}</span> · {order.ringkas}</div></div>
                  <button className="btn btn-sm" onClick={() => { setOrder(null); setItemId(''); }}><X size={14} />Ganti</button>
                </div>
              ) : (
                <div className="relative">
                  <div className="flex items-center gap-2 rounded-lg border border-line px-3"><Search size={15} className="text-muted" /><input className="w-full bg-transparent py-2.5 text-sm outline-none" placeholder="Cari nomor nota atau nama konsumen…" value={q} onChange={(e) => setQ(e.target.value)} /></div>
                  {q.trim().length >= 2 && (
                    <div className="mt-1 max-h-64 overflow-auto rounded-lg border border-line bg-surface shadow-lg">
                      {found.isFetching && <div className="px-3 py-3 text-xs text-muted">Mencari…</div>}
                      {found.data?.orders.length === 0 && !found.isFetching && <div className="px-3 py-3 text-xs text-muted">Nota tidak ditemukan.</div>}
                      {found.data?.orders.map((o) => (
                        <button key={o.id} className="flex w-full items-center gap-2 border-b border-line px-3 py-2 text-left last:border-0 hover:bg-sunk" onClick={() => { setOrder(o); setItemId(o.items[0]?.id || ''); setQ(''); }}>
                          <span className="font-mono text-xs font-bold">{o.nomor}</span>
                          <span className="truncate text-xs text-muted">{o.customer_nama} · {o.ringkas}</span>
                        </button>
                      ))}
                    </div>
                  )}
                </div>
              )}
              {order && order.items.length > 1 && (
                <select className="input mt-2 text-sm" value={itemId} onChange={(e) => setItemId(e.target.value)}>
                  {order.items.map((it) => <option key={it.id} value={it.id}>{it.nama}</option>)}
                </select>
              )}
            </Field>
          )}

          <div className="grid grid-cols-2 gap-3">
            <Field label="Penyebab">
              <select className="input" value={penyebab} onChange={(e) => setPenyebab(e.target.value)}>
                {meta.data?.penyebab.map((p) => <option key={p.key} value={p.key}>{p.label}</option>)}
              </select>
            </Field>
            <Field label="Jumlah lembar"><input className="input num text-right" inputMode="numeric" value={jumlah} placeholder="0" onChange={(e) => setJumlah(e.target.value.replace(/[^\d]/g, ''))} /></Field>
          </div>

          <div className="grid grid-cols-2 gap-3">
            <Field label="Jenis kertas" hint={sumber === 'konsumen' ? 'opsional untuk kertas konsumen' : undefined}>
              <select className="input" value={material} onChange={(e) => setMaterial(e.target.value)}>
                <option value="">— pilih kertas —</option>
                {meta.data?.materials.map((m) => <option key={m.id} value={m.id}>{m.nama} ({nf(m.stok)} {m.satuan})</option>)}
              </select>
            </Field>
            <Field label="Sumber kertas">
              <div className="flex gap-2">
                <button type="button" className={`${SEG} ${sumber === 'toko' ? 'border-ok bg-ok/5 text-ok' : 'border-line text-muted'}`} onClick={() => setSumber('toko')}>Kertas toko<span className="block text-[11px] font-semibold">potong stok</span></button>
                <button type="button" className={`${SEG} ${sumber === 'konsumen' ? 'border-ink bg-sunk text-ink' : 'border-line text-muted'}`} onClick={() => setSumber('konsumen')}>Kertas konsumen (KS)<span className="block text-[11px] font-semibold text-muted">dicatat saja</span></button>
              </div>
            </Field>
          </div>

          <Field label="Keterangan"><input className="input" value={ket} placeholder="mis. warna meleset, dicetak ulang" onChange={(e) => setKet(e.target.value)} /></Field>

          <ErrorBox error={save.error} />
          <div className="flex justify-end gap-2">
            <button className="btn btn-primary" disabled={!canSave} onClick={() => save.mutate()}>{save.isPending ? <Loader2 size={16} className="animate-spin" /> : <AlertTriangle size={16} />}Simpan kesalahan</button>
          </div>
        </div>

        {/* ---- DAMPAK + LIST ---- */}
        <div className="flex flex-col gap-4">
          <div className="rounded-2xl bg-ink p-4 text-canvas">
            <div className="mb-2 text-[11px] font-bold uppercase tracking-wide text-canvas/50">Dampak saat disimpan</div>
            {sumber === 'toko' ? (
              <>
                <Row ic={<Package size={15} />} l={<>Stok <b>{mat?.nama || 'kertas'}</b> berkurang</>} r={<span className="text-bad">−{nf(jml)} lbr</span>} />
                {mat && <Row l={<span className="text-canvas/50">Sisa stok</span>} r={<span>{nf(sisaStok || 0)} {mat.satuan}</span>} />}
                {meta.data?.lihat_harga && <Row ic={<span>💸</span>} l="Kerugian bahan" r={<span className="text-warn">{rp(kerugian)}</span>} />}
              </>
            ) : (
              <Row ic={<span>📄</span>} l="Kertas konsumen (KS)" r={<span className="text-canvas/60">tidak potong stok</span>} />
            )}
            {jenis === 'produksi' && order && <Row ic={<span>👤</span>} l={<>Masuk riwayat <b>{order.customer_nama}</b></>} r={<Check size={15} className="text-ok" />} />}
            <Row ic={<span>🖨️</span>} l="Masuk rekap operator" r={<Check size={15} className="text-ok" />} />
          </div>

          <div className="card">
            <h3 className="mb-2 text-sm font-bold">Reject hari ini</h3>
            {list.isLoading && <div className="h-20 animate-pulse rounded-lg bg-sunk" />}
            {list.data && list.data.rows.length === 0 && <p className="text-xs text-muted">Belum ada catatan hari ini.</p>}
            <div className="flex flex-col gap-2">
              {list.data?.rows.map((r) => (
                <div key={r.id} className="flex items-center gap-3 border-b border-line pb-2 text-sm last:border-0">
                  <span className="rounded-md bg-bad/10 px-2 py-0.5 text-xs font-bold text-bad">{nf(r.jumlah)} lbr</span>
                  <div className="min-w-0 flex-1">
                    <div className="truncate font-semibold">{r.penyebab_label}</div>
                    <div className="truncate text-[11px] text-muted">{r.mesin} · {r.nomor ? `${r.nomor} · ${r.customer_nama}` : 'tanpa nota'} · {r.sumber === 'toko' ? r.kertas || 'kertas toko' : 'kertas konsumen'}</div>
                  </div>
                  {r.kerugian != null && r.kerugian > 0 && <span className="num text-xs text-warn">{rp(r.kerugian)}</span>}
                </div>
              ))}
            </div>
          </div>
        </div>
      </div>
    </div>
  );
}

function Row({ ic, l, r }: { ic?: React.ReactNode; l: React.ReactNode; r: React.ReactNode }) {
  return <div className="flex items-center gap-2 py-1 text-sm"><span className="w-5 text-center">{ic}</span><span>{l}</span><span className="ml-auto font-bold">{r}</span></div>;
}
