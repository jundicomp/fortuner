/**
 * Konten Pusat Bantuan. Statis (tanpa backend). Tiap entri disaring sesuai hak akses:
 * pengguna hanya melihat bantuan untuk modul yang bisa ia akses; owner/admin melihat semua.
 * - `perm`: kunci modul (lihat src/lib/modules.ts). Boleh array = tampil bila punya akses salah satunya.
 * - `owner`: hanya owner/superadmin.
 * - `to`: tujuan tombol "Buka".
 */
export interface HelpEntry {
  id: string;
  judul: string;
  isi: string;
  langkah?: string[];
  kategori: string;
  menu?: string;   // label menu untuk tombol Buka
  to?: string;     // path tujuan
  perm?: string | string[];
  owner?: boolean;
  kataKunci?: string[];
}

/** Urutan kategori di halaman & chip filter. */
export const KATEGORI = ['Cara pakai', 'Umum', 'Transaksi', 'Keuangan', 'Operasional', 'Master Data', 'Laporan', 'Pengaturan'] as const;

/** Panduan langkah-langkah untuk tugas yang sering dikerjakan. */
export const HOWTO: HelpEntry[] = [
  {
    id: 'howto-nota', kategori: 'Cara pakai', judul: 'Cara membuat nota baru',
    isi: 'Buat nota/SPK penjualan beserta itemnya; harga dihitung otomatis dari matriks.',
    langkah: ['Buka menu Front Office (atau Kasir), klik "Nota baru".', 'Pilih konsumen, tambah item + jumlah/ukuran/sisi.', 'Simpan — nota masuk ke Order dan antrian Produksi.', 'Cetak nota/SPK bila perlu.'],
    menu: 'Front Office', to: '/fo', perm: ['fo', 'kasir'], kataKunci: ['bikin nota', 'buat order', 'spk', 'input', 'jualan'],
  },
  {
    id: 'howto-bayar', kategori: 'Cara pakai', judul: 'Cara menerima pembayaran (lunas / DP)',
    isi: 'Catat pembayaran penuh atau DP/cicilan pada sebuah nota. Sisa otomatis menjadi piutang. Pembayaran hanya bisa oleh Kasir (dan Keuangan via Piutang).',
    langkah: ['Buka Order, klik nota yang mau dibayar.', 'Klik "Bayar", isi nominal & metode bayar.', 'Simpan — status bayar ter-update, sisa jadi piutang.'],
    menu: 'Order', to: '/order', perm: ['kasir', 'piutang'], kataKunci: ['pembayaran', 'dp', 'cicil', 'lunas', 'bayar', 'uang muka'],
  },
  {
    id: 'howto-ambil', kategori: 'Cara pakai', judul: 'Cara menandai barang sudah diambil',
    isi: 'Tandai pesanan yang sudah diserahkan ke konsumen, lengkap dengan waktu pengambilan. Bisa dari Order maupun papan Produksi.',
    langkah: ['Buka Order (atau Produksi), pilih nota/pekerjaan yang sudah selesai.', 'Klik "Tandai diambil" / "Serahkan".', 'Bila masih ada sisa tagihan, isi alasannya.'],
    menu: 'Order', to: '/order', perm: ['order'], kataKunci: ['diambil', 'serahkan', 'selesai', 'ambil barang'],
  },
  {
    id: 'howto-produksi', kategori: 'Cara pakai', judul: 'Cara menjalankan produksi',
    isi: 'Geser pekerjaan di papan Kanban: Antrian → Proses → Selesai, atau lewat tampilan Tabel. Menandai selesai adalah wewenang operator.',
    langkah: ['Buka Produksi, pilih mesin bila perlu.', 'Klik "Mulai" untuk memproses, "Selesai" saat beres.', 'Barang yang sudah diambil masuk ke laci "Diambil".'],
    menu: 'Produksi', to: '/produksi', perm: ['produksi'], kataKunci: ['kanban', 'antrian', 'proses', 'kerjakan', 'mesin'],
  },
  {
    id: 'howto-reject', kategori: 'Cara pakai', judul: 'Cara mencatat kesalahan cetak (reject)',
    isi: 'Rekam cetakan bermasalah: salah print, rusak, mesin trouble, atau batal. "Kertas toko" otomatis memotong stok & mencatat kerugian; "kertas konsumen (KS)" hanya tercatat.',
    langkah: ['Buka Mesin → Kesalahan Cetak.', 'Pilih nota (opsional), penyebab, jumlah lembar.', 'Pilih jenis kertas: toko (potong stok) atau konsumen/KS (tercatat saja).', 'Simpan.'],
    menu: 'Kesalahan Cetak', to: '/mesin/reject', perm: ['mesin.reject'], kataKunci: ['reject', 'salah print', 'rusak', 'trouble', 'terbuang', 'kertas'],
  },
  {
    id: 'howto-batal', kategori: 'Cara pakai', judul: 'Cara membatalkan nota (penuh / sebagian)',
    isi: 'Pembatalan diajukan dari notanya, lalu disetujui oleh atasan. Bisa batal seluruh nota atau sebagian item saja.',
    langkah: ['Ajukan: Order → klik nota → "Batalkan" (pilih penuh/sebagian).', 'Setujui: Laporan → "Pembatalan & Refund".', 'Pembatalan besar / pencairan deposit perlu persetujuan owner.'],
    menu: 'Pembatalan & Refund', to: '/laporan/pembatalan', perm: ['pembatalan'], kataKunci: ['batal', 'cancel', 'refund', 'retur', 'batalkan nota'],
  },
  {
    id: 'howto-opname', kategori: 'Cara pakai', judul: 'Cara stok opname bahan',
    isi: 'Sesuaikan jumlah stok bahan dengan hitungan fisik saat opname, dan pantau kartu stok tiap bahan.',
    langkah: ['Buka Stok Bahan.', 'Pilih bahan, masukkan jumlah fisik hasil hitung.', 'Simpan — selisih tercatat sebagai penyesuaian.'],
    menu: 'Stok Bahan', to: '/stok', perm: ['stok'], kataKunci: ['opname', 'stok', 'bahan', 'kertas', 'penyesuaian'],
  },
  {
    id: 'howto-hakakses', kategori: 'Cara pakai', judul: 'Cara mengatur hak akses peran',
    isi: 'Atur apa yang boleh dilihat & dikerjakan tiap peran. Owner & superadmin selalu akses penuh; hak akses admin hanya bisa diubah owner.',
    langkah: ['Buka Pengaturan → Hak Akses.', 'Pilih peran (mis. Kasir), centang modul & operasinya.', 'Klik "Simpan hak akses".'],
    menu: 'Hak Akses', to: '/pengaturan/hak-akses', perm: ['pengaturan.role'], kataKunci: ['hak akses', 'role', 'izin', 'permission', 'peran'],
  },
];

