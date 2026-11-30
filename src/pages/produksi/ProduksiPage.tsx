import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { AlertTriangle, CheckCheck, ChevronDown, ChevronRight, Clock, Download, FileText, LayoutGrid, Play, RefreshCw, RotateCcw, Search, Table2 } from 'lucide-react';
import { useMemo, useState } from 'react';
import { PageHeader } from '@/components/ui/Field';
import { useToast } from '@/components/ui/Toast';
import { exportXlsx } from '@/components/table/exportXlsx';
import { api } from '@/lib/api';
import { useAuth } from '@/auth/AuthContext';
import { CUT_SIZES, namaSisi } from '@/lib/pricing';
import { nf, tglJam, ymd } from '@/lib/format';
import { OrderDetailModal } from '@/pages/order/OrderDetailModal';

interface Item {
  id: string; order_id: string; nomor: string; tanggal: string; order_created: string; customer: string; fo: string; desain: string; janji_selesai: string; catatan: string; status_bayar: string;
  nama_produk: string; keterangan: string; qty: number; sisi: number; klik: number; ukuran_cutting: number; jenis_harga: string; kertas_sendiri?: boolean; mesin_id: string; mesin_nama: string;
  status_produksi: 'antrian' | 'proses' | 'selesai'; operator: string; selesai_at: string; updated_at: string; diambil?: boolean; tgl_ambil?: string;
}
type Status = 'antrian' | 'proses' | 'selesai' | 'diambil';
const COLS = [
  { key: 'antrian' as const, label: 'Antrian', tone: 'tint-blue', dot: '#4a90e2' },
  { key: 'proses' as const, label: 'Proses', tone: 'tint-amber', dot: '#e8a33a' },
  { key: 'selesai' as const, label: 'Selesai', tone: 'tint-green', dot: '#3aa76d' },
];
const TONE: Record<string, string> = { antrian: 'tint-blue', proses: 'tint-amber', selesai: 'tint-green', diambil: 'tint-mute' };
const MKEY = 'fortuner-produksi-mesin';
const PRESETS: [string, string][] = [['hari_ini', 'Hari ini'], ['kemarin', 'Kemarin'], ['7hari', '7 hari terakhir'], ['bulan_ini', 'Bulan ini'], ['custom', 'Rentang…']];
const addD = (n: number) => { const d = new Date(); d.setDate(d.getDate() + n); return d; };
const stOf = (i: Item): Status => (i.status_produksi === 'selesai' && i.diambil ? 'diambil' : i.status_produksi);

