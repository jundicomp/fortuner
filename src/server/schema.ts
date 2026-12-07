/**
 * Skema semua sheet di spreadsheet database.
 * Tipe kolom: s = teks, n = angka, b = boolean, j = JSON (disimpan sebagai teks).
 * Urutan kolom = urutan header di sheet. Menambah kolom baru cukup di akhir daftar; jalankan setup() lagi untuk menambah header.
 */
export type ColType = 's' | 'n' | 'b' | 'j';
export type TableSchema = Record<string, ColType>;

const audit: TableSchema = { created_at: 's', created_by: 's', updated_at: 's', updated_by: 's' };

export const SCHEMA: Record<string, TableSchema> = {
  // ---------- Sistem ----------
  users: {
    id: 's', username: 's', nama: 's', role: 's', password_hash: 's', salt: 's', khusus_kantor: 'b',
    jam_login_dari: 's', jam_login_sampai: 's', aktif: 'b', harus_ganti_password: 'b',
    email: 's', reset_hash: 's', reset_exp: 's', reset_coba: 'n', reset_kirim: 's', ...audit,
  },
  role_permissions: { role: 's', permissions: 'j', updated_at: 's', updated_by: 's' },
  devices: {
    id: 's', kode_pc: 's', nama: 's', jenis: 's', device_hash: 's', status: 's', printer_koneksi: 's', printer_alamat: 's',
    lebar_kertas: 's', laci_otomatis: 'b', disetujui_oleh: 's', last_seen: 's',
    role_izin: 's', lokasi: 's', nama_komputer: 's', versi_app: 's', ...audit,
  },
  sessions: { token_hash: 's', user_id: 's', device_id: 's', expired_at: 's', created_at: 's' },
  activity_log: { id: 's', waktu: 's', user_id: 's', user_nama: 's', aksi: 's', tabel: 's', record_id: 's', ringkasan: 's', alasan: 's' },
  settings: { key: 's', value: 's' },
  counters: { key: 's', value: 'n' },

  // ---------- Master ----------
  products: { id: 's', kode: 's', nama: 's', kategori: 's', mesin_id: 's', jenis_harga: 's', satuan: 's', aktif: 'b', kertas_sendiri: 'b', sisi: 'n', biaya_jasa: 'n', min_banyak: 'n', ...audit },
  product_categories: { id: 's', nama: 's', aktif: 'b', ...audit },
  price_history: {
    id: 's', product_id: 's', berlaku_mulai: 's', berlaku_sampai: 's',
    rb: 'n', rb_bb: 'n', rs: 'n', rs_bb: 'n', eb: 'n', eb_bb: 'n', es: 'n', es_bb: 'n', tingkat: 's', catatan: 's', ...audit,
  },
  cost_history: { id: 's', product_id: 's', berlaku_mulai: 's', harga_beli: 'n', supplier_id: 's', sumber: 's', ...audit },
  customers: { id: 's', kode: 's', nama: 's', percetakan: 's', telp: 's', tipe: 's', kode_jenis: 's', alamat: 's', catatan: 's', aktif: 'b', ...audit },
  suppliers: { id: 's', nama: 's', telp: 's', bahan: 's', aktif: 'b', ...audit },
  machines: { id: 's', nama: 's', pakai_counter: 'b', aktif: 'b', biaya_klik: 'n', ...audit },
  // saldo_awal: modal kas/bank yang sudah ada sebelum pakai aplikasi (diposting Dr kas/bank, Cr 3100). saldo_awal_tgl: tanggal mulai (opsional).
  payment_methods: { id: 's', nama: 's', jenis: 's', rekening: 's', saldo_awal: 'n', saldo_awal_tgl: 's', aktif: 'b', ...audit },

  // ---------- Transaksi (dipakai mulai Tahap 2, sheet sudah disiapkan) ----------
  orders: {
    id: 's', nomor: 's', tanggal: 's', kode_pc: 's', no_urut: 'n', customer_id: 's', cs_id: 's', total: 'n', terbayar: 'n', sisa: 'n',
    status_bayar: 's', status_ambil: 's', tgl_ambil: 's', batal: 'b', alasan_batal: 's', dibuat_offline: 'b', catatan: 's', desain: 's', janji_selesai: 's', ...audit,
    // v1.3.5 pembatalan tercatat: nilai yang dibatalkan (pengurang omzet) & uang yang sudah dikembalikan (refund/deposit)
    batal_nilai: 'n', status_batal: 's', dikembalikan: 'n',
  },
  order_items: {
    id: 's', order_id: 's', product_id: 's', nama_produk: 's', keterangan: 's', qty: 'n', sisi: 'n', ukuran_cutting: 'n', klik: 'n',
    tier: 's', harga_satuan: 'n', harga_beli: 'n', harga_manual: 'b', subtotal: 'n', mesin_id: 's', status_produksi: 's',
    operator_id: 's', selesai_at: 's', price_version_id: 's', ...audit,
    hpp_bahan: 'n', hpp_klik: 'n', stok_at: 's',
    qty_batal: 'n',
  },
  payments: { id: 's', order_id: 's', tanggal: 's', nominal: 'n', method_id: 's', kasir_id: 's', catatan: 's', ...audit },

  // ---------- Operasional (Tahap 4) ----------
  machine_counters: {
    id: 's', tanggal: 's', mesin_id: 's', counter_awal: 'n', counter_akhir: 'n', reject_trouble: 'n', reject_operator: 'n', reject_fo: 'n', batal: 'n', keterangan: 's', ...audit,
  },
  // Catatan kesalahan cetak oleh operator (reject). sumber: 'toko' = kertas toko (potong stok) | 'konsumen' = kertas konsumen/KS (hanya dicatat).
  print_rejects: {
    id: 's', tanggal: 's', mesin_id: 's', operator_id: 's', jenis: 's', order_id: 's', order_item_id: 's', customer_id: 's',
    penyebab: 's', material_id: 's', jumlah: 'n', sumber: 's', harga_rata: 'n', kerugian: 'n', keterangan: 's', stock_move_id: 's', ...audit,
  },
  petty_cash: { id: 's', tanggal: 's', item: 's', masuk: 'n', keluar: 'n', keterangan: 's', deleted: 'b', perlu_cek: 'b', cek_status: 's', cek_oleh: 's', cek_at: 's', cek_catatan: 's', ...audit },
  cash_deposits: { id: 's', tanggal: 's', kasir_id: 's', method_id: 's', sistem: 'n', aktual: 'n', selisih: 'n', keterangan: 's', ...audit },
  // Pendapatan & pengeluaran lain (manual, di luar penjualan/pembelian). jenis: 'masuk' | 'keluar'. non_beban: pengeluaran pelunasan hutang (tidak dihitung beban).
  cash_entries: { id: 's', nomor: 's', tanggal: 's', jenis: 's', kategori: 's', keterangan: 's', nominal: 'n', method_id: 's', non_beban: 'b', deleted: 'b', ...audit },
  // Belanja insidentil kasir langsung dari lacinya sendiri (mis. beli bahan). kategori: bahan|operasional|ongkir|lainnya. Selalu perlu dicek owner.
  laci_payments: { id: 's', nomor: 's', tanggal: 's', kasir_id: 's', kategori: 's', keterangan: 's', nominal: 'n', saldo_laci: 'n', deleted: 'b', perlu_cek: 'b', cek_status: 's', cek_oleh: 's', cek_at: 's', cek_catatan: 's', ...audit },

  // ---------- Keuangan (Tahap 5) ----------
  expense_categories: { id: 's', nama: 's', jenis: 's', aktif: 'b', ...audit },
  expenses: {
    id: 's', tanggal: 's', nota: 's', supplier_id: 's', kategori_id: 's', product_id: 's', item: 's', qty: 'n', satuan: 's', harga: 'n', total: 'n', isi_per_satuan: 'n',
    mesin_id: 's', cara_bayar: 's', method_id: 's', bill_id: 's', keterangan: 's', deleted: 'b', ...audit,
    purchase_id: 's',
  },
  supplier_bills: { id: 's', tanggal: 's', nota: 's', supplier_id: 's', expense_id: 's', total: 'n', terbayar: 'n', sisa: 'n', jatuh_tempo: 's', keterangan: 's', ...audit },
  bill_payments: { id: 's', bill_id: 's', tanggal: 's', nominal: 'n', method_id: 's', keterangan: 's', ...audit },

  // ---------- Stok bahan & akuntansi (v1.1) ----------
  materials: { id: 's', kode: 's', nama: 's', satuan: 's', kategori: 's', stok: 'n', stok_min: 'n', harga_rata: 'n', harga_terakhir: 'n', aktif: 'b', catatan: 's', ...audit },
  recipes: { id: 's', product_id: 's', material_id: 's', qty: 'n', per: 's', ...audit },
  stock_moves: { id: 's', tanggal: 's', material_id: 's', jenis: 's', qty: 'n', harga: 'n', nilai: 'n', saldo: 'n', ref_tabel: 's', ref_id: 's', keterangan: 's', ...audit },
  purchases: { id: 's', tanggal: 's', nota: 's', supplier_id: 's', total: 'n', cara_bayar: 's', method_id: 's', bill_id: 's', expense_id: 's', jatuh_tempo: 's', keterangan: 's', deleted: 'b', ...audit },
  purchase_items: { id: 's', purchase_id: 's', material_id: 's', qty_beli: 'n', satuan_beli: 's', isi: 'n', harga_beli: 'n', subtotal: 'n', qty_stok: 'n', harga_stok: 'n' },
  opnames: { id: 's', tanggal: 's', keterangan: 's', jumlah_item: 'n', nilai_selisih: 'n', ...audit },
  opname_items: { id: 's', opname_id: 's', material_id: 's', stok_sistem: 'n', stok_fisik: 'n', selisih: 'n', harga: 'n', nilai: 'n', keterangan: 's' },
  journals: { id: 's', tanggal: 's', keterangan: 's', lines: 'j', deleted: 'b', ...audit },

  // ---------- Pindah dana & rekonsiliasi (v1.2.8) ----------
  fund_transfers: { id: 's', tanggal: 's', jenis: 's', dari: 's', ke: 's', nominal: 'n', biaya_admin: 'n', keterangan: 's', batal: 'b', alasan_batal: 's', batal_oleh: 's', batal_at: 's', perlu_cek: 'b', cek_status: 's', cek_oleh: 's', cek_at: 's', cek_catatan: 's', ...audit },
  // ---------- notifikasi (v1.3.2) ----------
  events: { id: 's', tipe: 's', judul: 's', detail: 's', nominal: 'n', scope: 's', target_user: 's', tindakan: 's', ref_tabel: 's', ref_id: 's', aktor_id: 's', created_at: 's' },
  notif_reads: { user_id: 's', read_at: 's' },
  expense_requests: { id: 's', tanggal: 's', method_id: 's', jenis: 's', kategori_id: 's', bill_id: 's', item: 's', nominal: 'n', penerima: 's', bukti: 's', catatan: 's', status: 's', expense_id: 's', diputus_oleh: 's', diputus_at: 's', catatan_owner: 's', ...audit },
  cash_handovers: { id: 's', tanggal: 's', kasir_id: 's', nominal: 'n', saldo_laci: 'n', catatan: 's', status: 's', diputus_oleh: 's', diputus_at: 's', catatan_owner: 's', ...audit },
  // ---------- Pembatalan, refund, deposit konsumen (v1.3.5) ----------
  cancellations: {
    id: 's', nomor: 's', tanggal: 's', order_id: 's', customer_id: 's', jenis: 's', status: 's', level: 's', kategori: 's', alasan: 's', lampiran: 's', keinginan: 's',
    nilai_item: 'n', nilai_produksi: 'n', hpp_estimasi: 'n', hpp_bahan: 'n', hpp_klik: 'n', ditahan_mode: 's', ditahan: 'n', nilai_batal: 'n',
    terbayar: 'n', kelebihan: 'n', penyelesaian: 's', refund_id: 's', deposit_id: 's', diputus_oleh: 's', diputus_at: 's', catatan_owner: 's', ...audit,
  },
  cancellation_items: { id: 's', cancellation_id: 's', order_item_id: 's', nama: 's', qty: 'n', qty_batal: 'n', nilai: 'n', diproduksi: 'b', hpp_estimasi: 'n', hpp_bahan: 'n', hpp_klik: 'n' },
  refunds: {
    id: 's', nomor: 's', tanggal: 's', customer_id: 's', sumber: 's', ref_id: 's', order_id: 's', nominal: 'n', cara: 's', status: 's', alasan: 's',
    method_id: 's', kasir_id: 's', penerima: 's', bukti: 's', diputus_oleh: 's', diputus_at: 's', dibayar_oleh: 's', dibayar_at: 's', catatan: 's', ...audit,
  },
  deposit_moves: {
    id: 's', nomor: 's', tanggal: 's', customer_id: 's', jenis: 's', masuk: 'n', keluar: 'n', saldo: 'n', method_id: 's', kasir_id: 's', bukti: 's',
    ref_tabel: 's', ref_id: 's', order_id: 's', keterangan: 's', ...audit,
  },
  reconciliations: { id: 's', tanggal: 's', akun: 's', saldo_sistem: 'n', saldo_asli: 'n', selisih: 'n', disesuaikan: 'b', alasan: 's', akun_lawan: 's', keterangan: 's', ...audit },
};

export type Row = Record<string, unknown>;
