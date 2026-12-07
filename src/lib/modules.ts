import type { PermissionMap, Role } from '@/types';

export type Op = 'lihat' | 'tambah' | 'ubah' | 'hapus' | 'ekspor';

/**
 * Daftar modul/sub modul yang punya hak akses. Kunci ini juga dipakai Apps Script.
 * `ops` = operasi yang BENAR-BENAR dipakai modul itu; halaman Hak Akses hanya menampilkan ceklis ini
 * (mencegah salah-centang kolom yang tak berlaku, mis. Order→Tambah, master→Hapus).
 * `toggle` = izin "boleh / tidak" (bukan CRUD) — ditampilkan sebagai satu ceklis "Boleh".
 */
export const MODULES: { key: string; label: string; group: string; ops: Op[]; toggle?: boolean }[] = [
  { key: 'dashboard', label: 'Dashboard', group: 'Umum', ops: ['lihat'] },
  { key: 'notifikasi', label: 'Notifikasi (ubah = boleh menindak/acc)', group: 'Umum', ops: ['lihat', 'ubah', 'ekspor'] },
  { key: 'fo', label: 'Front Office (buat order)', group: 'Transaksi', ops: ['lihat', 'tambah'] },
  { key: 'kasir.harga_manual', label: 'Ubah harga di Front Office', group: 'Transaksi', ops: ['ubah'], toggle: true },
  { key: 'kasir', label: 'Kasir (terima pembayaran)', group: 'Transaksi', ops: ['lihat', 'tambah'] },
  { key: 'kasir.koreksi_metode', label: 'Koreksi metode bayar (TF ↔ Tunai)', group: 'Transaksi', ops: ['ubah'], toggle: true },
  { key: 'order', label: 'Order', group: 'Transaksi', ops: ['lihat', 'ubah', 'hapus', 'ekspor'] },
  { key: 'produksi', label: 'Produksi', group: 'Transaksi', ops: ['lihat', 'ubah'] },
  { key: 'piutang', label: 'Piutang', group: 'Keuangan', ops: ['lihat', 'ubah', 'ekspor'] },
  { key: 'pengeluaran', label: 'Pengeluaran', group: 'Keuangan', ops: ['lihat', 'tambah', 'ubah', 'hapus', 'ekspor'] },
  { key: 'hutang', label: 'Hutang Supplier', group: 'Keuangan', ops: ['lihat', 'tambah', 'ubah', 'ekspor'] },
  { key: 'kas', label: 'Kas', group: 'Keuangan', ops: ['lihat', 'tambah', 'ubah', 'hapus', 'ekspor'] },
  { key: 'pindah_dana', label: 'Pindah dana & rekonsiliasi', group: 'Keuangan', ops: ['lihat', 'tambah', 'ubah', 'hapus', 'ekspor'] },
  { key: 'kas_lain', label: 'Pendapatan & Pengeluaran Lain', group: 'Keuangan', ops: ['lihat', 'tambah', 'hapus', 'ekspor'] },
  { key: 'pengeluaran.titip', label: 'Titip catat pengeluaran owner', group: 'Keuangan', ops: ['lihat', 'tambah', 'ekspor'] },
  { key: 'pembatalan', label: 'Pembatalan nota (tambah = ajukan, ubah = setujui)', group: 'Keuangan', ops: ['lihat', 'tambah', 'ubah', 'ekspor'] },
  { key: 'pembatalan.owner', label: 'Setujui pembatalan besar & pencairan deposit', group: 'Keuangan', ops: ['ubah'], toggle: true },
  { key: 'deposit', label: 'Deposit konsumen (tambah = top-up)', group: 'Keuangan', ops: ['lihat', 'tambah', 'ekspor'] },
  { key: 'mesin', label: 'Mesin & Operator', group: 'Operasional', ops: ['lihat', 'tambah', 'ubah', 'ekspor'] },
  { key: 'mesin.reject', label: 'Kesalahan cetak (reject)', group: 'Operasional', ops: ['lihat', 'tambah'] },
  { key: 'stok', label: 'Stok bahan & opname', group: 'Operasional', ops: ['lihat', 'tambah', 'ubah', 'ekspor'] },
  { key: 'pembelian', label: 'Pembelian bahan', group: 'Operasional', ops: ['lihat', 'tambah', 'hapus', 'ekspor'] },
  { key: 'master.produk', label: 'Produk & Harga', group: 'Master Data', ops: ['lihat', 'tambah', 'ubah', 'ekspor'] },
  { key: 'master.harga_beli', label: 'Lihat harga beli', group: 'Master Data', ops: ['lihat'], toggle: true },
  { key: 'master.konsumen', label: 'Konsumen', group: 'Master Data', ops: ['lihat', 'tambah', 'ubah', 'ekspor'] },
  { key: 'master.supplier', label: 'Supplier', group: 'Master Data', ops: ['lihat', 'tambah', 'ubah', 'ekspor'] },
  { key: 'master.mesin', label: 'Mesin', group: 'Master Data', ops: ['lihat', 'tambah', 'ubah', 'ekspor'] },
  { key: 'master.metode', label: 'Metode Bayar', group: 'Master Data', ops: ['lihat', 'tambah', 'ubah', 'ekspor'] },
  { key: 'laporan', label: 'Laporan', group: 'Laporan', ops: ['lihat', 'ekspor'] },
  { key: 'laporan.laba', label: 'Laporan laba (+ jurnal manual)', group: 'Laporan', ops: ['lihat', 'tambah', 'hapus', 'ekspor'] },
  { key: 'pengaturan.user', label: 'User', group: 'Pengaturan', ops: ['lihat', 'tambah', 'ubah', 'ekspor'] },
  { key: 'pengaturan.role', label: 'Hak akses role', group: 'Pengaturan', ops: ['lihat', 'ubah'] },
  { key: 'pengaturan.perangkat', label: 'Perangkat', group: 'Pengaturan', ops: ['lihat', 'tambah', 'ubah', 'ekspor'] },
  { key: 'pengaturan.umum', label: 'Pengaturan umum', group: 'Pengaturan', ops: ['lihat', 'ubah'] },
  { key: 'pengaturan.log', label: 'Log aktivitas', group: 'Pengaturan', ops: ['lihat', 'ekspor'] },
];

