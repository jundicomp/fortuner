import { useQuery } from '@tanstack/react-query';
import { Modal } from '@/components/ui/Modal';
import { ReceiptBody, shopOf, tipeLabel, type ReceiptData } from '@/components/Receipt';
import { paperWidth } from '@/platform/printer';
import { posCache } from '@/lib/offline';
import { useSettings } from '@/lib/queries';
import { api } from '@/lib/api';
import type { OrderDetail } from '@/types';

/** Tampilkan struk Nota/SPK sebuah order sebagai gambar saja (tanpa tombol aksi). */
export function NotaStrukModal({ orderId, onClose }: { orderId: string; onClose: () => void }) {
  const settings = useSettings();
  const q = useQuery({ queryKey: ['order', orderId], queryFn: () => api<OrderDetail>('orders.get', { order_id: orderId }) });
  const d = q.data;
  const o = d?.order;
  const shop = shopOf(settings.data);
  const width = paperWidth(posCache.get()?.device?.lebar_kertas);
  const rcpt: ReceiptData | null = d && o ? {
    nomor: o.nomor, customer: o.customer_nama || '', tipe: tipeLabel(o.customer_tipe), telp: o.customer_telp, offline: o.dibuat_offline, total: o.total, item_count: d.items.length,
    items: d.items.map((i) => ({ nama: i.nama_produk, keterangan: i.keterangan, qty: i.qty, sisi: i.sisi, jenis: i.jenis_harga, ukuran: i.jenis_harga === 'cutting' ? i.ukuran_cutting : null, harga: i.harga_satuan, subtotal: i.subtotal })),
    jenis: 'spk', waktu: o.created_at, cs: (o.cs_nama || '').split(' ')[0], csLabel: 'FO', ulang: true, catatan: o.catatan, desain: o.desain, janji_selesai: o.janji_selesai,
    payments: d.payments.map((p) => ({ label: p.method_nama || '', nominal: p.nominal })), sisa: Math.max(0, o.sisa),
  } : null;
  return (
    <Modal open onClose={onClose} size="md" title={<span className="font-mono">{o?.nomor || 'Memuat…'}</span>} subtitle={o ? `Nota/SPK · ${o.customer_nama}` : undefined}>
      {q.isLoading || !rcpt ? <p className="py-10 text-center text-sm text-muted">Memuat struk…</p> : (
        <div className="flex justify-center rounded-xl bg-sunk p-4">
          <div className="max-h-[70vh] overflow-y-auto shadow-lg">
            <div className="bg-white p-4" style={{ width: width === 58 ? 250 : 330 }}>
              <ReceiptBody d={rcpt} shop={shop} width={width} />
            </div>
          </div>
        </div>
      )}
    </Modal>
  );
}
