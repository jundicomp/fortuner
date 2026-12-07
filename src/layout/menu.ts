import {
  ScrollText, LayoutDashboard, ShoppingCart, FilePlus2, ClipboardList, Factory, HandCoins, Receipt, Truck, Wallet, Gauge, Package, Users, Store, Cog,
  CreditCard, BarChart3, Boxes, ShoppingBag, TrendingUp, BookOpen, Percent, UserCog, ShieldCheck, MonitorSmartphone, SlidersHorizontal, History, ArrowLeftRight, Landmark, Database, Settings, Printer, Info, ReceiptText, LineChart, CalendarDays, WalletCards, Ban, Wrench, Upload, AlertTriangle, FileWarning, LifeBuoy, HelpCircle, Bell, type LucideIcon,
} from 'lucide-react';

/** `desktop` = hanya muncul di aplikasi desktop (Tauri). */
export interface MenuItem { path: string; label: string; icon: LucideIcon; perm: string; tahap?: number; desc?: string; desktop?: boolean; owner?: boolean }
export interface MenuGroup { label: string; icon?: LucideIcon; items: MenuItem[] }

/** Menu sidebar. `tahap` = modul yang belum dibangun; halamannya menampilkan rencana tahap itu. */
export const MENU: MenuGroup[] = [
  { label: 'Umum', items: [
    { path: '/', label: 'Dashboard', icon: LayoutDashboard, perm: 'dashboard' },
    { path: '/notifikasi', label: 'Notifikasi', icon: Bell, perm: 'notifikasi', desc: 'Semua pemberitahuan: pengajuan setoran, pembatalan, titipan, kas kecil, pindah dana, pencairan — status & lama menunggu.' },
  ] },
  {
    label: 'Transaksi',
    icon: ArrowLeftRight,
    items: [
      { path: '/fo', label: 'Front Office', icon: FilePlus2, perm: 'fo', desc: 'Terima desain dan buat order (nota/SPK) dengan harga otomatis dari matriks.' },
      { path: '/fo/massal', label: 'Input Massal FO', icon: Upload, perm: 'fo', owner: true, desc: 'Unggah Excel berisi banyak nota sekaligus. Khusus owner / superadmin.' },
      { path: '/kasir', label: 'Kasir', icon: ShoppingCart, perm: 'kasir', desc: 'Terima pembayaran berdasarkan nota/SPK dari Front Office.' },
      { path: '/order', label: 'Order', icon: ClipboardList, perm: 'order', desc: 'Daftar nota, pembayaran berkali-kali, status diambil, dan batal dengan alasan.' },
      { path: '/produksi', label: 'Produksi', icon: Factory, perm: 'produksi', desc: 'Antrian per mesin dengan status Antrian → Proses → Selesai.' },
    ],
  },
  {
    label: 'Keuangan',
    icon: Landmark,
    items: [
      { path: '/piutang', label: 'Piutang', icon: HandCoins, perm: 'piutang', desc: 'Piutang aktif, umur piutang, dan piutang per konsumen.' },
      { path: '/pengeluaran', label: 'Pengeluaran', icon: Receipt, perm: 'pengeluaran', desc: 'Pembelian bahan dan operasional; mengisi riwayat harga beli.' },
      { path: '/kas-lain', label: 'Pendapatan & Pengeluaran Lain', icon: HandCoins, perm: 'kas_lain', desc: 'Catat uang masuk non-penjualan dan pengeluaran di luar pembelian (mis. pelunasan hutang lama).' },
      { path: '/hutang', label: 'Hutang Supplier', icon: Truck, perm: 'hutang', desc: 'Tagihan supplier, cicilan, dan jatuh tempo.' },
      { path: '/pindah-dana', label: 'Pindah Dana', icon: ArrowLeftRight, perm: 'pindah_dana', desc: 'Setor/tarik tunai, antar rekening, isi kas kecil, dan rekonsiliasi saldo.' },
      { path: '/kas', label: 'Kas', icon: Wallet, perm: 'kas', desc: 'Kas kecil, setoran kasir, dan pencocokan transfer dengan mutasi bank.' },
      { path: '/titip', label: 'Titip Pengeluaran', icon: ReceiptText, perm: 'pengeluaran.titip', desc: 'Kasir mencatat pengeluaran yang dibayar owner dari rekening, owner mengonfirmasi.' },
      { path: '/deposit', label: 'Deposit Konsumen', icon: WalletCards, perm: 'deposit', desc: 'Saldo titipan konsumen, kartu deposit, top-up, pencairan, dan refund yang harus dibayar.' },
      { path: '/riwayat', label: 'Riwayat', icon: ScrollText, perm: 'kas', desc: 'Riwayat semua gerakan uang, setoran, kas kecil, dan yang perlu dicek owner.' },
    ],
  },
  {
    label: 'Operasional',
    icon: Gauge,
    items: [
      { path: '/mesin', label: 'Mesin & Operator', icon: Gauge, perm: 'mesin', desc: 'Counter harian per mesin, reject, dan selisih klik dengan FO.' },
      { path: '/mesin/reject', label: 'Kesalahan Cetak', icon: AlertTriangle, perm: 'mesin.reject', desc: 'Operator mencatat cetakan bermasalah (reject): salah print, rusak, mesin trouble, batal. Kertas toko memotong stok.' },
      { path: '/stok', label: 'Stok Bahan', icon: Boxes, perm: 'stok', desc: 'Stok bahan baku, kartu stok, stok opname, dan daftar belanja.' },
      { path: '/pembelian', label: 'Pembelian Bahan', icon: ShoppingBag, perm: 'pembelian', desc: 'Form pembelian bahan; menambah stok dan mencatat pengeluaran/hutang.' },
    ],
  },
  {
    label: 'Master Data',
    icon: Database,
    items: [
      { path: '/master/produk', label: 'Produk & Harga', icon: Package, perm: 'master.produk' },
      { path: '/master/konsumen', label: 'Konsumen', icon: Users, perm: 'master.konsumen' },
      { path: '/master/supplier', label: 'Supplier', icon: Store, perm: 'master.supplier' },
      { path: '/master/mesin', label: 'Mesin', icon: Cog, perm: 'master.mesin' },
      { path: '/master/metode-bayar', label: 'Metode Bayar', icon: CreditCard, perm: 'master.metode' },
    ],
  },
  {
    label: 'Laporan',
    icon: BarChart3,
    items: [
      { path: '/laporan', label: 'Laporan', icon: BarChart3, perm: 'laporan', desc: 'Rekap harian/bulanan, omzet per CS/produk/mesin, dan laba kotor.' },
      { path: '/laporan/kinerja-team', label: 'Kinerja Team', icon: Users, perm: 'laporan', desc: 'Kinerja per peran (FO, Kasir, Operator) dengan tren harian dan rincian pekerjaan.' },
      { path: '/laporan/pembatalan', label: 'Pembatalan & Refund', icon: Ban, perm: 'pembatalan', desc: 'Dokumen pembatalan, persetujuan, refund, dan rekap per CS/kasir.' },
      { path: '/laporan/omzet-harian', label: 'Omzet Harian', icon: CalendarDays, perm: 'laporan', desc: 'Tabel omzet per tanggal selama 12 bulan, dibagi cash dan piutang.' },
      { path: '/laporan/analitik', label: 'Analitik', icon: LineChart, perm: 'laporan', desc: 'Kurva penjualan, laba, pembelian, hutang & piutang, dan top pelanggan.' },
      { path: '/laporan/laba-rugi', label: 'Laba Rugi', icon: TrendingUp, perm: 'laporan.laba', desc: 'Pendapatan, komponen HPP, beban, dan laba bersih.' },
      { path: '/laporan/buku-besar', label: 'Buku Besar', icon: BookOpen, perm: 'laporan.laba', desc: 'Neraca saldo, buku besar per akun, dan jurnal.' },
      { path: '/laporan/margin', label: 'Margin Produk', icon: Percent, perm: 'laporan.laba', desc: 'HPP per produk dibanding harga jual.' },
      { path: '/laporan/reject', label: 'Kesalahan Cetak', icon: FileWarning, perm: 'mesin.reject', owner: true, desc: 'Rekap reject cetak: lembar terbuang, kerugian bahan (kertas toko), per penyebab & operator.' },
    ],
  },
  {
    label: 'Pengaturan',
    icon: Settings,
    items: [
      { path: '/pengaturan/user', label: 'User', icon: UserCog, perm: 'pengaturan.user' },
      { path: '/pengaturan/hak-akses', label: 'Hak Akses', icon: ShieldCheck, perm: 'pengaturan.role' },
      { path: '/pengaturan/perangkat', label: 'Perangkat', icon: MonitorSmartphone, perm: 'pengaturan.perangkat' },
      { path: '/pengaturan/umum', label: 'Umum', icon: SlidersHorizontal, perm: 'pengaturan.umum' },
      { path: '/pengaturan/nota', label: 'Nota & SPK', icon: ReceiptText, perm: 'pengaturan.umum' },
      { path: '/pengaturan/perbaikan', label: 'Mode Perbaikan', icon: Wrench, perm: 'dashboard', owner: true, desc: 'Kunci aplikasi sementara; hanya superadmin (Owner) yang bisa masuk.' },
      { path: '/pengaturan/log', label: 'Log Aktivitas', icon: History, perm: 'pengaturan.log' },
      { path: '/pengaturan/printer', label: 'Printer & Laci', icon: Printer, perm: 'dashboard', desktop: true },
      { path: '/pengaturan/tentang', label: 'Tentang Aplikasi', icon: Info, perm: 'dashboard' },
    ],
  },
  {
    label: 'Bantuan',
    icon: LifeBuoy,
    items: [
      { path: '/bantuan', label: 'Pusat Bantuan', icon: HelpCircle, perm: 'dashboard', desc: 'Panduan seluruh fitur, dicari per kata kunci; isi menyesuaikan hak akses tiap peran.' },
    ],
  },
];

export const ALL_ITEMS = MENU.flatMap((g) => g.items);
