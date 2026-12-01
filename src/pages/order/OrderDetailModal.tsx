import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { Ban, CloudOff, HandCoins, PackageCheck, Pencil, Printer, ReceiptText, Undo2 } from 'lucide-react';
import { useState } from 'react';
import { Modal } from '@/components/ui/Modal';
import { ErrorBox, Field } from '@/components/ui/Field';
import { useToast } from '@/components/ui/Toast';
import { printReceipt, shopOf, tipeLabel, type ReceiptData, type ReceiptShop } from '@/components/Receipt';
import { ReceiptModal } from '@/components/ReceiptModal';
import { drawerForCash, paperWidth } from '@/platform/printer';
import { api } from '@/lib/api';
import { useAuth } from '@/auth/AuthContext';
import { newClientId, posCache } from '@/lib/offline';
import { useSettings } from '@/lib/queries';
import { CUT_SIZES, namaSisi } from '@/lib/pricing';
import { nf, rp, tgl, tglJam, ymd } from '@/lib/format';
import type { OrderDetail } from '@/types';
import { Money } from '@/components/ui/Money';
import { noPendek, jenisLabel } from '@/lib/jenis';
import { BatalModal, CancelDecideModal, CN_STATUS, useInvalidateBatal } from '@/components/Pembatalan';

export const BAYAR: Record<string, [string, string]> = { lunas: ['Lunas', 'pill-ok'], dp: ['DP', 'pill-warn'], belum: ['Belum bayar', 'pill-bad'], batal: ['Batal', 'pill-mute'] };
export const PRODUKSI: Record<string, [string, string]> = { antrian: ['Antrian', 'pill-brand'], proses: ['Proses', 'pill-warn'], selesai: ['Selesai', 'pill-ok'], batal: ['Batal', 'pill-mute'] };
const numIn = (s: string) => Number(String(s).replace(/[^\d]/g, '')) || 0;
const sortPays = <T extends { created_at: string; tanggal: string }>(l: T[]) => [...l].sort((a, b) => (a.created_at || a.tanggal).localeCompare(b.created_at || b.tanggal));