/** Deskripsi cadangan untuk item menu yang belum punya `desc`, dipakai kartu ikhtisar per menu. */
export const MENU_DESC: Record<string, string> = {
  '/': 'Ringkasan harian: omzet, order, antrian produksi, dan hal yang perlu perhatian.',
  '/master/produk': 'Kelola daftar produk, kategori, dan matriks harga per tier.',
  '/master/konsumen': 'Data konsumen: kontak, tipe (percetakan/end user), serta piutang & deposit.',
  '/master/supplier': 'Data supplier bahan beserta kontak dan hutang.',
  '/master/mesin': 'Daftar mesin cetak dan pengaturannya.',
  '/master/metode-bayar': 'Metode pembayaran (tunai, transfer, dll) yang dipakai di kasir.',
  '/pengaturan/user': 'Tambah/ubah akun pengguna beserta perannya.',
  '/pengaturan/hak-akses': 'Atur apa yang boleh dilihat & dikerjakan tiap peran.',
  '/pengaturan/perangkat': 'Daftar perangkat/PC yang diizinkan memakai sistem.',
  '/pengaturan/umum': 'Pengaturan umum aplikasi dan identitas toko.',
  '/pengaturan/nota': 'Atur tampilan & teks nota/SPK yang dicetak.',
  '/pengaturan/log': 'Riwayat aktivitas pengguna di sistem.',
  '/pengaturan/printer': 'Pengaturan printer & laci kasir (aplikasi desktop).',
  '/pengaturan/tentang': 'Versi aplikasi dan catatan perubahan.',
};

/** Kata kunci tambahan per path, agar pencarian lebih mudah ketemu. */
export const MENU_KATA: Record<string, string[]> = {
  '/order': ['nota', 'tagihan', 'bayar', 'diambil'],
  '/piutang': ['hutang konsumen', 'tagihan', 'tunggakan', 'umur'],
  '/deposit': ['titipan', 'saldo', 'uang muka'],
  '/kas': ['uang', 'setoran', 'kas kecil', 'bank'],
  '/stok': ['bahan', 'kertas', 'opname', 'gudang'],
  '/mesin': ['counter', 'klik', 'operator'],
  '/master/produk': ['harga', 'daftar harga', 'tarif', 'matriks'],
  '/master/konsumen': ['pelanggan', 'customer', 'client'],
  '/pengaturan/hak-akses': ['role', 'izin', 'permission'],
  '/laporan': ['rekap', 'omzet', 'penjualan'],
};