/** Papan produksi per mesin. Dua tampilan: Kanban (geser status) & Tabel (read-only, aksi per baris). */
export function ProduksiPage() {
  const { can } = useAuth();
  const qc = useQueryClient();
  const toast = useToast();

  const [view, setView] = useState<'kanban' | 'tabel'>('kanban');
  const [mesin, setMesin] = useState(() => { try { return localStorage.getItem(MKEY) || ''; } catch { return ''; } });
  const [search, setSearch] = useState('');
  const [preset, setPreset] = useState('hari_ini');
  const [cFrom, setCFrom] = useState(ymd());
  const [cTo, setCTo] = useState(ymd());
  const [statusF, setStatusF] = useState<'' | Status>('');
  const [open, setOpen] = useState('');
  const [expand, setExpand] = useState<Set<string>>(new Set());
  const [laci, setLaci] = useState(false);
  const [focus, setFocus] = useState<'' | Status>('');
  const [page, setPage] = useState(1);
  const [size, setSize] = useState<number | 'semua'>(25);

  const range = useMemo(() => {
    const t = ymd();
    if (preset === 'kemarin') { const y = ymd(addD(-1)); return { from: y, to: y }; }
    if (preset === '7hari') return { from: ymd(addD(-6)), to: t };
    if (preset === 'bulan_ini') { const d = new Date(); return { from: ymd(new Date(d.getFullYear(), d.getMonth(), 1)), to: t }; }
    if (preset === 'custom') return { from: cFrom, to: cTo };
    return { from: t, to: t };
  }, [preset, cFrom, cTo]);

  const q = useQuery({ queryKey: ['produksi', range.from, range.to], queryFn: () => api<Item[]>('production.list', { from: range.from, to: range.to }), refetchInterval: 20_000 });
  const move = useMutation({
    mutationFn: (v: { ids: string[]; status: string }) => api('production.move', { item_ids: v.ids, status: v.status }),
    onMutate: async (v) => {
      await qc.cancelQueries({ queryKey: ['produksi'] });
      const prev = qc.getQueryData<Item[]>(['produksi', range.from, range.to]);
      qc.setQueryData<Item[]>(['produksi', range.from, range.to], (d) => (d || []).map((i) => (v.ids.includes(i.id) ? { ...i, status_produksi: v.status as Item['status_produksi'] } : i)));
      return { prev };
    },
    onError: (e, _v, ctx) => { if (ctx?.prev) qc.setQueryData(['produksi', range.from, range.to], ctx.prev); toast((e as Error).message, 'err'); },
    onSettled: () => { qc.invalidateQueries({ queryKey: ['produksi'] }); qc.invalidateQueries({ queryKey: ['orders'] }); },
  });
  const canMove = can('produksi', 'ubah');
  const canAmbil = can('order', 'ubah');
  const now = Date.now();

  const all = q.data || [];
  const mName = useMemo(() => Object.fromEntries(all.map((i) => [i.mesin_id, i.mesin_nama])), [all]);
  const chips = useMemo(() => {
    const c: Record<string, number> = {};
    all.forEach((i) => { if (stOf(i) === 'antrian' || stOf(i) === 'proses') c[i.mesin_id] = (c[i.mesin_id] || 0) + 1; });
    const ids = Array.from(new Set(all.map((i) => i.mesin_id)));
    return ids.map((id) => ({ id, nama: mName[id] || 'Tanpa mesin', n: c[id] || 0 })).sort((a, b) => b.n - a.n);
  }, [all, mName]);

  const term = search.trim().toLowerCase();
  const base = all.filter((i) => (!mesin || i.mesin_id === mesin) && (!term || `${i.nomor} ${i.customer} ${i.nama_produk} ${i.keterangan}`.toLowerCase().includes(term)));
  const late = (i: Item) => i.janji_selesai && i.status_produksi !== 'selesai' && Date.parse(i.janji_selesai) < now;
  const soon = (i: Item) => i.janji_selesai && i.status_produksi !== 'selesai' && !late(i) && Date.parse(i.janji_selesai) - now < 3 * 3600e3;
  const sortKey = (i: Item) => (i.janji_selesai || '9999') + i.order_created;
  const byCol = (k: Status) => base.filter((i) => stOf(i) === k).sort((a, b) => k === 'selesai' || k === 'diambil' ? (b.selesai_at || '').localeCompare(a.selesai_at || '') : sortKey(a).localeCompare(sortKey(b)));

  // infografis (dari filter mesin+cari+tanggal, sebelum filter status)
  const info = useMemo(() => {
    let antr = 0, pros = 0, sel = 0, amb = 0, tl = 0, klik = 0;
    base.forEach((i) => {
      const s = stOf(i); klik += i.klik || 0;
      if (s === 'antrian') antr++; else if (s === 'proses') pros++; else if (s === 'selesai') sel++; else amb++;
      if (late(i)) tl++;
    });
    return { antr, pros, sel, amb, tl, klik };
  }, [base]);

  const setM = (v: string) => { setMesin(v); try { localStorage.setItem(MKEY, v); } catch { /* abaikan */ } };
  const toggleExp = (id: string) => setExpand((s) => { const n = new Set(s); n.has(id) ? n.delete(id) : n.add(id); return n; });
  // klik infografis → sorot kolom kanban yang sesuai (klik lagi = lepas)
  const focusCol = (k: Status) => { setView('kanban'); if (k === 'diambil') setLaci(true); setFocus((f) => (f === k ? '' : k)); };

  // badge angka ala notif WhatsApp: merah menyala + putih
  const CountBadge = ({ n }: { n: number }) => (
    <span className={`num inline-flex h-5 min-w-[20px] items-center justify-center rounded-full px-1.5 text-xs leading-none shadow-sm ${n > 0 ? 'bg-bad font-extrabold text-white' : 'bg-sunk font-bold text-muted'}`}>{n}</span>
  );

  // aksi kontekstual (dipakai kanban & tabel)
  const actions = (i: Item) => {
    const s = stOf(i);
    if (s === 'antrian') return canMove ? [{ label: 'Mulai', icon: Play, primary: true, on: () => move.mutate({ ids: [i.id], status: 'proses' }) }] : [];
    if (s === 'proses') return canMove ? [
      { label: 'Selesai', icon: CheckCheck, primary: true, on: () => move.mutate({ ids: [i.id], status: 'selesai' }) },
      { label: 'Ke antrian', icon: RotateCcw, on: () => move.mutate({ ids: [i.id], status: 'antrian' }) },
    ] : [];
    if (s === 'selesai') return [
      ...(canAmbil ? [{ label: 'Serahkan', icon: CheckCheck, primary: true, on: () => setOpen(i.order_id) }] : []),
      ...(canMove ? [{ label: 'Batal selesai', icon: RotateCcw, on: () => move.mutate({ ids: [i.id], status: 'proses' }) }] : []),
    ];
    return [{ label: 'Detail', icon: FileText, on: () => setOpen(i.order_id) }];
  };

  const JanjiBadge = ({ i }: { i: Item }) => i.janji_selesai && i.status_produksi !== 'selesai'
    ? <span className={`inline-flex items-center gap-1 rounded-md px-1.5 py-0.5 text-[11px] font-bold ${late(i) ? 'bg-bad/10 text-bad' : soon(i) ? 'bg-warn/15 text-warn' : 'bg-sunk text-muted'}`}>{late(i) ? <AlertTriangle size={11} /> : <Clock size={11} />}{late(i) ? 'Terlambat ' : ''}{tglJam(i.janji_selesai)}</span>
    : i.diambil ? <span className="text-[11px] text-muted">diambil {tglJam(i.tgl_ambil || '')}</span>
      : i.status_produksi === 'selesai' ? <span className="text-[11px] text-ok">selesai {tglJam(i.selesai_at)}</span> : <span className="text-[11px] text-muted">—</span>;

  // ---- kartu ringkas (kanban) ----
  const Card = ({ i }: { i: Item }) => {
    const ex = expand.has(i.id);
    return (
      <div className={`kanban-card tint ${TONE[stOf(i)]} rounded-xl border p-2.5 shadow-sm ${late(i) ? 'ring-2 ring-bad/50' : soon(i) ? 'ring-2 ring-warn/40' : ''}`}>
        <button className="flex w-full items-center gap-1.5 text-left" onClick={() => toggleExp(i.id)}>
          {ex ? <ChevronDown size={13} className="shrink-0 text-muted" /> : <ChevronRight size={13} className="shrink-0 text-muted" />}
          <span className="truncate font-bold leading-snug">{namaSisi(i.nama_produk, i.sisi)}{i.jenis_harga === 'cutting' ? ` · ${CUT_SIZES[i.ukuran_cutting]}` : ''}</span>
          {!mesin && <span className="ml-auto shrink-0 font-mono text-[10px] uppercase text-brand">{mName[i.mesin_id] || '–'}</span>}
        </button>
        <div className="mt-1 flex items-center gap-2 pl-[18px] text-xs text-muted">
          <button className="font-mono font-bold text-ink hover:text-brand" onClick={() => setOpen(i.order_id)}>{i.nomor}</button>
          <span className="num">{nf(i.qty)} lbr{i.klik !== i.qty ? ` · ${nf(i.klik)} klik` : ''}</span>
          {i.kertas_sendiri && <span className="rounded bg-warn/15 px-1 text-[9px] font-bold text-warn">KS</span>}
          <span className="ml-auto"><JanjiBadge i={i} /></span>
        </div>
        {ex && (
          <div className="mt-2 flex flex-col gap-1 border-t border-line/70 pl-[18px] pt-2 text-xs text-muted">
            <span className="truncate">{i.customer} · FO {i.fo}</span>
            {i.desain && <span className="flex items-center gap-1 truncate"><FileText size={12} className="shrink-0" />{i.desain}</span>}
            {i.keterangan && <span>{i.keterangan}</span>}
            {i.catatan && <span className="rounded bg-sunk px-1.5 py-1 text-ink">{i.catatan}</span>}
            {i.status_produksi !== 'antrian' && i.operator && <span>{i.status_produksi === 'selesai' ? 'Selesai oleh ' : 'Dikerjakan '}{i.operator}</span>}
          </div>
        )}
        {(() => { const a = actions(i); return a.length ? (
          <div className="mt-2.5 flex gap-1.5 pl-[18px]">
            {a.map((b, k) => <button key={k} className={`btn btn-sm ${b.primary ? 'btn-primary flex-1' : 'btn-ghost'}`} disabled={move.isPending} onClick={b.on}><b.icon size={13} />{b.primary || a.length === 1 ? b.label : ''}</button>)}
          </div>
        ) : null; })()}
      </div>
    );
  };

  // ---- tabel ----
  const tableRows = base.filter((i) => !statusF || stOf(i) === statusF).sort((a, b) => sortKey(a).localeCompare(sortKey(b)));
  const total = tableRows.length;
  const per = size === 'semua' ? total || 1 : size;
  const pageN = Math.min(page, Math.max(1, Math.ceil(total / per)));
  const pageRows = tableRows.slice((pageN - 1) * per, pageN * per);
  const exportX = () => {
    const rows = tableRows.map((i) => ({
      'No Nota': i.nomor, Produk: namaSisi(i.nama_produk, i.sisi), Konsumen: i.customer, FO: i.fo, Mesin: i.mesin_nama,
      Qty: i.qty, Klik: i.klik, 'Kertas konsumen': i.kertas_sendiri ? 'Ya' : '', 'Janji selesai': i.janji_selesai, Status: ({ antrian: 'Antrian', proses: 'Proses', selesai: 'Selesai', diambil: 'Diambil' } as Record<string, string>)[stOf(i)],
      Selesai: i.selesai_at, Diambil: i.tgl_ambil || '', Keterangan: i.keterangan,
    }));
    exportXlsx(rows, `Produksi_${range.from}_sd_${range.to}.xlsx`, 'Produksi', { title: `Produksi ${range.from} s/d ${range.to}` });
  };
  const ST_PILL: Record<Status, string> = { antrian: 'bg-brand/10 text-brand', proses: 'bg-warn/15 text-warn', selesai: 'bg-ok/10 text-ok', diambil: 'bg-sunk text-muted' };
  const ST_LBL: Record<Status, string> = { antrian: 'Antrian', proses: 'Proses', selesai: 'Selesai', diambil: 'Diambil' };

  return (
    <>
      <div className="flex flex-wrap items-center gap-3">
        <PageHeader title="Produksi" desc="Item dari nota FO masuk ke antrian mesinnya. Kanban untuk kerja; Tabel untuk lihat banyak & cari cepat — keduanya data yang sama." />
        <div className="ml-auto flex rounded-lg bg-sunk p-0.5">
          <button className={`flex items-center gap-1.5 rounded-md px-3 py-1.5 text-sm font-bold ${view === 'kanban' ? 'bg-surface shadow' : 'text-muted'}`} onClick={() => setView('kanban')}><LayoutGrid size={15} />Kanban</button>
          <button className={`flex items-center gap-1.5 rounded-md px-3 py-1.5 text-sm font-bold ${view === 'tabel' ? 'bg-surface shadow' : 'text-muted'}`} onClick={() => setView('tabel')}><Table2 size={15} />Tabel</button>
        </div>
      </div>

      {/* infografis — klik untuk menyorot kolom kanban yang sesuai */}
      <div className="my-3 grid grid-cols-2 gap-2.5 sm:grid-cols-3 lg:grid-cols-6">
        <Stat n={info.antr} l="Antrian" c="text-brand" active={focus === 'antrian'} onClick={() => focusCol('antrian')} />
        <Stat n={info.pros} l="Sedang proses" active={focus === 'proses'} onClick={() => focusCol('proses')} />
        <Stat n={info.sel} l="Selesai belum diambil" c="text-ok" active={focus === 'selesai'} onClick={() => focusCol('selesai')} />
        <Stat n={info.tl} l="Terlambat janji" bad />
        <Stat n={info.amb} l="Diambil (periode)" active={focus === 'diambil'} onClick={() => focusCol('diambil')} />
        <Stat n={info.klik} l="Total klik" />
      </div>

      {/* toolbar */}
      <div className="mb-3 flex flex-wrap items-center gap-2">
        <button className={`chip ${!mesin ? 'border-ink bg-ink text-canvas' : 'hover:border-muted'}`} onClick={() => setM('')}>Semua mesin <span className="num">{info.antr + info.pros}</span></button>
        {chips.map((c) => <button key={c.id} className={`chip ${mesin === c.id ? 'border-ink bg-ink text-canvas' : 'hover:border-muted'}`} onClick={() => setM(c.id)}>{c.nama} <span className="num">{c.n}</span></button>)}
        {view === 'tabel' && (
          <select className="input h-9 w-auto py-0 text-sm" value={statusF} onChange={(e) => { setStatusF(e.target.value as Status | ''); setPage(1); }}>
            <option value="">Semua status</option>{(['antrian', 'proses', 'selesai', 'diambil'] as Status[]).map((s) => <option key={s} value={s}>{ST_LBL[s]}</option>)}
          </select>
        )}
        <select className="input h-9 w-auto py-0 text-sm" value={preset} onChange={(e) => { setPreset(e.target.value); setPage(1); }}>{PRESETS.map(([v, l]) => <option key={v} value={v}>{l}</option>)}</select>
        {preset === 'custom' && <><input type="date" className="input h-9 w-auto py-0 text-sm" value={cFrom} max={cTo} onChange={(e) => setCFrom(e.target.value)} /><input type="date" className="input h-9 w-auto py-0 text-sm" value={cTo} min={cFrom} max={ymd()} onChange={(e) => setCTo(e.target.value)} /></>}
        <div className="relative ml-auto w-full sm:w-60">
          <Search size={15} className="pointer-events-none absolute left-3 top-1/2 -translate-y-1/2 text-muted" />
          <input id="produksi-cari" className="input pl-9" placeholder="Cari nota, konsumen, produk…" value={search} onChange={(e) => { setSearch(e.target.value); setPage(1); }} />
        </div>
        {view === 'tabel' && <button className="btn btn-excel" onClick={exportX} disabled={!total}><Download size={15} />Export Excel</button>}
        <button className="btn btn-ghost" onClick={() => q.refetch()} title="Muat ulang"><RefreshCw size={15} className={q.isFetching ? 'animate-spin' : ''} /></button>
      </div>

      {q.isLoading ? <div className="card p-6 text-sm text-muted">Memuat antrian…</div> : view === 'kanban' ? (
        <>
          {/* laci Diambil — di atas kolom kerja, default tertutup */}
          <div className={`mb-4 rounded-2xl border bg-surface transition ${focus === 'diambil' ? 'border-ink ring-2 ring-ink' : 'border-line'}`}>
            <button className="flex w-full items-center gap-2 px-4 py-3 text-left" onClick={() => setLaci((v) => !v)}>
              {laci ? <ChevronDown size={16} /> : <ChevronRight size={16} />}
              <span className="font-bold">Diambil</span><CountBadge n={byCol('diambil').length} />
              <span className="ml-2 hidden text-xs text-muted sm:inline">sudah diserahkan ke konsumen · periode {range.from === range.to ? range.from : `${range.from} s/d ${range.to}`}</span>
              <button className="ml-auto shrink-0 text-xs font-bold text-brand" onClick={(e) => { e.stopPropagation(); setView('tabel'); setStatusF('diambil'); }}>Lihat semua di tabel →</button>
            </button>
            {laci && (
              <div className="grid gap-2 border-t border-line p-3 sm:grid-cols-2 lg:grid-cols-3">
                {!byCol('diambil').length && <div className="p-3 text-sm text-muted">Belum ada yang diambil pada periode ini.</div>}
                {byCol('diambil').map((i) => (
                  <button key={i.id} className="flex items-center gap-2 rounded-lg border border-line bg-sunk/40 px-3 py-2 text-left text-sm hover:bg-sunk" onClick={() => setOpen(i.order_id)}>
                    <span className="font-mono text-xs font-bold">{i.nomor}</span>
                    <span className="truncate">{namaSisi(i.nama_produk, i.sisi)} · {i.customer}</span>
                    <span className="ml-auto shrink-0 text-[11px] text-muted">{tglJam(i.tgl_ambil || '')}</span>
                  </button>
                ))}
              </div>
            )}
          </div>
          <div className="grid grid-cols-1 gap-4 md:grid-cols-3">
            {COLS.map((c) => {
              const list = byCol(c.key);
              const dim = focus && focus !== c.key;
              return (
                <section key={c.key} className={`flex min-w-0 flex-col gap-2.5 rounded-2xl bg-sunk/70 p-3 transition ${focus === c.key ? 'ring-2 ring-ink' : ''} ${dim ? 'opacity-50' : ''}`}>
                  <div className="flex items-center justify-between px-1">
                    <span className={`pill tint tint-text border ${c.tone}`}>{c.label}</span>
                    <CountBadge n={list.length} />
                  </div>
                  {!list.length && <div className="rounded-xl border border-dashed border-line p-6 text-center text-sm text-muted">Kosong</div>}
                  {list.map((i) => <Card key={i.id} i={i} />)}
                </section>
              );
            })}
          </div>
        </>
      ) : (
        // ---- TABEL ----
        <div className="card overflow-hidden p-0">
          <div className="overflow-x-auto">
            <table className="tbl w-full min-w-[820px] text-sm">
              <thead><tr className="text-[11px] uppercase tracking-wide text-muted">
                {['No Nota', 'Produk', 'Konsumen · FO', 'Mesin', 'Qty/Klik', 'Janji', 'Status', 'Aksi'].map((h) => <th key={h} className="whitespace-nowrap px-3 py-2.5 text-left font-bold">{h}</th>)}
              </tr></thead>
              <tbody>
                {!pageRows.length && <tr><td colSpan={8} className="p-6 text-center text-muted">Tidak ada item.</td></tr>}
                {pageRows.map((i) => { const a = actions(i); const s = stOf(i); return (
                  <tr key={i.id} className="border-t border-line align-middle">
                    <td className="px-3 py-2"><button className="font-mono text-xs font-bold hover:text-brand" onClick={() => setOpen(i.order_id)}>{i.nomor}</button></td>
                    <td className="px-3 py-2"><span className="font-semibold">{namaSisi(i.nama_produk, i.sisi)}</span>{i.kertas_sendiri && <span className="ml-1.5 rounded bg-warn/15 px-1 text-[9px] font-bold text-warn">KS</span>}{i.keterangan && <div className="text-xs text-muted">{i.keterangan}</div>}</td>
                    <td className="px-3 py-2">{i.customer}<div className="text-xs text-muted">FO {i.fo}</div></td>
                    <td className="px-3 py-2 text-xs">{i.mesin_nama || '–'}</td>
                    <td className="num px-3 py-2 text-right">{nf(i.qty)}<div className="text-xs text-muted">{nf(i.klik)} klik</div></td>
                    <td className="px-3 py-2"><JanjiBadge i={i} /></td>
                    <td className="px-3 py-2"><span className={`rounded-full px-2 py-0.5 text-[11px] font-bold ${ST_PILL[s]}`}>{ST_LBL[s]}</span></td>
                    <td className="px-3 py-2"><div className="flex gap-1.5">{a.slice(0, 1).map((b, k) => <button key={k} className={`btn btn-sm ${b.primary ? 'btn-primary' : ''}`} disabled={move.isPending} onClick={b.on}><b.icon size={13} />{b.label}</button>)}</div></td>
                  </tr>
                ); })}
              </tbody>
            </table>
          </div>
          <div className="flex flex-wrap items-center gap-3 border-t border-line bg-sunk/50 px-4 py-2.5 text-sm text-muted">
            <span>Menampilkan <b className="text-ink">{total ? (pageN - 1) * per + 1 : 0}–{Math.min(pageN * per, total)}</b> dari <b className="text-ink">{total}</b></span>
            <label className="flex items-center gap-1.5">Tampil
              <select className="input h-8 w-auto py-0 text-sm" value={String(size)} onChange={(e) => { setSize(e.target.value === 'semua' ? 'semua' : Number(e.target.value)); setPage(1); }}>
                {['25', '50', '100', 'semua'].map((s) => <option key={s} value={s}>{s === 'semua' ? 'Semua' : s}</option>)}
              </select>
            </label>
            {size !== 'semua' && total > per && (
              <div className="ml-auto flex items-center gap-1">
                <button className="btn btn-ghost btn-sm" disabled={pageN <= 1} onClick={() => setPage(pageN - 1)}>‹</button>
                <span className="px-2 font-bold text-ink">{pageN} / {Math.ceil(total / per)}</span>
                <button className="btn btn-ghost btn-sm" disabled={pageN >= Math.ceil(total / per)} onClick={() => setPage(pageN + 1)}>›</button>
              </div>
            )}
          </div>
        </div>
      )}
      {open && <OrderDetailModal orderId={open} onClose={() => { setOpen(''); q.refetch(); }} />}
    </>
  );
}

function Stat({ n, l, c, bad, active, onClick }: { n: number; l: string; c?: string; bad?: boolean; active?: boolean; onClick?: () => void }) {
  const cls = `card px-3.5 py-2.5 text-left transition ${bad ? 'border-bad/30 bg-bad/5' : ''} ${onClick ? 'cursor-pointer hover:border-muted hover:shadow' : ''} ${active ? 'border-ink ring-2 ring-ink' : ''}`;
  const inner = (<>
    <div className={`text-xl font-extrabold leading-none ${bad ? 'text-bad' : c || ''}`}>{nf(n)}</div>
    <div className="mt-1 text-[11px] font-semibold leading-tight text-muted">{l}</div>
  </>);
  return onClick ? <button type="button" className={cls} onClick={onClick}>{inner}</button> : <div className={cls}>{inner}</div>;
}