export function OrderDetailModal({ orderId, onClose }: { orderId: string; onClose: () => void }) {
  const { can } = useAuth();
  const qc = useQueryClient();
  const toast = useToast();
  const settings = useSettings();
  const q = useQuery({ queryKey: ['order', orderId], queryFn: () => api<OrderDetail>('orders.get', { order_id: orderId }) });
  const [panel, setPanel] = useState<'' | 'bayar' | 'ambil'>('');
  const [batalOpen, setBatalOpen] = useState(false);
  const [cnId, setCnId] = useState('');
  const invBatal = useInvalidateBatal();
  const [nominalIn, setNominalIn] = useState('');
  const [diterimaIn, setDiterimaIn] = useState('');
  const [methodId, setMethodId] = useState('');
  const [alasan, setAlasan] = useState('');
  const [payId, setPayId] = useState(() => newClientId('pmt'));
  const [rcpt, setRcpt] = useState<ReceiptData | null>(null);
  const [editPay, setEditPay] = useState('');
  const [editMethod, setEditMethod] = useState('');
  const canKoreksi = can('kasir.koreksi_metode', 'ubah');

  const depSaldo = q.data?.deposit_saldo || 0;
  const methodList = [...(q.data?.payment_methods || []), ...(depSaldo > 0 ? [{ id: 'deposit', nama: `Deposit (saldo ${rp(depSaldo)})`, jenis: 'deposit' }] : [])];
  const after = (msg: string) => { qc.invalidateQueries({ queryKey: ['orders'] }); qc.invalidateQueries({ queryKey: ['dashboard'] }); toast(msg); setPanel(''); setAlasan(''); };
  const setData = (d: OrderDetail) => qc.setQueryData(['order', orderId], d);

  const pay = useMutation({
    mutationFn: () => api<OrderDetail>('orders.pay', { order_id: orderId, payment_id: payId, nominal: numIn(nominalIn), method_id: methodId }),
    onSuccess: (d) => {
      setData(d); if (isTunai) drawerForCash(); after(d.order.sisa <= 0 ? 'Nota lunas' : 'Pembayaran dicatat'); setPayId(newClientId('pmt'));
      const list = sortPays(d.payments); const i = list.findIndex((p) => p.id === payId);
      if (i >= 0) setRcpt({ ...kwitansiOf(d, i), ulang: false, diterima: isTunai && numIn(diterimaIn) > 0 ? numIn(diterimaIn) : undefined, kembalian: isTunai ? Math.max(0, numIn(diterimaIn) - list[i].nominal) : 0 });
    },
  });
  const ambil = useMutation({
    mutationFn: (diambil: boolean) => api<OrderDetail>('orders.ambil', { order_id: orderId, diambil, alasan }),
    onSuccess: (d) => { setData(d); after(d.order.status_ambil === 'diambil' ? 'Ditandai sudah diambil' : 'Status diambil dibatalkan'); },
  });
  const keDeposit = useMutation({
    mutationFn: () => api<OrderDetail>('order.lebih_ke_deposit', { order_id: orderId }),
    onSuccess: (d) => { setData(d); invBatal(); after('Kelebihan bayar disimpan sebagai deposit'); },
  });
  const koreksi = useMutation({
    mutationFn: (v: { payment_id: string; method_id: string }) => api<OrderDetail>('payment.metode', v),
    onSuccess: (d) => { setData(d); setEditPay(''); after('Metode pembayaran dikoreksi'); },
  });

  const d = q.data;
  const o = d?.order;
  const isTunai = methodList.find((m) => m.id === methodId)?.jenis === 'tunai';
  const nominal = numIn(nominalIn);
  const kembali = isTunai && numIn(diterimaIn) > nominal ? numIn(diterimaIn) - nominal : 0;
  const shop: ReceiptShop = shopOf(settings.data);
  const width = paperWidth(posCache.get()?.device?.lebar_kertas);

  const base = (dd: OrderDetail): Omit<ReceiptData, 'jenis' | 'payments' | 'sisa' | 'waktu' | 'cs'> => {
    const oo = dd.order;
    return {
      nomor: oo.nomor, customer: oo.customer_nama || '', tipe: tipeLabel(oo.customer_tipe), telp: oo.customer_telp, offline: oo.dibuat_offline, total: oo.total, item_count: dd.items.length,
      items: dd.items.map((i) => ({ nama: i.nama_produk, keterangan: i.keterangan, qty: i.qty, sisi: i.sisi, jenis: i.jenis_harga, ukuran: i.jenis_harga === 'cutting' ? i.ukuran_cutting : null, harga: i.harga_satuan, subtotal: i.subtotal })),
    };
  };
  /** Kwitansi untuk pembayaran ke-(i+1): nominal pembayaran itu saja, merujuk ke nota. */
  const kwitansiOf = (dd: OrderDetail, i: number): ReceiptData => {
    const list = sortPays(dd.payments);
    const p = list[i];
    const sebelumnya = list.slice(0, i).reduce((a, x) => a + x.nominal, 0);
    const jenis = (dd.payment_methods || methodList).find((m) => m.id === p.method_id)?.jenis;
    return {
      ...base(dd), jenis: 'kwitansi', ulang: true, waktu: p.created_at || p.tanggal, cs: (p.kasir_nama || '').split(' ')[0], kw_no: `KW-${noPendek(dd.order.nomor, dd.order.customer_tipe)}-${i + 1}`, ke: i + 1,
      metode: p.method_nama, metode_jenis: jenis, catatan: p.catatan, sebelumnya, payments: [{ label: `Bayar ${p.method_nama || ''}`, nominal: p.nominal }],
      sisa: Math.max(0, dd.order.total - sebelumnya - p.nominal),
    };
  };
  /** Nota/SPK dengan status terkini (BELUM DIBAYAR / DP / LUNAS). */
  const reprint = () => {
    if (!d || !o) return;
    setRcpt({
      ...base(d), jenis: 'spk', waktu: o.created_at, cs: (o.cs_nama || '').split(' ')[0], csLabel: 'FO', ulang: true, catatan: o.catatan, desain: o.desain, janji_selesai: o.janji_selesai,
      payments: d.payments.map((p) => ({ label: p.method_nama || '', nominal: p.nominal })), sisa: Math.max(0, o.sisa),
    });
  };

  if (rcpt) {
    return (
      <ReceiptModal d={rcpt} shop={shop} width={width} waTemplate={rcpt.jenis === 'kwitansi' ? settings.data?.wa_pesan_kwitansi : settings.data?.wa_pesan_spk}
        title={<span className="font-mono">{rcpt.jenis === 'kwitansi' ? rcpt.kw_no : rcpt.nomor}</span>} subtitle={rcpt.jenis === 'kwitansi' ? `Kwitansi pembayaran ke-${rcpt.ke} · ${rcpt.customer}` : `Nota/SPK · ${rcpt.customer}`}
        printLabel={rcpt.jenis === 'kwitansi' ? 'Cetak kwitansi' : 'Cetak nota / SPK'} onPrint={() => printReceipt(rcpt, shop, width)} closeLabel="Kembali" onClose={() => setRcpt(null)} />
    );
  }

  return (
    <Modal open onClose={onClose} size="lg"
      title={o ? <span className="font-mono">{o.nomor}</span> : 'Memuat nota…'}
      subtitle={o ? <>{tglJam(o.created_at)} · {o.customer_nama} ({jenisLabel(o.customer_tipe)}) · CS {o.cs_nama}</> : undefined}>
      {q.isLoading && <p className="text-sm text-muted">Memuat…</p>}
      <ErrorBox error={q.error} />
      {d && o && (
        <div className="flex flex-col gap-5">
          <div className="flex flex-wrap gap-2">
            <span className={`pill ${BAYAR[o.status_bayar]?.[1]}`}>{BAYAR[o.status_bayar]?.[0]}</span>
            <span className={`pill ${o.status_ambil === 'diambil' ? 'pill-ok' : 'pill-mute'}`}>{o.status_ambil === 'diambil' ? `Diambil ${tglJam(o.tgl_ambil)}` : 'Belum diambil'}</span>
            {o.dibuat_offline && <span className="pill pill-warn"><CloudOff size={11} />Dibuat offline</span>}
            {o.batal && <span className="pill pill-bad">Dibatalkan: {o.alasan_batal}</span>}
            {o.status_batal && <span className="pill pill-bad">{o.status_batal === 'penuh' ? 'Batal penuh' : 'Batal sebagian'}{o.alasan_batal ? ` · ${o.alasan_batal}` : ''}</span>}
            {d.pembatalan?.some((x) => x.status === 'menunggu') && <span className="pill pill-warn">Pengajuan pembatalan menunggu persetujuan</span>}
          </div>
          {(o.catatan || o.desain || o.janji_selesai) && (
            <div className="flex flex-col gap-1 rounded-lg bg-sunk px-3 py-2 text-sm">
              {o.desain && <div><span className="text-muted">File desain:</span> {o.desain}</div>}
              {o.janji_selesai && <div><span className="text-muted">Janji selesai:</span> {tglJam(o.janji_selesai)}</div>}
              {o.catatan && <div><span className="text-muted">Catatan:</span> {o.catatan}</div>}
            </div>
          )}

          <div className="overflow-x-auto rounded-xl border border-line">
            <table className="tbl w-full min-w-[560px] text-[13px]">
              <thead><tr className="bg-sunk text-[11px] uppercase tracking-wider text-muted">
                <th className="px-3 py-2 text-left">Item</th><th className="px-3 py-2 text-right">Jml</th><th className="px-3 py-2 text-right">Harga</th><th className="px-3 py-2 text-right">Subtotal</th><th className="px-3 py-2 text-left">Produksi</th>
              </tr></thead>
              <tbody>
                {d.items.map((i) => (
                  <tr key={i.id} className="border-t border-line">
                    <td className="px-3 py-2">
                      <div className="font-semibold">{namaSisi(i.nama_produk, i.sisi)}{i.jenis_harga === 'cutting' ? ` · ${CUT_SIZES[i.ukuran_cutting]}` : ''}</div>
                      <div className="text-xs text-muted">{[i.keterangan, i.mesin_nama, i.harga_manual ? 'harga manual' : ''].filter(Boolean).join(' · ')}</div>
                    </td>
                    <td className="num px-3 py-2 text-right">{nf(i.qty)}{(i.qty_batal || 0) > 0 && <span className="block text-xs text-bad">{nf(i.qty_batal!)} batal</span>}</td>
                    <td className="num px-3 py-2 text-right"><Money v={i.harga_satuan} /></td>
                    <td className="num px-3 py-2 text-right font-semibold"><Money v={i.subtotal} /></td>
                    <td className="px-3 py-2"><span className={`pill ${PRODUKSI[i.status_produksi]?.[1]}`}>{PRODUKSI[i.status_produksi]?.[0]}</span></td>
                  </tr>
                ))}
              </tbody>
              <tfoot>
                <tr className="border-t-2 border-ink/70 font-bold"><td className="px-3 py-2" colSpan={3}>Total</td><td className="num px-3 py-2 text-right"><Money v={o.total} /></td><td /></tr>
                {!!o.batal_nilai && <tr><td className="px-3 py-1 text-muted" colSpan={3}>Dibatalkan (dokumen pembatalan)</td><td className="num px-3 py-1 text-right text-bad">− <Money v={o.batal_nilai} /></td><td /></tr>}
                <tr><td className="px-3 py-1 text-muted" colSpan={3}>Terbayar{o.dikembalikan ? ` (setelah ${rp(o.dikembalikan)} dikembalikan)` : ''}</td><td className="num px-3 py-1 text-right"><Money v={o.terbayar} /></td><td /></tr>
                <tr className="font-bold"><td className="px-3 py-1.5" colSpan={3}>{o.sisa < 0 ? 'Lebih bayar' : 'Sisa'}</td><td className={`num px-3 py-1.5 text-right ${o.sisa > 0 ? 'text-bad' : o.sisa < 0 ? 'text-warn' : 'text-ok'}`}><Money v={Math.abs(o.sisa)} /></td><td /></tr>
              </tfoot>
            </table>
          </div>

          {o.sisa < 0 && (
            <div className="flex flex-wrap items-center gap-2 rounded-xl border border-warn/40 bg-warn/5 px-3 py-2.5 text-sm">
              {d.refund_jalan?.length
                ? <span>Refund {d.refund_jalan.map((r) => `${r.nomor} ${rp(r.nominal)} (${r.cara})`).join(', ')} siap dibayar di menu Keuangan → Deposit Konsumen.</span>
                : <><span className="flex-1">Konsumen lebih bayar {rp(-o.sisa)}.</span>{(can('kasir', 'tambah') || can('pembatalan', 'ubah')) && <button id="od-ke-deposit" className="btn btn-sm" disabled={keDeposit.isPending} onClick={() => keDeposit.mutate()}>Simpan sebagai deposit</button>}</>}
            </div>
          )}
          {!!d.pembatalan?.length && (
            <div>
              <h3 className="mb-2 text-sm font-bold">Pembatalan</h3>
              <ul className="divide-y divide-line rounded-xl border border-line text-sm">
                {d.pembatalan.map((x) => (
                  <li key={x.id} className="flex cursor-pointer flex-wrap items-center gap-x-3 gap-y-1 px-3 py-2 hover:bg-sunk" onClick={() => setCnId(x.id)}>
                    <span className="font-mono text-xs">{x.nomor}</span><span className={`pill ${CN_STATUS[x.status]?.[1]}`}>{CN_STATUS[x.status]?.[0]}</span>
                    <span className="text-xs text-muted">{x.jenis === 'penuh' ? 'penuh' : 'sebagian'} · {x.diajukan} · "{x.alasan}"</span>
                    <span className="num ml-auto font-bold">{rp(x.status === 'disetujui' ? x.nilai_batal : x.nilai_item)}</span>
                  </li>
                ))}
              </ul>
            </div>
          )}

          <div>
            <h3 className="mb-2 text-sm font-bold">Pembayaran</h3>
            {!d.payments.length ? <p className="text-sm text-muted">Belum ada pembayaran.</p> : (
              <ul className="divide-y divide-line rounded-xl border border-line text-sm">
                {sortPays(d.payments).map((p, i) => {
                  const dep = p.method_id === 'deposit';
                  const editing = editPay === p.id;
                  return (
                    <li key={p.id} className="px-3 py-2">
                      <div className="flex flex-wrap items-center gap-x-3 gap-y-1">
                        <span className="num w-5 text-muted">{i + 1}</span><span className="num">{tgl(p.tanggal)}</span><span className="font-semibold">{p.method_nama}</span>
                        <span className="text-xs text-muted">{p.kasir_nama}{p.catatan ? ` · ${p.catatan}` : ''}</span><span className="num ml-auto font-bold">{rp(p.nominal)}</span>
                        <button className="btn btn-sm" onClick={() => setRcpt(kwitansiOf(d, i))} title={`Kwitansi KW-${noPendek(o.nomor, o.customer_tipe)}-${i + 1}`}><ReceiptText size={14} />Kwitansi</button>
                        {canKoreksi && !dep && <button className="btn btn-sm" onClick={() => { koreksi.reset(); setEditMethod(p.method_id); setEditPay(editing ? '' : p.id); }} title="Ganti metode pembayaran ini"><Pencil size={14} />Ubah metode</button>}
                      </div>
                      {editing && (
                        <div className="mt-2 rounded-lg border border-brand/40 bg-brand/5 p-3">
                          <div className="flex flex-wrap items-end gap-2">
                            <Field label="Metode baru" className="min-w-[150px]">
                              <select id="od-koreksi-metode" className="input" value={editMethod} onChange={(e) => setEditMethod(e.target.value)}>
                                {(d.payment_methods || []).filter((m) => m.id !== 'deposit').map((m) => <option key={m.id} value={m.id}>{m.nama}</option>)}
                              </select>
                            </Field>
                            <button className="btn btn-primary btn-sm" disabled={!editMethod || editMethod === p.method_id || koreksi.isPending} onClick={() => koreksi.mutate({ payment_id: p.id, method_id: editMethod })}>Simpan koreksi</button>
                            <button className="btn btn-sm" onClick={() => setEditPay('')}>Batal</button>
                          </div>
                          <p className="mt-1.5 text-xs text-muted">Hanya metode yang diubah; nominal <b>{rp(p.nominal)}</b> &amp; tanggal tetap. Tercatat di Log.</p>
                          {p.tanggal !== ymd() && <p className="mt-1 text-xs text-warn">Pembayaran ini dari {tgl(p.tanggal)} — bila kas hari itu sudah ditutup, cek ulang rekap tutup kasnya.</p>}
                          <ErrorBox error={koreksi.error} />
                        </div>
                      )}
                    </li>
                  );
                })}
              </ul>
            )}
          </div>

          {panel === 'bayar' && (
            <section className="rounded-xl border border-brand/40 bg-brand/5 p-4">
              <h3 className="mb-3 text-sm font-bold">Catat pembayaran</h3>
              <div className="grid grid-cols-1 gap-3 sm:grid-cols-3">
                <Field label={`Nominal (sisa ${nf(o.sisa)})`}><input id="od-nominal" className="input num text-right" inputMode="numeric" value={nominalIn ? nf(numIn(nominalIn)) : ''} onChange={(e) => setNominalIn(e.target.value)} /></Field>
                <Field label="Metode"><select id="od-metode" className="input" value={methodId} onChange={(e) => setMethodId(e.target.value)}><option value="">– pilih –</option>{methodList.map((m) => <option key={m.id} value={m.id}>{m.nama}</option>)}</select></Field>
                {isTunai && <Field label="Uang diterima" hint={kembali ? `Kembalian ${rp(kembali)}` : undefined}><input id="od-diterima" className="input num text-right" inputMode="numeric" value={diterimaIn ? nf(numIn(diterimaIn)) : ''} onChange={(e) => setDiterimaIn(e.target.value)} /></Field>}
              </div>
              <div className="mt-3"><ErrorBox error={pay.error} /></div>
              <div className="mt-3 flex justify-end gap-2"><button className="btn" onClick={() => setPanel('')}>Batal</button><button className="btn btn-primary" disabled={!nominal || !methodId || pay.isPending} onClick={() => pay.mutate()}>Simpan pembayaran</button></div>
            </section>
          )}
          {panel === 'ambil' && (
            <section className="rounded-xl border border-warn/40 bg-warn/5 p-4">
              <h3 className="text-sm font-bold">Serahkan barang padahal belum lunas?</h3>
              <p className="mt-1 text-sm text-muted">Sisa {rp(o.sisa)} tetap tercatat sebagai piutang. Isi alasan untuk log.</p>
              <input id="od-alasan-ambil" className="input mt-3" value={alasan} onChange={(e) => setAlasan(e.target.value)} placeholder="mis. pelanggan tetap, bayar akhir bulan" />
              <div className="mt-3"><ErrorBox error={ambil.error} /></div>
              <div className="mt-3 flex justify-end gap-2"><button className="btn" onClick={() => setPanel('')}>Batal</button><button className="btn btn-primary" disabled={!alasan.trim() || ambil.isPending} onClick={() => ambil.mutate(true)}>Tandai diambil</button></div>
            </section>
          )}

          {!panel && (
            <div className="flex flex-wrap gap-2 border-t border-line pt-4">
              {!o.batal && o.sisa > 0 && (can('kasir', 'tambah') || can('piutang', 'ubah')) && (
                <button className="btn btn-primary" onClick={() => { pay.reset(); setNominalIn(String(o.sisa)); setDiterimaIn(''); setMethodId(methodList.find((m) => m.jenis === 'tunai')?.id || ''); setPanel('bayar'); }}><HandCoins size={16} />Bayar</button>
              )}
              {!o.batal && can('order', 'ubah') && (o.status_ambil === 'diambil'
                ? <button className="btn" disabled={ambil.isPending} onClick={() => ambil.mutate(false)}><Undo2 size={16} />Batal diambil</button>
                : <button className="btn" disabled={ambil.isPending} onClick={() => { ambil.reset(); setAlasan(''); if (o.sisa > 0) setPanel('ambil'); else ambil.mutate(true); }}><PackageCheck size={16} />Tandai diambil</button>)}
              <button className="btn" onClick={reprint}><Printer size={16} />Nota / SPK</button>
              {!o.batal && o.status_batal !== 'penuh' && !d.pembatalan?.some((x) => x.status === 'menunggu') && (can('pembatalan', 'tambah') || can('order', 'hapus')) && <button id="od-batal" className="btn btn-ghost ml-auto text-bad" onClick={() => setBatalOpen(true)}><Ban size={16} />Batalkan</button>}
            </div>
          )}
          <ErrorBox error={!panel ? ambil.error || keDeposit.error : null} />
        </div>
      )}
      {batalOpen && d && <BatalModal d={d} onClose={() => { setBatalOpen(false); q.refetch(); }} />}
      {cnId && <CancelDecideModal id={cnId} onClose={() => { setCnId(''); q.refetch(); }} />}
    </Modal>
  );
}