export const OPS = ['lihat', 'tambah', 'ubah', 'hapus', 'ekspor'] as const;

const all = { lihat: true, tambah: true, ubah: true, hapus: true, ekspor: true };
const view = { lihat: true };

/** Hak akses awal per role. Bisa diubah owner/admin di Pengaturan → Hak akses role. */
export function defaultPermissions(role: Role): PermissionMap {
  const p: PermissionMap = {};
  MODULES.forEach((m) => (p[m.key] = {}));
  const set = (keys: string[], v: object) => keys.forEach((k) => (p[k] = { ...v }));
  switch (role) {
    case 'superadmin':
    case 'owner':
      set(MODULES.map((m) => m.key), all);
      break;
    case 'admin':
      set(MODULES.map((m) => m.key).filter((k) => k !== 'laporan.laba' && k !== 'pembatalan.owner'), all);
      break;
    case 'cs':
      // FO: buat nota, pantau produksi, tandai barang diambil — TANPA terima uang.
      set(['dashboard', 'produksi', 'master.produk', 'notifikasi'], view);
      set(['order'], { lihat: true, ubah: true, ekspor: true }); // ubah = tandai diambil (bukan bayar)
      set(['fo'], { lihat: true, tambah: true });
      set(['master.konsumen'], { lihat: true, tambah: true, ubah: true });
      set(['pembatalan'], { tambah: true });
      set(['deposit'], { lihat: true });
      set(['kasir.koreksi_metode'], { ubah: true }); // FO boleh koreksi metode bayar
      break;
    case 'kasir':
      set(['dashboard', 'produksi', 'master.produk', 'master.konsumen', 'notifikasi'], view);
      set(['kasir', 'order', 'piutang', 'kas'], { lihat: true, tambah: true, ubah: true, ekspor: true });
      set(['kas_lain'], { lihat: true, tambah: true, ekspor: true });
      set(['kasir.koreksi_metode'], { ubah: true });
      set(['pengeluaran.titip'], { lihat: true, tambah: true });
      set(['pembatalan'], { tambah: true });
      set(['deposit'], { lihat: true, tambah: true });
      break;
    case 'operator':
      set(['dashboard', 'order', 'notifikasi'], view);
      set(['produksi', 'mesin', 'mesin.reject'], { lihat: true, tambah: true, ubah: true });
      set(['stok'], { lihat: true, tambah: true });
      break;
    case 'keuangan':
      set(['dashboard', 'order', 'piutang', 'master.produk', 'master.harga_beli', 'master.supplier'], { lihat: true, ekspor: true });
      set(['notifikasi'], { lihat: true, ubah: true, ekspor: true });
      set(['pengeluaran', 'hutang', 'kas', 'pindah_dana', 'pengeluaran.titip', 'laporan', 'pembelian', 'kas_lain'], all);
      set(['stok'], { lihat: true, tambah: true, ubah: true, ekspor: true });
      set(['pembatalan'], { lihat: true, tambah: true, ubah: true, ekspor: true });
      set(['deposit'], { lihat: true, tambah: true, ubah: true, ekspor: true });
      break;
  }
  return p;
}

export function can(perms: PermissionMap | undefined, key: string, op: keyof typeof all = 'lihat'): boolean {
  return !!perms?.[key]?.[op];
}
