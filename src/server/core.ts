/**
 * Logika server Fortuner POS. Satu sumber untuk:
 *  - Apps Script (di-bundle ke apps-script/Code.gs lewat `npm run build:gas`)
 *  - mode demo di browser (src/lib/mockServer.ts)
 * Jangan memanggil API browser atau Apps Script langsung di file ini; pakai Store dan Env.
 */
import { sha256 } from './sha256';
import type { Row } from './schema';
import type { Env, Store } from './store';
import { MODULES, defaultPermissions } from '../lib/modules';
import { TIERS, hargaBerlaku, hitungHarga, effBanyak, parseTingkat, stringifyTingkat } from '../lib/pricing';
import type { PermissionMap, Role } from '../types';
import { makeExt } from './ext';
import { makeBatal, DEPOSIT } from './batal';

export const API_VERSION = 1;

export class ApiError extends Error {
  constructor(public code: string, message: string) { super(message); }
}
const fail = (code: string, msg: string): never => { throw new ApiError(code, msg); };

export interface Request { action: string; token?: string; deviceId?: string; payload?: any }
export interface Response { ok: boolean; data?: unknown; error?: { code: string; message: string }; version: number }

interface Ctx { s: Store; env: Env; req: Request; user?: Row; perms?: PermissionMap }

// ---------------- util ----------------
const str = (v: unknown) => (v == null ? '' : String(v).trim());
const numOrNull = (v: unknown): number | null => {
  if (v === '' || v == null) return null;
  const n = Number(String(v).replace(/[^\d.-]/g, ''));
  return isNaN(n) ? null : n;
};
const bool = (v: unknown) => v === true || v === 'TRUE' || v === 'true' || v === 1 || v === '1' || v === 'ya';
const newId = (env: Env, prefix: string) => `${prefix}_${env.uuid().replace(/-/g, '').slice(0, 12)}`;
const iso = (env: Env) => env.now().toISOString();
const addDays = (ymd: string, n: number) => {
  const [y, m, d] = ymd.split('-').map(Number);
  const dt = new Date(Date.UTC(y, m - 1, d + n));
  return dt.toISOString().slice(0, 10);
};
const isYmd = (s: string) => /^\d{4}-\d{2}-\d{2}$/.test(s);

function hashPassword(password: string, salt: string) {
  let h = salt + ':' + password;
  for (let i = 0; i < 300; i++) h = sha256(h + salt);
  return h;
}
const publicUser = (u: Row) => {
  const { password_hash: _h, salt: _s, reset_hash: _r, reset_exp: _e, reset_coba: _c, reset_kirim: _k, ...rest } = u;
  return rest;
};
const EMAIL_RE = /^[^\s@]+@[^\s@]+\.[^\s@]{2,}$/;
/** "firman@gmail.com" -> "fi****@gmail.com" */
const maskEmail = (e: string) => { const [a, d] = e.split('@'); return `${a.slice(0, 2)}${'*'.repeat(Math.max(2, a.length - 2))}@${d}`; };
const RESET_MENIT = 15, RESET_MAKS_COBA = 5, RESET_JEDA_DETIK = 60;
const cariAkun = (s: Store, v: string) => { const k = v.trim().toLowerCase(); return k ? s.all('users').find((u) => str(u.username).toLowerCase() === k || str(u.email).toLowerCase() === k) : undefined; };

function settingsMap(s: Store): Record<string, string> {
  const m: Record<string, string> = {};
  s.all('settings').forEach((r) => (m[str(r.key)] = str(r.value)));
  return m;
}

// ---------------- mode perbaikan ----------------
export const MAINT_MSG = 'Aplikasi sedang dalam perbaikan. Hanya superadmin / owner yang bisa masuk sampai perbaikan selesai.';
/** Waktu lokal (Asia/Jakarta) "YYYY-MM-DDTHH:mm", sama dengan format kolom perkiraan selesai. */
const lokal = (env: Env) => `${env.today()}T${env.timeHM()}`;
export function maintenanceOf(s: Store, env: Env) {
  const m = settingsMap(s);
  const selesai = str(m.maintenance_selesai);
  const autoOff = m.maintenance_auto_off === '1';
  const lewat = !!selesai && lokal(env) >= selesai;
  return {
    aktif: m.maintenance_aktif === '1' && !(autoOff && lewat),
    judul: str(m.maintenance_judul) || 'Sedang perbaikan sistem',
    pesan: str(m.maintenance_pesan) || 'Aplikasi sedang dalam perbaikan. Data aman, sebentar lagi bisa dipakai kembali.',
    selesai, kontak: str(m.maintenance_kontak), progres: m.maintenance_progres !== '0', manual: m.maintenance_manual !== '0', auto_off: autoOff,
    sejak: str(m.maintenance_sejak), oleh: str(m.maintenance_oleh), nama_usaha: str(m.nama_usaha), sekarang: lokal(env),
  };
}
/** Aksi yang tetap boleh dipanggil pengguna biasa saat perbaikan (supaya bisa keluar dengan rapi). */
const MAINT_BEBAS = new Set(['auth.logout', 'maintenance.status', 'ping', 'device.check']);

/** Owner dan superadmin (pengembang): akses penuh, lolos Mode Perbaikan, tidak dibatasi PC/jam. */
export const isTop = (role: unknown) => role === 'owner' || role === 'superadmin';

function permsFor(s: Store, role: string): PermissionMap {
  const row = s.all('role_permissions').find((r) => r.role === role);
  const base = defaultPermissions(role as Role);
  if (isTop(role)) return defaultPermissions('owner'); // owner & superadmin selalu akses penuh
  if (!row || !row.permissions) return base;
  const saved = row.permissions as PermissionMap;
  // modul baru yang belum ada di data tersimpan memakai nilai default
  MODULES.forEach((m) => { if (saved[m.key]) base[m.key] = saved[m.key]; });
  return base;
}

function log(c: Ctx, aksi: string, tabel: string, recordId: string, ringkasan: string, alasan = '') {
  c.s.insert('activity_log', {
    id: newId(c.env, 'log'), waktu: iso(c.env), user_id: str(c.user?.id), user_nama: str(c.user?.nama || c.user?.username),
    aksi, tabel, record_id: recordId, ringkasan: ringkasan.slice(0, 500), alasan,
  });
}

function need(c: Ctx, key: string, op: 'lihat' | 'tambah' | 'ubah' | 'hapus' | 'ekspor' = 'lihat') {
  if (!c.perms?.[key]?.[op]) fail('FORBIDDEN', 'Anda tidak punya akses untuk tindakan ini.');
}

const stamp = (c: Ctx, isNew: boolean): Row => (isNew
  ? { created_at: iso(c.env), created_by: str(c.user?.id), updated_at: iso(c.env), updated_by: str(c.user?.id) }
  : { updated_at: iso(c.env), updated_by: str(c.user?.id) });

// ---------------- perangkat ----------------
function deviceRow(c: Ctx): Row | undefined {
  if (!c.req.deviceId) return undefined;
  const h = sha256('dev:' + c.req.deviceId);
  return c.s.all('devices').find((d) => d.device_hash === h);
}

/** Info perangkat yang dikirim aplikasi saat login (nama komputer, kode usulan, lokasi, versi aplikasi desktop). */
interface DeviceInfo { nama?: string; jenis?: string; versi?: string; kode?: string; lokasi?: string }
const cleanInfo = (i: any): DeviceInfo => (i && typeof i === 'object' ? {
  nama: str(i.nama).slice(0, 60), jenis: i.jenis === 'desktop' ? 'desktop' : 'web', versi: str(i.versi).slice(0, 20),
  kode: str(i.kode).toUpperCase().replace(/[^A-Z0-9]/g, '').slice(0, 4), lokasi: str(i.lokasi).slice(0, 60),
} : {});
const ROLE_LABEL: Record<string, string> = { superadmin: 'superadmin', owner: 'owner', admin: 'admin', cs: 'CS', kasir: 'kasir', operator: 'operator', keuangan: 'keuangan' };
export const parseRoles = (v: unknown) => str(v).split(',').map((x) => x.trim()).filter(Boolean);
const cleanRoles = (v: unknown) => (Array.isArray(v) ? v.map(String) : parseRoles(v)).filter((r) => r in ROLE_LABEL).join(',');

function checkDevice(c: Ctx, user: Row, onLogin: boolean, info: DeviceInfo = {}) {
  const dev = deviceRow(c);
  // Role per PC: perangkat yang disetujui boleh dibatasi hanya untuk role tertentu. Owner selalu boleh supaya tidak terkunci.
  if (dev && dev.status === 'disetujui' && !isTop(user.role)) {
    const izin = parseRoles(dev.role_izin);
    if (izin.length && !izin.includes(str(user.role))) {
      fail('ROLE_NOT_ALLOWED', `PC ${str(dev.kode_pc)} hanya untuk ${izin.map((r) => ROLE_LABEL[r] || r).join(', ')}. Akun ${ROLE_LABEL[str(user.role)] || user.role} tidak bisa login di sini.`);
    }
  }
  if (onLogin && dev) {
    const patch: Row = { last_seen: iso(c.env) };
    if (info.versi) patch.versi_app = info.versi;
    if (info.nama) patch.nama_komputer = info.nama;
    if (info.jenis === 'desktop' && dev.jenis !== 'desktop') patch.jenis = 'desktop';
    if (dev.status === 'menunggu') { if (info.kode && !dev.kode_pc) patch.kode_pc = info.kode; if (info.lokasi && !dev.lokasi) patch.lokasi = info.lokasi; }
    c.s.update('devices', 'id', str(dev.id), patch);
  }
  if (!bool(user.khusus_kantor)) return;
  if (dev && dev.status === 'disetujui') return;
  if (onLogin && c.req.deviceId && !dev) {
    // catat sebagai permintaan supaya admin bisa menyetujui
    c.s.insert('devices', {
      id: newId(c.env, 'dev'), kode_pc: info.kode || '', nama: info.nama || 'Perangkat baru (' + str(user.username) + ')', jenis: info.jenis || 'web',
      device_hash: sha256('dev:' + c.req.deviceId), status: 'menunggu', printer_koneksi: '', printer_alamat: '', lebar_kertas: '',
      laci_otomatis: false, disetujui_oleh: '', last_seen: iso(c.env), role_izin: '', lokasi: info.lokasi || '', nama_komputer: info.nama || '', versi_app: info.versi || '',
      created_at: iso(c.env), created_by: str(user.id),
    });
  }
  fail('DEVICE_NOT_ALLOWED', dev?.status === 'dicabut'
    ? 'Akses perangkat ini sudah dicabut admin.'
    : 'Akun ini hanya bisa dipakai di perangkat kantor yang sudah disetujui. Minta admin menyetujui perangkat ini di Pengaturan → Perangkat.');
}

/** Batas jumlah perangkat yang disetujui (setting maks_perangkat; kosong/0 = tanpa batas). */
function checkDeviceLimit(c: Ctx, exceptId?: string) {
  const max = Number(settingsMap(c.s).maks_perangkat || 0);
  if (!max) return;
  const aktif = c.s.all('devices').filter((d) => d.status === 'disetujui' && d.id !== exceptId).length;
  if (aktif >= max) fail('DEVICE_LIMIT', `Sudah ada ${aktif} perangkat aktif (batas ${max}). Cabut perangkat yang tidak dipakai, atau naikkan batas di Pengaturan → Umum.`);
}

function checkHours(c: Ctx, user: Row) {
  const dari = str(user.jam_login_dari), sampai = str(user.jam_login_sampai);
  if (!dari || !sampai || isTop(user.role)) return;
  const now = c.env.timeHM();
  if (now < dari || now > sampai) fail('OUTSIDE_HOURS', `Akun ini hanya bisa login pukul ${dari}–${sampai}.`);
}

// ---------------- sesi ----------------
function makeSession(c: Ctx, user: Row) {
  const token = (c.env.uuid() + c.env.uuid()).replace(/-/g, '');
  const jam = Number(settingsMap(c.s).sesi_jam || 12);
  const exp = new Date(c.env.now().getTime() + jam * 3600 * 1000).toISOString();
  const nowIso = iso(c.env);
  // bersihkan sesi kedaluwarsa
  c.s.all('sessions').filter((r) => str(r.expired_at) < nowIso).forEach((r) => c.s.remove('sessions', 'token_hash', str(r.token_hash)));
  c.s.insert('sessions', { token_hash: sha256('tok:' + token), user_id: user.id, device_id: str(deviceRow(c)?.id), expired_at: exp, created_at: nowIso });
  return { token, user: publicUser(user), permissions: permsFor(c.s, str(user.role)), expired_at: exp };
}

function authenticate(c: Ctx) {
  if (!c.req.token) fail('AUTH_REQUIRED', 'Silakan login dulu.');
  const h = sha256('tok:' + c.req.token);
  const ses = c.s.all('sessions').find((r) => r.token_hash === h);
  if (!ses || str(ses.expired_at) < iso(c.env)) fail('AUTH_REQUIRED', 'Sesi berakhir. Silakan login lagi.');
  const user = c.s.all('users').find((u) => u.id === ses!.user_id);
  if (!user || !bool(user.aktif)) fail('AUTH_REQUIRED', 'Akun tidak aktif.');
  checkDevice(c, user!, false);
  c.user = user;
  c.perms = permsFor(c.s, str(user!.role));
}

// ---------------- order ----------------
const pad = (n: number, l = 2) => String(n).padStart(l, '0');
/** Kunci counter nomor nota: per kode PC per bulan. */
export const counterKey = (kode: string, ymd: string) => `nota-${kode}-${ymd.slice(0, 7)}`;
/** FT-K1-1026-0001 */
export const formatNota = (prefix: string, kode: string, ymd: string, n: number) => `${prefix || 'FT'}-${kode}-${ymd.slice(5, 7)}${ymd.slice(2, 4)}-${pad(n, 4)}`;

function bumpCounter(c: Ctx, key: string, value: number) {
  const row = c.s.all('counters').find((r) => r.key === key);
  if (!row) c.s.insert('counters', { key, value });
  else if (Number(row.value) < value) c.s.update('counters', 'key', key, { value });
}

function statusBayar(total: number, terbayar: number) {
  if (terbayar >= total && total > 0) return 'lunas';
  if (terbayar > 0) return 'dp';
  return total === 0 ? 'lunas' : 'belum';
}

/**
 * Hitung ulang terbayar & sisa nota.
 * Tagihan bersih = total − nilai yang dibatalkan. Terbayar = semua pembayaran − uang yang sudah dikembalikan (refund / jadi deposit).
 * Sisa negatif = konsumen lebih bayar dan refund-nya belum dibayar.
 */
/** Gerakan uang per kasir per metode di satu hari untuk tutup kas: pembayaran (bukan deposit) + deposit masuk − refund dibayar. */
function kasHarian(c: Ctx, t: string) {
  const out: { kasir_id: string; method_id: string; nominal: number }[] = [];
  c.s.all('payments').forEach((x) => { if (x.tanggal === t && x.method_id !== DEPOSIT) out.push({ kasir_id: str(x.kasir_id), method_id: str(x.method_id), nominal: Number(x.nominal || 0) }); });
  c.s.all('deposit_moves').forEach((m) => { if (m.tanggal === t && m.jenis === 'topup') out.push({ kasir_id: str(m.kasir_id), method_id: str(m.method_id), nominal: Number(m.masuk || 0) }); });
  c.s.all('refunds').forEach((r) => { if (r.status === 'dibayar' && str(r.dibayar_at).slice(0, 10) === t) out.push({ kasir_id: str(r.kasir_id), method_id: str(r.method_id), nominal: -Number(r.nominal || 0) }); });
  return out;
}

function recalcOrder(c: Ctx, orderId: string) {
  const o = c.s.all('orders').find((x) => x.id === orderId)!;
  const bayar = c.s.all('payments').filter((x) => x.order_id === orderId).reduce((a, x) => a + Number(x.nominal || 0), 0);
  const terbayar = bayar - Number(o.dikembalikan || 0);
  const net = Number(o.total) - Number(o.batal_nilai || 0);
  const sisa = net - terbayar;
  const status = bool(o.batal) || (str(o.status_batal) === 'penuh' && net <= 0 && sisa === 0) ? 'batal' : statusBayar(net, terbayar);
  c.s.update('orders', 'id', orderId, { terbayar, sisa, status_bayar: status, ...stamp(c, false) });
}

function orderDetail(c: Ctx, id: string) {
  const o = c.s.all('orders').find((x) => x.id === id) || fail('NOT_FOUND', 'Nota tidak ditemukan.');
  const cu = c.s.all('customers').find((x) => x.id === (o as Row).customer_id) || {};
  const users = Object.fromEntries(c.s.all('users').map((x) => [x.id, x.nama]));
  const methods: Record<string, unknown> = { ...Object.fromEntries(c.s.all('payment_methods').map((x) => [x.id, x.nama])), [DEPOSIT]: 'Deposit' };
  const machines = Object.fromEntries(c.s.all('machines').map((x) => [x.id, x.nama]));
  const canCost = !!c.perms?.['master.harga_beli']?.lihat;
  const jenis = Object.fromEntries(c.s.all('products').map((x) => [x.id, x.jenis_harga]));
  return {
    order: { ...(o as Row), customer_nama: str((cu as Row).nama), customer_telp: str((cu as Row).telp), customer_tipe: str((cu as Row).tipe), customer_kode: str((cu as Row).kode), cs_nama: str(users[str((o as Row).cs_id)]) },
    items: c.s.all('order_items').filter((i) => i.order_id === id).map((i) => ({ ...i, harga_beli: canCost ? i.harga_beli : null, hpp_bahan: canCost ? i.hpp_bahan : null, hpp_klik: canCost ? i.hpp_klik : null, mesin_nama: str(machines[str(i.mesin_id)]), jenis_harga: str(jenis[str(i.product_id)]) })),
    payments: c.s.all('payments').filter((x) => x.order_id === id).sort((a, b) => str(a.created_at).localeCompare(str(b.created_at)))
      .map((x) => ({ ...x, method_nama: str(methods[str(x.method_id)]), kasir_nama: str(users[str(x.kasir_id)]) })),
    payment_methods: c.s.all('payment_methods').filter((m) => bool(m.aktif)).map((m) => ({ id: m.id, nama: m.nama, jenis: m.jenis })),
    deposit_saldo: batal.saldoBebas(c, str((o as Row).customer_id)),
    pembatalan: c.s.all('cancellations').filter((x) => x.order_id === id).sort((a, b) => str(b.created_at).localeCompare(str(a.created_at)))
      .map((x) => ({ id: x.id, nomor: x.nomor, status: x.status, jenis: x.jenis, nilai_item: x.nilai_item, nilai_batal: x.nilai_batal, ditahan: x.ditahan, alasan: x.alasan, penyelesaian: x.penyelesaian, kelebihan: x.kelebihan, created_at: x.created_at, diajukan: str(users[str(x.created_by)]) })),
    refund_jalan: c.s.all('refunds').filter((r) => r.order_id === id && r.status === 'siap').map((r) => ({ id: r.id, nomor: r.nomor, nominal: r.nominal, cara: r.cara })),
  };
}

/**
 * Buat nota. Idempotent: id dari klien (uuid), kirim ulang = hasil sama.
 * Nomor: PC terdaftar membuat nomornya sendiri (bisa offline); server memastikan unik dan menggeser counter.
 * Perangkat tanpa kode PC (HP/laptop owner) dinomori server dengan kode dari pengaturan `kode_pc_web` (default W), hanya online.
 */
function createOrder(c: Ctx, p: any) {
  const id = str(p.id);
  if (!/^ord_[a-z0-9]{8,40}$/.test(id)) fail('VALIDATION', 'ID nota tidak valid.');
  const existing = c.s.all('orders').find((x) => x.id === id);
  if (existing) return { ...orderDetail(c, id), duplikat: true };

  const st = settingsMap(c.s);
  const today = c.env.today();
  const offline = bool(p.dibuat_offline);
  let tanggal = today;
  if (offline && isYmd(str(p.tanggal))) {
    if (str(p.tanggal) > today) fail('VALIDATION', 'Tanggal nota offline lebih dari hari ini. Periksa jam komputer.');
    if (str(p.tanggal) < addDays(today, -14)) fail('VALIDATION', 'Nota offline lebih dari 14 hari. Hubungi admin.');
    tanggal = str(p.tanggal);
  }

  const cust = c.s.all('customers').find((x) => x.id === p.customer_id) || fail('VALIDATION', 'Pilih konsumen.');
  const tipe = (cust as Row).tipe === 'reseller' ? 'reseller' : 'enduser';
  const rawItems: any[] = Array.isArray(p.items) ? p.items : [];
  if (!rawItems.length) fail('VALIDATION', 'Nota belum berisi item.');
  if (rawItems.length > 60) fail('VALIDATION', 'Maksimal 60 item per nota.');

  const products = Object.fromEntries(c.s.all('products').map((x) => [x.id, x]));
  const prices = c.s.all('price_history');
  const costs = c.s.all('cost_history');
  const minQty = Number(st.min_qty_banyak || 26);
  const canManual = !!c.perms?.['kasir.harga_manual']?.ubah;

  const items = rawItems.map((r, idx) => {
    const prod = products[str(r.product_id)] as Row | undefined;
    if (!prod) fail('VALIDATION', `Item ${idx + 1}: produk tidak ditemukan.`);
    if (!bool(prod!.aktif) && !offline) fail('VALIDATION', `Item ${idx + 1}: ${prod!.nama} sudah nonaktif.`);
    const qty = Math.round(Number(r.qty));
    if (!(qty >= 1 && qty <= 1000000)) fail('VALIDATION', `Item ${idx + 1}: jumlah tidak valid.`);
    const jenis = str(prod!.jenis_harga);
    const sisi = jenis === 'matriks' && Number(prod!.sisi) === 2 ? 2 : 1; // 1 sisi / 2 sisi (BB) melekat di produk
    const ukuran = jenis === 'cutting' ? Math.max(0, Math.min(3, Math.round(Number(r.ukuran) || 0))) : 0;
    const prow = hargaBerlaku(prices.filter((x) => x.product_id === prod!.id) as any, tanggal) as any;
    const calc = hitungHarga({ jenis: jenis as any, harga: prow, tipe, qty, sisi: sisi as 1 | 2, ukuran, minQtyBanyak: effBanyak(prod!.min_banyak, minQty) });
    const clientPrice = Math.round(Number(r.harga_satuan));
    let harga = calc.harga;
    let manual = false;
    if (jenis === 'manual' || bool(r.harga_manual)) {
      if (jenis !== 'manual' && !canManual) fail('FORBIDDEN', `Item ${idx + 1}: Anda tidak punya izin mengubah harga.`);
      if (!(clientPrice >= 0)) fail('VALIDATION', `Item ${idx + 1}: isi harga.`);
      harga = clientPrice; manual = true;
    } else if (offline && clientPrice >= 0 && clientPrice !== calc.harga) {
      // nota offline memakai harga yang tersimpan di perangkat saat itu; dicatat apa adanya
      harga = clientPrice;
    }
    if (harga == null) fail('VALIDATION', `Item ${idx + 1}: ${prod!.nama} belum punya harga yang berlaku.`);
    const cost = costs.filter((x) => x.product_id === prod!.id && str(x.berlaku_mulai) <= tanggal).sort((a, b) => str(b.berlaku_mulai).localeCompare(str(a.berlaku_mulai)))[0];
    return {
      id: `${id}-i${idx + 1}`, order_id: id, product_id: prod!.id, nama_produk: prod!.nama, keterangan: str(r.keterangan).slice(0, 200), qty, sisi, ukuran_cutting: ukuran,
      klik: jenis === 'matriks' ? qty * sisi : qty, tier: manual ? 'manual' : str(calc.tier), harga_satuan: harga, harga_beli: cost ? Number(cost.harga_beli) : null,
      harga_manual: manual, subtotal: (harga as number) * qty, mesin_id: str(prod!.mesin_id), status_produksi: 'antrian', operator_id: '', selesai_at: '',
      price_version_id: str(prow?.id),
    };
  });
  const total = items.reduce((a, i) => a + i.subtotal, 0);

  // ---- nomor nota ----
  const dev = deviceRow(c);
  const kodeDev = dev && dev.status === 'disetujui' ? str(dev.kode_pc) : '';
  const prefix = st.prefix_nota || 'FT';
  const used = new Set(c.s.all('orders').map((o) => str(o.nomor)));
  let kode = kodeDev, no = 0, nomor = '', renomor = false;
  if (kodeDev && str(p.kode_pc) === kodeDev && Number(p.no_urut) > 0) {
    no = Math.round(Number(p.no_urut));
    nomor = formatNota(prefix, kode, tanggal, no);
    if (used.has(nomor)) renomor = true;
  } else if (offline) {
    fail('VALIDATION', 'Perangkat ini tidak terdaftar, jadi tidak bisa membuat nota offline.');
  }
  if (!nomor || renomor) {
    if (!kode) kode = (st.kode_pc_web || 'W').toUpperCase();
    const key = counterKey(kode, tanggal);
    let n = Number(c.s.all('counters').find((r) => r.key === key)?.value || 0);
    do { n++; nomor = formatNota(prefix, kode, tanggal, n); } while (used.has(nomor));
    no = n;
  }
  bumpCounter(c, counterKey(kode, tanggal), no);

  const now = iso(c.env);
  const order: Row = {
    id, nomor, tanggal, kode_pc: kode, no_urut: no, customer_id: (cust as Row).id, cs_id: str(c.user!.id), total, terbayar: 0, sisa: total,
    status_bayar: statusBayar(total, 0), status_ambil: 'belum', tgl_ambil: '', batal: false, alasan_batal: '', dibuat_offline: offline,
    catatan: str(p.catatan).slice(0, 300), desain: str(p.desain).slice(0, 200), janji_selesai: str(p.janji_selesai).slice(0, 20), created_at: offline && str(p.created_at) ? str(p.created_at) : now, created_by: str(c.user!.id), updated_at: now, updated_by: str(c.user!.id),
  };
  c.s.insert('orders', order);
  items.forEach((i) => c.s.insert('order_items', { ...i, created_at: now, created_by: str(c.user!.id), updated_at: now, updated_by: str(c.user!.id) }));

  const pay = p.payment;
  // pembayaran saat order hanya untuk user yang juga punya akses Kasir (FO normalnya tidak menerima uang)
  if (pay && Number(pay.nominal) > 0 && c.perms?.kasir?.tambah) {
    const method = c.s.all('payment_methods').find((m) => m.id === pay.method_id) || fail('VALIDATION', 'Pilih metode pembayaran.');
    const nominal = Math.min(Math.round(Number(pay.nominal)), total);
    c.s.insert('payments', { id: `${id}-p1`, order_id: id, tanggal, nominal, method_id: (method as Row).id, kasir_id: str(c.user!.id), catatan: 'Bayar saat order', ...stamp(c, true) });
    recalcOrder(c, id);
    ext.hooks.onPayment(c, id);
  }
  log(c, 'nota_baru', 'orders', id, `Nota ${nomor} ${(cust as Row).nama}: ${items.length} item, total ${total.toLocaleString('id-ID')}${offline ? ' — dibuat offline' : ''}${renomor ? ` — nomor diganti dari ${formatNota(prefix, kodeDev, tanggal, Math.round(Number(p.no_urut)))}` : ''}`);
  return { ...orderDetail(c, id), renomor, nomor_awal: renomor ? formatNota(prefix, kodeDev, tanggal, Math.round(Number(p.no_urut))) : '' };
}

// ---------------- handler ----------------
type Handler = (c: Ctx, p: any) => unknown;
const MASTER: Record<string, { perm: string; label: string; prefix: string; required: string[] }> = {
  customers: { perm: 'master.konsumen', label: 'konsumen', prefix: 'cus', required: ['nama'] },
  suppliers: { perm: 'master.supplier', label: 'supplier', prefix: 'sup', required: ['nama'] },
  machines: { perm: 'master.mesin', label: 'mesin', prefix: 'mes', required: ['nama'] },
  payment_methods: { perm: 'master.metode', label: 'metode bayar', prefix: 'pay', required: ['nama'] },
  product_categories: { perm: 'master.produk', label: 'kategori produk', prefix: 'kat', required: ['nama'] },
};

/** Konsumen: kode selalu dari sistem; jenis Percetakan = harga reseller, End user = harga end user. */
const custKodeBerikut = (rows: Row[]) => String(rows.reduce((a, x) => Math.max(a, Number(x.kode) || 0), 1000) + 1);
/** Jenis konsumen dari teks bebas: "reseller", "percetakan", "01", "1", "01 · Percetakan" → reseller; selain itu end user. */
const custTipe = (v: unknown) => { const t = str(v).trim().toLowerCase(); return /^0?1(\D|$)/.test(t) || /reseller|percetakan/.test(t) ? 'reseller' : 'enduser'; };
function custRapikan(r: Row): string {
  r.nama = str(r.nama).trim(); r.telp = str(r.telp).trim(); r.tipe = custTipe(r.tipe); r.kode_jenis = r.tipe === 'reseller' ? '01' : '02';
  r.percetakan = r.tipe === 'reseller' ? str(r.percetakan).trim() : '';
  if (!r.nama) return 'Nama wajib diisi.';
  if (!r.telp) return 'Telepon wajib diisi.';
  if (r.tipe === 'reseller' && !r.percetakan) return 'Nama percetakan wajib diisi untuk konsumen percetakan.';
  return '';
}

function productWithPrice(s: Store, p: Row, today: string, prices?: Row[]) {
  const rows = (prices || s.all('price_history')).filter((r) => r.product_id === p.id) as any[];
  const harga = hargaBerlaku(rows, today);
  const next = rows.filter((r) => r.berlaku_mulai > today).sort((a, b) => a.berlaku_mulai.localeCompare(b.berlaku_mulai))[0] || null;
  const withTk = (row: any) => (row ? { ...row, tingkat: parseTingkat(row.tingkat) } : row);
  return { ...p, harga: withTk(harga), harga_berikutnya: withTk(next) };
}

// ---------------- Input Massal FO: pencocokan ke master ----------------
const normT = (s: unknown) => str(s).toLowerCase().replace(/\s+/g, ' ');
/** Skor kemiripan sederhana 0–100 untuk saran pencocokan. */
function skorMirip(q: string, t: string): number {
  if (!q || !t) return 0;
  if (q === t) return 100;
  if (t.startsWith(q) || q.startsWith(t)) return 82;
  if (t.includes(q) || q.includes(t)) return 64;
  const a = q.split(' '); const b = new Set(t.split(' '));
  let hit = 0; a.forEach((w) => { if (w.length > 1 && b.has(w)) hit++; });
  return hit ? Math.min(58, 28 + hit * 12) : 0;
}
/** Cocokkan konsumen: kode persis → nama/percetakan persis → saran mirip (owner yang memilih). */
function cariKonsumen(cust: Row[], teks: string) {
  const k = str(teks);
  if (k) { const byK = cust.find((x) => str(x.kode) === k); if (byK) return { id: str(byK.id), saran: [] as Row[] }; }
  const q = normT(teks); if (!q) return { id: '', saran: [] as Row[] };
  const ex = cust.find((x) => normT(x.nama) === q || (str(x.percetakan) && normT(x.percetakan) === q));
  if (ex) return { id: str(ex.id), saran: [] as Row[] };
  const saran = cust.map((x) => ({ x, s: Math.max(skorMirip(q, normT(x.nama)), skorMirip(q, normT(x.percetakan))) }))
    .filter((r) => r.s >= 58).sort((a, b) => b.s - a.s).slice(0, 4)
    .map((r) => ({ id: str(r.x.id), kode: str(r.x.kode), nama: str(r.x.nama), percetakan: str(r.x.percetakan), tipe: str(r.x.tipe) === 'reseller' ? 'reseller' : 'enduser' }));
  return { id: '', saran };
}
/** Cocokkan produk: kode persis → nama persis → saran mirip. */
function cariProduk(prods: Row[], teks: string) {
  const k = str(teks);
  if (k) { const byK = prods.find((x) => str(x.kode) === k); if (byK) return { id: str(byK.id), saran: [] as Row[] }; }
  const q = normT(teks); if (!q) return { id: '', saran: [] as Row[] };
  const ex = prods.find((x) => normT(x.nama) === q);
  if (ex) return { id: str(ex.id), saran: [] as Row[] };
  const saran = prods.map((x) => ({ x, s: skorMirip(q, normT(x.nama)) }))
    .filter((r) => r.s >= 58).sort((a, b) => b.s - a.s).slice(0, 4)
    .map((r) => ({ id: str(r.x.id), kode: str(r.x.kode), nama: str(r.x.nama), jenis_harga: str(r.x.jenis_harga) }));
  return { id: '', saran };
}

function tiersFrom(p: any): Row {
  const o: Row = {};
  TIERS.forEach((t) => (o[t.key] = numOrNull(p[t.key])));
  return o;
}

const BB_KEYS = ['rb_bb', 'rs_bb', 'eb_bb', 'es_bb'] as const;
/**
 * Harga BB (2 sisi) model lama → produk 2 sisi tersendiri: kode "<kode>BB", nama "<nama> BB",
 * mesin/kategori/resep sama, harga diambil dari kolom BB. Dipakai saat import dan tombol "Pisahkan BB".
 */
function splitBB(c: Ctx, base: Row, harga: Row, mulai: string, catatan: string): 'baru' | 'ubah' | '' {
  const tiers: Row = { rb: harga.rb_bb ?? null, rs: harga.rs_bb ?? null, eb: harga.eb_bb ?? null, es: harga.es_bb ?? null, rb_bb: null, rs_bb: null, eb_bb: null, es_bb: null };
  if (['rb', 'rs', 'eb', 'es'].every((k) => tiers[k] == null)) return '';
  const kode = `${str(base.kode)}BB`;
  const nama = /(^|\s)bb(\s|$)/i.test(str(base.nama)) ? str(base.nama) : `${str(base.nama)} BB`;
  const data = { kode, nama, kategori: base.kategori, mesin_id: base.mesin_id, jenis_harga: 'matriks', satuan: base.satuan || 'lembar', aktif: base.aktif !== false, kertas_sendiri: bool(base.kertas_sendiri), sisi: 2 };
  let row = c.s.all('products').find((x) => str(x.kode).toLowerCase() === kode.toLowerCase());
  let hasil: 'baru' | 'ubah';
  if (row) { c.s.update('products', 'id', str(row.id), { ...data, ...stamp(c, false) }); hasil = 'ubah'; }
  else {
    row = c.s.insert('products', { id: newId(c.env, 'prd'), ...data, ...stamp(c, true) }); hasil = 'baru';
    c.s.all('recipes').filter((r) => r.product_id === base.id).forEach((r) => c.s.insert('recipes', { ...r, id: newId(c.env, 'rcp'), product_id: row!.id, ...stamp(c, true) }));
  }
  const cur = hargaBerlaku(c.s.all('price_history').filter((x) => x.product_id === row!.id) as any, mulai) as any;
  if (!cur || ['rb', 'rs', 'eb', 'es'].some((k) => (cur[k] ?? null) !== (tiers[k] ?? null))) { try { addPrice(c, str(row!.id), mulai, tiers, catatan); } catch { /* harga terjadwal lebih baru: biarkan */ } }
  return hasil;
}

/** Tambah harga baru untuk produk. Harga lama diberi tanggal akhir, tidak pernah dihapus. */
/** Bangun data harga (8 kolom tier + kolom "tingkat") dari payload, sesuai jenis harga produk. */
function tierDataFor(jenis: string, payload: any): Row {
  const t = tiersFrom(payload);
  if (jenis === 'matriks') BB_KEYS.forEach((k) => { t[k] = null; });
  if (jenis === 'bertingkat') {
    TIERS.forEach((tt) => { t[tt.key] = null; }); // produk bertingkat tidak memakai 8 kolom tier
    const arr = parseTingkat(payload?.tingkat);
    t.tingkat = arr.length && arr.some((x) => x.r != null || x.e != null) ? stringifyTingkat(arr) : '';
  } else {
    t.tingkat = ''; // jenis lain: kosongkan tangga
  }
  return t;
}

function addPrice(c: Ctx, productId: string, mulai: string, tiers: Row, catatan: string) {
  if (!isYmd(mulai)) fail('VALIDATION', 'Tanggal berlaku tidak valid.');
  const rows = c.s.all('price_history').filter((r) => r.product_id === productId).sort((a, b) => str(b.berlaku_mulai).localeCompare(str(a.berlaku_mulai)));
  const latest = rows[0];
  if (latest && mulai < str(latest.berlaku_mulai)) fail('VALIDATION', `Tanggal berlaku harus sama atau setelah harga terakhir (${latest.berlaku_mulai}).`);
  const adaTier = TIERS.some((t) => tiers[t.key] != null);
  const tk = str(tiers.tingkat).trim();
  const adaTingkat = tk !== '' && tk !== '[]';
  if (!adaTier && !adaTingkat) fail('VALIDATION', 'Isi minimal satu harga.');
  if (latest && mulai === str(latest.berlaku_mulai)) {
    // koreksi harga di tanggal yang sama: perbarui baris itu
    return { row: c.s.update('price_history', 'id', str(latest.id), { ...tiers, catatan: catatan || str(latest.catatan), ...stamp(c, false) }), koreksi: true, sebelum: latest };
  }
  if (latest && !str(latest.berlaku_sampai)) c.s.update('price_history', 'id', str(latest.id), { berlaku_sampai: addDays(mulai, -1), ...stamp(c, false) });
  const row = c.s.insert('price_history', { id: newId(c.env, 'prc'), product_id: productId, berlaku_mulai: mulai, berlaku_sampai: '', ...tiers, catatan, ...stamp(c, true) });
  return { row, koreksi: false, sebelum: latest };
}

function pctLabel(before: any, after: any) {
  const a = Number(before?.rb), b = Number(after?.rb);
  if (!a || !b) return '';
  const pct = ((b - a) / a) * 100;
  return ` (${pct >= 0 ? '+' : ''}${pct.toFixed(1)}%)`;
}

const handlers: Record<string, { auth: boolean; fn: Handler }> = {
  ping: { auth: false, fn: (c) => ({ ok: true, version: API_VERSION, time: iso(c.env), nama_usaha: str(settingsMap(c.s).nama_usaha) }) },
  /** Status perangkat ini sebelum login (dipakai layar pendaftaran aplikasi desktop). Hanya untuk perangkat pemanggil sendiri. */
  'device.check': {
    auth: false,
    fn: (c) => {
      const d = deviceRow(c);
      return d ? { terdaftar: true, status: d.status, kode_pc: d.kode_pc, nama: d.nama, lokasi: d.lokasi, role_izin: parseRoles(d.role_izin) } : { terdaftar: false };
    },
  },

  'auth.login': {
    auth: false,
    fn: (c, p) => {
      const username = str(p.username).toLowerCase();
      const user = c.s.all('users').find((u) => str(u.username).toLowerCase() === username);
      if (!user || !bool(user.aktif) || hashPassword(str(p.password), str(user.salt)) !== user.password_hash) {
        fail('LOGIN_FAILED', 'Username atau password salah.');
      }
      if (!isTop(user!.role) && maintenanceOf(c.s, c.env).aktif) fail('MAINTENANCE', MAINT_MSG);
      checkHours(c, user!);
      c.s.withLock(() => checkDevice(c, user!, true, cleanInfo(p.device)));
      c.user = user;
      const ses = c.s.withLock(() => makeSession(c, user!));
      log(c, 'login', 'users', str(user!.id), 'Login berhasil');
      return ses;
    },
  },
  'auth.me': { auth: true, fn: (c) => ({ user: publicUser(c.user!), permissions: c.perms }) },
  /** Lupa password langkah 1: kirim kode 6 angka ke email akun. Jawaban selalu sama supaya tidak bisa dipakai menebak akun. */
  'auth.forgot': {
    auth: false,
    fn: (c, p) => {
      const umum = { ok: true, pesan: 'Bila username/email itu terdaftar dan punya email, kode reset sudah dikirim. Cek kotak masuk & folder spam.' };
      const u = cariAkun(c.s, str(p.akun));
      const email = str(u?.email).trim();
      if (!u || !bool(u.aktif) || !EMAIL_RE.test(email)) return umum;
      if (!c.env.sendMail) {
        // mode demo: tidak ada email, kode ditampilkan langsung
        const kode = String(parseInt(c.env.uuid().replace(/-/g, '').slice(0, 8), 16) % 1000000).padStart(6, '0');
        c.s.withLock(() => c.s.update('users', 'id', str(u.id), { reset_hash: sha256(`rst:${kode}:${u.salt}`), reset_exp: new Date(c.env.now().getTime() + RESET_MENIT * 60000).toISOString(), reset_coba: 0, reset_kirim: iso(c.env) }));
        return { ...umum, kode_demo: kode };
      }
      const now = c.env.now();
      if (str(u.reset_kirim) && now.getTime() - new Date(str(u.reset_kirim)).getTime() < RESET_JEDA_DETIK * 1000) return umum; // anti-spam
      const kode = String(parseInt(c.env.uuid().replace(/-/g, '').slice(0, 8), 16) % 1000000).padStart(6, '0');
      const exp = new Date(now.getTime() + RESET_MENIT * 60000).toISOString();
      c.s.withLock(() => c.s.update('users', 'id', str(u.id), { reset_hash: sha256(`rst:${kode}:${u.salt}`), reset_exp: exp, reset_coba: 0, reset_kirim: iso(c.env) }));
      const usaha = str(settingsMap(c.s).nama_usaha) || 'Fortuner POS';
      const html = `<div style="font-family:Arial,sans-serif;max-width:460px;margin:auto;color:#111">
<div style="background:#111;color:#fff;padding:16px 20px;border-radius:12px 12px 0 0"><b style="color:#F26B1D">${usaha}</b> · Reset password</div>
<div style="border:1px solid #eee;border-top:0;padding:20px;border-radius:0 0 12px 12px">
<p>Halo ${str(u.nama)},</p><p>Kode untuk mengatur ulang password akun <b>${str(u.username)}</b>:</p>
<div style="font-size:32px;font-weight:800;letter-spacing:8px;background:#FFF1E8;color:#F26B1D;text-align:center;padding:14px;border-radius:10px">${kode}</div>
<p style="color:#555;font-size:13px">Berlaku ${RESET_MENIT} menit. Jangan berikan kode ini kepada siapa pun. Bila Anda tidak meminta reset password, abaikan email ini; password lama tetap berlaku.</p></div></div>`;
      const text = `Kode reset password ${usaha} untuk akun ${str(u.username)}: ${kode}\nBerlaku ${RESET_MENIT} menit. Abaikan bila Anda tidak memintanya.`;
      try { c.env.sendMail(email, `Kode reset password ${usaha}: ${kode}`, html, text); }
      catch (e) { fail('MAIL_FAILED', 'Email gagal dikirim. Hubungi owner/admin untuk reset password.'); }
      c.user = u;
      log(c, 'lupa_password', 'users', str(u.id), `Kode reset dikirim ke ${maskEmail(email)}`);
      return umum;
    },
  },
  /** Lupa password langkah 2: kode + password baru. */
  'auth.reset': {
    auth: false,
    fn: (c, p) => {
      const salah = () => fail('VALIDATION', 'Kode salah atau sudah kedaluwarsa. Minta kode baru.');
      const baru = str(p.baru);
      if (baru.length < 6) fail('VALIDATION', 'Password baru minimal 6 karakter.');
      return c.s.withLock(() => {
        const u = cariAkun(c.s, str(p.akun));
        if (!u || !bool(u.aktif) || !str(u.reset_hash) || str(u.reset_exp) < iso(c.env)) salah();
        if (Number(u!.reset_coba || 0) >= RESET_MAKS_COBA) { c.s.update('users', 'id', str(u!.id), { reset_hash: '', reset_exp: '' }); fail('VALIDATION', 'Terlalu banyak percobaan. Minta kode baru.'); }
        if (sha256(`rst:${str(p.kode).trim()}:${u!.salt}`) !== u!.reset_hash) { c.s.update('users', 'id', str(u!.id), { reset_coba: Number(u!.reset_coba || 0) + 1 }); salah(); }
        const salt = c.env.uuid();
        c.s.update('users', 'id', str(u!.id), { salt, password_hash: hashPassword(baru, salt), harus_ganti_password: false, reset_hash: '', reset_exp: '', reset_coba: 0 });
        c.s.all('sessions').filter((x) => x.user_id === u!.id).forEach((x) => c.s.remove('sessions', 'token_hash', str(x.token_hash)));
        c.user = u;
        log(c, 'reset_password', 'users', str(u!.id), 'Password diatur ulang lewat kode email');
        return { ok: true, username: str(u!.username) };
      });
    },
  },
  /** Email akun sendiri (untuk lupa password). */
  'auth.setEmail': {
    auth: true,
    fn: (c, p) => {
      const email = str(p.email).trim().toLowerCase();
      if (email && !EMAIL_RE.test(email)) fail('VALIDATION', 'Format email tidak valid.');
      if (hashPassword(str(p.password), str(c.user!.salt)) !== c.user!.password_hash) fail('VALIDATION', 'Password salah.');
      return c.s.withLock(() => {
        if (email && c.s.all('users').some((x) => str(x.email).toLowerCase() === email && x.id !== c.user!.id)) fail('VALIDATION', 'Email itu sudah dipakai akun lain.');
        const row = c.s.update('users', 'id', str(c.user!.id), { email });
        log(c, 'ubah_email', 'users', str(c.user!.id), email ? `Email diatur: ${maskEmail(email)}` : 'Email dihapus');
        return publicUser(row!);
      });
    },
  },
  'auth.logout': {
    auth: true,
    fn: (c) => { c.s.remove('sessions', 'token_hash', sha256('tok:' + c.req.token)); return { ok: true }; },
  },
  'auth.changePassword': {
    auth: true,
    fn: (c, p) => {
      if (hashPassword(str(p.lama), str(c.user!.salt)) !== c.user!.password_hash) fail('VALIDATION', 'Password lama salah.');
      if (str(p.baru).length < 6) fail('VALIDATION', 'Password baru minimal 6 karakter.');
      const salt = c.env.uuid();
      c.s.update('users', 'id', str(c.user!.id), { salt, password_hash: hashPassword(str(p.baru), salt), harus_ganti_password: false, ...stamp(c, false) });
      log(c, 'ganti_password', 'users', str(c.user!.id), 'Mengganti password sendiri');
      return { ok: true };
    },
  },

  // ----- perangkat -----
  'device.list': {
    auth: true,
    fn: (c) => {
      need(c, 'pengaturan.perangkat');
      const mine = deviceRow(c);
      return c.s.all('devices').map(({ device_hash: _h, ...d }) => ({ ...d, is_this_device: !!mine && d.id === mine.id }));
    },
  },
  'device.status': {
    auth: true,
    fn: (c) => {
      const d = deviceRow(c);
      return d ? { terdaftar: true, status: d.status, kode_pc: d.kode_pc, nama: d.nama, lokasi: d.lokasi, role_izin: parseRoles(d.role_izin), printer_koneksi: d.printer_koneksi, printer_alamat: d.printer_alamat, lebar_kertas: d.lebar_kertas, laci_otomatis: d.laci_otomatis } : { terdaftar: false };
    },
  },
  'device.registerThis': {
    auth: true,
    fn: (c, p) => {
      need(c, 'pengaturan.perangkat', 'tambah');
      if (!c.req.deviceId) fail('VALIDATION', 'ID perangkat tidak terbaca.');
      const kode = str(p.kode_pc).toUpperCase();
      if (!/^[A-Z0-9]{1,4}$/.test(kode)) fail('VALIDATION', 'Kode PC 1–4 huruf/angka, misalnya K1.');
      if (!str(p.nama)) fail('VALIDATION', 'Nama perangkat wajib diisi.');
      return c.s.withLock(() => {
        const mine = deviceRow(c);
        const dup = c.s.all('devices').find((d) => str(d.kode_pc).toUpperCase() === kode && d.id !== mine?.id && d.status !== 'dicabut');
        if (dup) fail('VALIDATION', `Kode PC ${kode} sudah dipakai "${dup.nama}".`);
        if (mine?.status !== 'disetujui') checkDeviceLimit(c, str(mine?.id || ''));
        const info = cleanInfo(p.info);
        const data: Row = { kode_pc: kode, nama: str(p.nama), jenis: p.jenis === 'desktop' ? 'desktop' : 'web', status: 'disetujui', disetujui_oleh: str(c.user!.nama), last_seen: iso(c.env),
          lokasi: str(p.lokasi), role_izin: cleanRoles(p.role_izin), ...(info.nama ? { nama_komputer: info.nama } : {}), ...(info.versi ? { versi_app: info.versi } : {}) };
        let row: Row | null;
        if (mine) row = c.s.update('devices', 'id', str(mine.id), { ...data, ...stamp(c, false) });
        else row = c.s.insert('devices', { id: newId(c.env, 'dev'), device_hash: sha256('dev:' + c.req.deviceId), printer_koneksi: '', printer_alamat: '', lebar_kertas: '80', laci_otomatis: false, ...data, ...stamp(c, true) });
        log(c, 'daftar_perangkat', 'devices', str(row!.id), `Mendaftarkan ${str(data.nama)} (${kode})`);
        const { device_hash: _h, ...rest } = row!;
        return rest;
      });
    },
  },
  /** Catat buka laci manual dari halaman kasir (aplikasi desktop). */
  'drawer.open': {
    auth: true,
    fn: (c, p) => {
      need(c, 'kasir', 'tambah');
      const d = deviceRow(c);
      log(c, 'buka_laci', 'devices', str(d?.id), `Buka laci manual di ${str(d?.kode_pc) || 'perangkat tak terdaftar'}`, str(p.alasan).slice(0, 120));
      return { ok: true };
    },
  },
  'device.save': {
    auth: true,
    fn: (c, p) => {
      need(c, 'pengaturan.perangkat', 'ubah');
      const d = p.device || {};
      const cur = c.s.all('devices').find((x) => x.id === d.id) || fail('NOT_FOUND', 'Perangkat tidak ditemukan.');
      const kode = str(d.kode_pc).toUpperCase();
      if (d.status === 'disetujui' && !/^[A-Z0-9]{1,4}$/.test(kode)) fail('VALIDATION', 'Isi kode PC (misalnya K2) sebelum menyetujui perangkat.');
      if (kode && c.s.all('devices').some((x) => str(x.kode_pc).toUpperCase() === kode && x.id !== d.id && x.status !== 'dicabut')) fail('VALIDATION', `Kode PC ${kode} sudah dipakai.`);
      const patch: Row = {
        kode_pc: kode, nama: str(d.nama), jenis: d.jenis === 'desktop' ? 'desktop' : 'web', status: ['menunggu', 'disetujui', 'dicabut'].includes(d.status) ? d.status : 'menunggu',
        printer_koneksi: ['usb', 'lan'].includes(d.printer_koneksi) ? d.printer_koneksi : '', printer_alamat: str(d.printer_alamat),
        lebar_kertas: ['58', '80'].includes(String(d.lebar_kertas)) ? String(d.lebar_kertas) : '', laci_otomatis: bool(d.laci_otomatis),
        lokasi: str(d.lokasi), role_izin: cleanRoles(d.role_izin), ...stamp(c, false),
      };
      if (patch.status === 'disetujui' && (cur as Row).status !== 'disetujui') { checkDeviceLimit(c, str(d.id)); patch.disetujui_oleh = str(c.user!.nama); }
      // jangan sampai admin mengunci dirinya sendiri dari PC yang sedang dipakai
      const izin = parseRoles(patch.role_izin);
      if (izin.length && deviceRow(c)?.id === d.id && !isTop(c.user!.role) && !izin.includes(str(c.user!.role))) fail('VALIDATION', 'Role Anda tidak termasuk di daftar role PC ini, jadi Anda akan terkunci. Tambahkan role Anda atau minta owner yang mengubah.');
      const row = c.s.update('devices', 'id', str(d.id), patch)!;
      if (patch.status === 'dicabut') c.s.all('sessions').filter((x) => x.device_id === d.id).forEach((x) => c.s.remove('sessions', 'token_hash', str(x.token_hash)));
      log(c, 'ubah_perangkat', 'devices', str(d.id), `${patch.nama} (${kode || '-'}): ${patch.status}`);
      const { device_hash: _h, ...rest } = row;
      return rest;
    },
  },

  // ----- master umum -----
  'master.list': {
    auth: true,
    fn: (c, p) => {
      const m = MASTER[p.table] || fail('VALIDATION', 'Tabel tidak dikenal.');
      need(c, m!.perm);
      return c.s.all(p.table);
    },
  },
  'master.save': {
    auth: true,
    fn: (c, p) => {
      const m = MASTER[p.table] || fail('VALIDATION', 'Tabel tidak dikenal.');
      const r = { ...(p.record || {}) };
      const isNew = !r.id;
      need(c, m!.perm, isNew ? 'tambah' : 'ubah');
      m!.required.forEach((k) => { if (!str(r[k])) fail('VALIDATION', `Kolom ${k} wajib diisi.`); });
      return c.s.withLock(() => {
        const rows = c.s.all(p.table);
        if (rows.some((x) => str(x.nama).toLowerCase() === str(r.nama).toLowerCase() && x.id !== r.id && p.table !== 'customers')) fail('VALIDATION', `Nama ${m!.label} "${r.nama}" sudah ada.`);
        if (p.table === 'customers') {
          const msg = custRapikan(r);
          if (msg) fail('VALIDATION', msg);
          delete r.end_user;
          const lama = isNew ? null : rows.find((x) => x.id === r.id);
          r.kode = lama ? str(lama.kode) || custKodeBerikut(rows) : custKodeBerikut(rows); // kode tidak bisa diubah dari form
        }
        if (p.table === 'product_categories' && c.s.all('product_categories').some((x) => str(x.nama).toLowerCase() === str(r.nama).toLowerCase() && x.id !== r.id)) fail('VALIDATION', `Kategori ${r.nama} sudah ada.`);
        if (p.table === 'machines' && r.biaya_klik !== undefined) r.biaya_klik = Math.max(0, Number(String(r.biaya_klik).replace(',', '.')) || 0);
        if (p.table === 'payment_methods' && r.saldo_awal !== undefined) r.saldo_awal = Math.round(Number(String(r.saldo_awal).replace(/[^\d-]/g, '')) || 0);
        delete r.created_at; delete r.created_by;
        Object.keys(r).forEach((k) => { if (typeof r[k] === 'string') r[k] = r[k].trim(); });
        let row: Row | null;
        if (isNew) row = c.s.insert(p.table, { aktif: true, ...r, id: newId(c.env, m!.prefix), ...stamp(c, true) });
        else row = c.s.update(p.table, 'id', r.id, { ...r, ...stamp(c, false) }) || fail('NOT_FOUND', 'Data tidak ditemukan.');
        log(c, isNew ? 'tambah' : 'ubah', p.table, str(row!.id), `${isNew ? 'Menambah' : 'Mengubah'} ${m!.label} ${r.nama}`);
        return row;
      });
    },
  },

  // ----- produk & harga -----
  'products.list': {
    auth: true,
    fn: (c) => {
      need(c, 'master.produk');
      const today = c.env.today();
      const prices = c.s.all('price_history');
      return c.s.all('products').map((p) => productWithPrice(c.s, p, today, prices));
    },
  },
  'products.save': {
    auth: true,
    fn: (c, p) => {
      const r = { ...(p.product || {}) };
      const isNew = !r.id;
      need(c, 'master.produk', isNew ? 'tambah' : 'ubah');
      if (!str(r.kode)) fail('VALIDATION', 'Kode produk wajib diisi.');
      if (!str(r.nama)) fail('VALIDATION', 'Nama produk wajib diisi.');
      if (!['matriks', 'bertingkat', 'cutting', 'tetap', 'manual'].includes(r.jenis_harga)) fail('VALIDATION', 'Pilih jenis harga.');
      return c.s.withLock(() => {
        if (c.s.all('products').some((x) => str(x.kode).toLowerCase() === str(r.kode).toLowerCase() && x.id !== r.id)) fail('VALIDATION', `Kode produk ${r.kode} sudah dipakai.`);
        const ks = bool(r.kertas_sendiri);
        const mb = Math.round(Number(r.min_banyak) || 0); // 0/kosong = pakai ambang default toko
        if (mb && mb < 2) fail('VALIDATION', 'Ambang "banyak" per produk harus angka ≥ 2 (atau kosong untuk pakai default).');
        const data = { kode: str(r.kode), nama: str(r.nama), kategori: str(r.kategori), mesin_id: str(r.mesin_id), jenis_harga: r.jenis_harga, satuan: str(r.satuan) || 'lembar', aktif: r.aktif !== false, kertas_sendiri: ks, sisi: r.jenis_harga === 'matriks' && Number(r.sisi) === 2 ? 2 : 1, biaya_jasa: Math.max(0, Number(r.biaya_jasa) || 0), min_banyak: mb >= 2 ? mb : 0 };
        if (ks) c.s.all('recipes').filter((x) => x.product_id === r.id).forEach((x) => c.s.remove('recipes', 'id', str(x.id))); // upah print: tidak memakai bahan stok
        let row: Row;
        if (isNew) row = c.s.insert('products', { id: newId(c.env, 'prd'), ...data, ...stamp(c, true) });
        else row = c.s.update('products', 'id', r.id, { ...data, ...stamp(c, false) }) || fail('NOT_FOUND', 'Produk tidak ditemukan.');
        if (isNew && p.harga && data.jenis_harga !== 'manual') {
          const t = tierDataFor(data.jenis_harga, p.harga);
          const ada = TIERS.some((tt) => t[tt.key] != null) || str(t.tingkat).trim() !== '';
          if (ada) addPrice(c, str(row.id), str(p.harga.berlaku_mulai) || c.env.today(), t, 'Harga awal');
        }
        log(c, isNew ? 'tambah' : 'ubah', 'products', str(row.id), `${isNew ? 'Menambah' : 'Mengubah'} produk ${data.kode} ${data.nama}`);
        return productWithPrice(c.s, row, c.env.today());
      });
    },
  },
  /** Ubah harga BB model lama (kolom BB di produk 1 sisi) menjadi produk 2 sisi tersendiri. */
  'products.split_bb': {
    auth: true,
    fn: (c) => {
      need(c, 'master.produk', 'tambah');
      const today = c.env.today();
      const res = { dibuat: 0, diperbarui: 0 };
      c.s.withLock(() => {
        const prices = c.s.all('price_history');
        c.s.all('products').filter((p) => p.jenis_harga === 'matriks' && Number(p.sisi) !== 2).forEach((p) => {
          const h = hargaBerlaku(prices.filter((x) => x.product_id === p.id) as any, today) as any;
          if (!h || !BB_KEYS.some((k) => h[k] != null)) return;
          const r = splitBB(c, p, h, today, 'Dipisah dari harga BB');
          if (r === 'baru') res.dibuat++; else if (r === 'ubah') res.diperbarui++;
          // harga 1 sisi tetap; kolom BB lama dikosongkan supaya tidak membingungkan
          try { addPrice(c, str(p.id), today, { rb: h.rb ?? null, rs: h.rs ?? null, eb: h.eb ?? null, es: h.es ?? null, rb_bb: null, rs_bb: null, eb_bb: null, es_bb: null }, 'Harga BB dipindah ke produk 2 sisi'); } catch { /* ada harga terjadwal: kolom BB lama dibiarkan, tidak dipakai lagi */ }
        });
      });
      log(c, 'pisah_bb', 'products', '', `Pisahkan harga BB: ${res.dibuat} produk 2 sisi baru, ${res.diperbarui} diperbarui`);
      return res;
    },
  },
  'price.history': {
    auth: true,
    fn: (c, p) => {
      need(c, 'master.produk');
      return c.s.all('price_history').filter((r) => r.product_id === p.product_id).sort((a, b) => str(b.berlaku_mulai).localeCompare(str(a.berlaku_mulai))).map((r) => ({ ...r, tingkat: parseTingkat(r.tingkat) }));
    },
  },
  'price.add': {
    auth: true,
    fn: (c, p) => {
      need(c, 'master.produk', 'ubah');
      const prod = c.s.all('products').find((x) => x.id === p.product_id) || fail('NOT_FOUND', 'Produk tidak ditemukan.');
      return c.s.withLock(() => {
        const mulai = str(p.berlaku_mulai) || c.env.today();
        const jenis = str((prod as Row).jenis_harga);
        if (jenis === 'bertingkat') {
          const arr = parseTingkat(p.tingkat);
          if (!arr.length || arr.every((x) => x.r == null && x.e == null)) fail('VALIDATION', 'Isi minimal satu tingkat harga (Reseller/End user).');
        }
        const t = tierDataFor(jenis, p);
        const res = addPrice(c, str(p.product_id), mulai, t, str(p.catatan));
        log(c, res.koreksi ? 'koreksi_harga' : 'harga_baru', 'price_history', str(res.row!.id),
          `${res.koreksi ? 'Koreksi' : 'Harga baru'} ${(prod as Row).nama} berlaku ${mulai}${pctLabel(res.sebelum, res.row)}`, str(p.catatan));
        return res.row;
      });
    },
  },
  'customers.stats': {
    auth: true,
    fn: (c, p) => {
      need(c, 'master.konsumen');
      const today = c.env.today();
      // periode: from/to dikirim = rentang itu ('' keduanya = keseluruhan); tidak dikirim = bulan berjalan
      const adaPeriode = p && ('from' in p || 'to' in p);
      const from = adaPeriode ? str(p.from) : today.slice(0, 8) + '01';
      const to = adaPeriode ? str(p.to) : today;
      const dalam = (d: string) => (!from || d >= from) && (!to || d <= to);
      const tidurBatas = addDays(today, -60);
      const cust = c.s.all('customers');
      const aktif = cust.filter((x) => bool(x.aktif));
      type J = 'reseller' | 'enduser';
      const tipeOf: Record<string, J> = Object.fromEntries(cust.map((x) => [str(x.id), str(x.tipe) === 'reseller' ? 'reseller' : 'enduser']));
      const jn = (id: string): J => tipeOf[id] || 'enduser';
      const orders = c.s.all('orders').filter((o) => !bool(o.batal));
      const terakhir: Record<string, string> = {}, pertama: Record<string, string> = {};
      orders.forEach((o) => {
        const k = str(o.customer_id), d = str(o.tanggal);
        if (d > (terakhir[k] || '')) terakhir[k] = d;
        if (!pertama[k] || d < pertama[k]) pertama[k] = d;
      });
      const periode = orders.filter((o) => dalam(str(o.tanggal)));
      const pembeli = new Set(periode.map((o) => str(o.customer_id)));
      const baru = cust.filter((x) => dalam(str(x.created_at).slice(0, 10)));
      const res: Row = {
        from, to, total: cust.length, aktif: aktif.length, nonaktif: cust.length - aktif.length,
        percetakan: aktif.filter((x) => jn(str(x.id)) === 'reseller').length,
        enduser: aktif.filter((x) => jn(str(x.id)) === 'enduser').length,
        total_percetakan: cust.filter((x) => jn(str(x.id)) === 'reseller').length,
        total_enduser: cust.filter((x) => jn(str(x.id)) === 'enduser').length,
        baru: baru.length, baru_jenis: { reseller: baru.filter((x) => jn(str(x.id)) === 'reseller').length, enduser: baru.filter((x) => jn(str(x.id)) === 'enduser').length },
        transaksi: pembeli.size,
        transaksi_jenis: { reseller: [...pembeli].filter((k) => jn(k) === 'reseller').length, enduser: [...pembeli].filter((k) => jn(k) === 'enduser').length },
        tidur: aktif.filter((x) => terakhir[str(x.id)] && terakhir[str(x.id)] < tidurBatas).length,
        belum_order: aktif.filter((x) => !terakhir[str(x.id)]).length,
        omzet: null, nota: null, top: null, bulanan: null, rekap: null, piutang: null,
        // nama lama (klien versi sebelumnya)
        baru_bulan_ini: baru.length, transaksi_bulan_ini: pembeli.size,
      };
      const lihatLaporan = !!c.perms?.laporan?.lihat, lihatPiutang = !!c.perms?.piutang?.lihat;
      if (lihatLaporan) {
        const per: Record<string, { omzet: number; nota: number; batal: number; dibayar: number }> = {};
        const om = { reseller: 0, enduser: 0 }, nt = { reseller: 0, enduser: 0 };
        const bln: Record<string, { reseller: number; enduser: number; nota: number }> = {};
        periode.forEach((o) => {
          const k = str(o.customer_id), bt = Number(o.batal_nilai || 0), t = Number(o.total || 0) - bt;
          const r = (per[k] ||= { omzet: 0, nota: 0, batal: 0, dibayar: 0 });
          r.omzet += t; r.nota++; r.batal += bt; r.dibayar += Math.max(0, t - Math.max(0, Number(o.sisa || 0)));
          om[jn(k)] += t; nt[jn(k)]++;
          const m = str(o.tanggal).slice(0, 7), b = (bln[m] ||= { reseller: 0, enduser: 0, nota: 0 });
          b[jn(k)] += t; b.nota++;
        });
        const baruBln: Record<string, number> = {};
        baru.forEach((x) => { const m = str(x.created_at).slice(0, 7); baruBln[m] = (baruBln[m] || 0) + 1; });
        res.omzet = om; res.nota = nt;
        res.top = Object.entries(per).sort((a, b) => b[1].omzet - a[1].omzet).slice(0, 10).map(([id, v]) => {
          const x = cust.find((y) => y.id === id);
          return { id, nama: str(x?.nama) || '(terhapus)', percetakan: str(x?.percetakan), tipe: jn(id), omzet: v.omzet, nota: v.nota };
        });
        res.bulanan = [...new Set([...Object.keys(bln), ...Object.keys(baruBln)])].sort().slice(-36)
          .map((m) => ({ bulan: m, reseller: bln[m]?.reseller || 0, enduser: bln[m]?.enduser || 0, nota: bln[m]?.nota || 0, baru: baruBln[m] || 0 }));
        const sisa: Record<string, number> = {};
        if (lihatPiutang) orders.forEach((o) => { if (Number(o.sisa) > 0) sisa[str(o.customer_id)] = (sisa[str(o.customer_id)] || 0) + Number(o.sisa); });
        const dep: Record<string, number> = {};
        c.s.all('deposit_moves').forEach((m) => { const k = str(m.customer_id); dep[k] = (dep[k] || 0) + Number(m.masuk || 0) - Number(m.keluar || 0); });
        res.rekap = cust.map((x) => {
          const id = str(x.id), v = per[id] || { omzet: 0, nota: 0, batal: 0, dibayar: 0 };
          return {
            id, kode: str(x.kode), nama: str(x.nama), tipe: jn(id), percetakan: str(x.percetakan), telp: str(x.telp), aktif: bool(x.aktif),
            terdaftar: str(x.created_at).slice(0, 10), pertama: pertama[id] || '', terakhir: terakhir[id] || '',
            nota: v.nota, omzet: v.omzet, batal: v.batal, dibayar: v.dibayar, rata: v.nota ? Math.round(v.omzet / v.nota) : 0,
            piutang: lihatPiutang ? sisa[id] || 0 : null, deposit: Math.round((dep[id] || 0) * 100) / 100,
          };
        }).sort((a, b) => b.omzet - a.omzet || a.kode.localeCompare(b.kode));
      }
      if (lihatPiutang) {
        const open = orders.filter((o) => Number(o.sisa) > 0);
        res.piutang = { total: open.reduce((a, o) => a + Number(o.sisa), 0), konsumen: new Set(open.map((o) => str(o.customer_id))).size };
      }
      return res;
    },
  },
  'customers.import': {
    auth: true,
    fn: (c, p) => {
      need(c, 'master.konsumen', 'tambah');
      need(c, 'master.konsumen', 'ubah');
      const rows: any[] = Array.isArray(p.rows) ? p.rows : [];
      if (!rows.length) fail('VALIDATION', 'File tidak berisi baris konsumen.');
      if (rows.length > 5000) fail('VALIDATION', 'Maksimal 5.000 baris sekali import.');
      const res = { dibuat: 0, diperbarui: 0, dilewati: [] as string[] };
      c.s.withLock(() => {
        const all = c.s.all('customers');
        rows.forEach((x, i) => {
          const baris = `Baris ${i + 2 + (Number(p.offset) || 0)}`;
          const kode = str(x.kode).trim();
          // impor data lama: telepon boleh kosong (beda dengan input manual yang wajib telepon)
          const r: Row = { nama: str(x.nama).trim(), telp: str(x.telp).trim(), tipe: custTipe(x.tipe), alamat: str(x.alamat).trim(), catatan: str(x.catatan).trim() };
          r.kode_jenis = r.tipe === 'reseller' ? '01' : '02';
          r.percetakan = r.tipe === 'reseller' ? (str(x.percetakan).trim() || r.nama) : ''; // data lama: nama percetakan = nama konsumen
          if (!r.nama) { res.dilewati.push(`${baris}: nama kosong`); return; }
          if (x.aktif !== undefined && str(x.aktif) !== '') r.aktif = !/^(tidak|no|nonaktif|false|0)$/i.test(str(x.aktif).trim());
          const lama = kode ? all.find((y) => str(y.kode) === kode) : null;
          if (kode && !lama) { res.dilewati.push(`${baris} (${r.nama}): kode ${kode} tidak ditemukan. Kosongkan kode untuk konsumen baru.`); return; }
          if (lama) {
            c.s.update('customers', 'id', str(lama.id), { ...r, ...stamp(c, false) });
            res.diperbarui++;
          } else {
            const row = c.s.insert('customers', { aktif: true, ...r, kode: custKodeBerikut(all), id: newId(c.env, 'cus'), ...stamp(c, true) });
            all.push(row as Row);
            res.dibuat++;
          }
        });
      });
      log(c, 'import', 'customers', '', `Import konsumen: ${res.dibuat} baru, ${res.diperbarui} diperbarui, ${res.dilewati.length} dilewati`);
      return res;
    },
  },
  'products.import': {
    auth: true,
    fn: (c, p) => {
      need(c, 'master.produk', 'tambah');
      need(c, 'master.produk', 'ubah');
      const mulai = str(p.berlaku_mulai) || c.env.today();
      const rows: any[] = Array.isArray(p.rows) ? p.rows : [];
      if (!rows.length) fail('VALIDATION', 'File tidak berisi baris produk.');
      const machines = c.s.all('machines');
      const res = { dibuat: 0, diperbarui: 0, harga: 0, dilewati: [] as string[] };
      c.s.withLock(() => {
        rows.forEach((r, i) => {
          const kode = str(r.kode), nama = str(r.nama);
          if (!kode || !nama) { res.dilewati.push(`Baris ${i + 2}: kode/nama kosong`); return; }
          const jenis = ['matriks', 'bertingkat', 'cutting', 'tetap', 'manual'].includes(str(r.jenis_harga)) ? str(r.jenis_harga) : 'matriks';
          let mesinId = '';
          const mesinNama = str(r.mesin);
          if (mesinNama) {
            let m = machines.find((x) => str(x.nama).toLowerCase() === mesinNama.toLowerCase());
            if (!m) { m = c.s.insert('machines', { id: newId(c.env, 'mes'), nama: mesinNama, pakai_counter: false, aktif: true, ...stamp(c, true) }); machines.push(m); }
            mesinId = str(m.id);
          }
          // kolom kertas_sendiri (ya/tidak); bila kolom tidak ada, nama berawalan/berisi "KS" dianggap kertas sendiri (kebiasaan di Basis data)
          const ks = r.kertas_sendiri === undefined || r.kertas_sendiri === '' ? /(^|\s)ks(\s|$)/i.test(nama) : bool(r.kertas_sendiri);
          // kolom sisi (1/2, "BB"); bila kosong, nama yang mengandung "BB" dianggap 2 sisi
          const sisiRaw = str(r.sisi).toLowerCase();
          const sisi = jenis === 'matriks' && (sisiRaw ? /^(2|bb|2 sisi|bolak)/.test(sisiRaw) : /(^|\s)bb(\s|$)/i.test(nama)) ? 2 : 1;
          const mbRaw = Math.round(Number(r.min_banyak) || 0); // kolom opsional "min_banyak" / "ambang banyak"
          const data = { kode, nama, kategori: str(r.kategori), mesin_id: mesinId, jenis_harga: jenis, satuan: str(r.satuan) || 'lembar', aktif: r.aktif === undefined || r.aktif === '' ? true : bool(r.aktif), kertas_sendiri: ks, sisi, min_banyak: mbRaw >= 2 ? mbRaw : 0 };
          let prod = c.s.all('products').find((x) => str(x.kode).toLowerCase() === kode.toLowerCase());
          if (prod) { c.s.update('products', 'id', str(prod.id), { ...data, ...stamp(c, false) }); res.diperbarui++; }
          else { prod = c.s.insert('products', { id: newId(c.env, 'prd'), ...data, ...stamp(c, true) }); res.dibuat++; }
          const t = tiersFrom(r);
          // format lama (kolom harga BB di baris yang sama): pecah jadi produk 2 sisi tersendiri
          if (jenis === 'matriks' && sisi === 1 && BB_KEYS.some((k) => t[k] != null)) {
            const bb = splitBB(c, prod as Row, t, mulai, 'Import Excel');
            if (bb === 'baru') res.dibuat++; else if (bb === 'ubah') res.diperbarui++;
          }
          if (jenis === 'matriks') BB_KEYS.forEach((k) => { t[k] = null; });
          if (jenis !== 'manual' && Object.values(t).some((v) => v != null)) {
            const cur = hargaBerlaku(c.s.all('price_history').filter((x) => x.product_id === prod!.id) as any, mulai) as any;
            const same = cur && TIERS.every((tt) => (cur[tt.key] ?? null) === (t[tt.key] ?? null));
            if (!same) {
              try { addPrice(c, str(prod.id), mulai, t, 'Import Excel'); res.harga++; }
              catch (e) { res.dilewati.push(`Baris ${i + 2} (${kode}): ${(e as Error).message}`); }
            }
          }
        });
      });
      log(c, 'import', 'products', '', `Import produk: ${res.dibuat} baru, ${res.diperbarui} diperbarui, ${res.harga} harga baru (berlaku ${mulai})`);
      return res;
    },
  },

  // ----- user & role -----
  'users.list': { auth: true, fn: (c) => { need(c, 'pengaturan.user'); const lihatSA = c.user!.role === 'superadmin'; return c.s.all('users').filter((u) => lihatSA || u.role !== 'superadmin').map(publicUser); } },
  'users.save': {
    auth: true,
    fn: (c, p) => {
      const u = { ...(p.user || {}) };
      const isNew = !u.id;
      need(c, 'pengaturan.user', isNew ? 'tambah' : 'ubah');
      const username = str(u.username).toLowerCase();
      if (!/^[a-z0-9._-]{3,30}$/.test(username)) fail('VALIDATION', 'Username 3–30 karakter: huruf kecil, angka, titik, minus.');
      if (!str(u.nama)) fail('VALIDATION', 'Nama wajib diisi.');
      if (!['superadmin', 'owner', 'admin', 'cs', 'kasir', 'operator', 'keuangan'].includes(u.role)) fail('VALIDATION', 'Role tidak dikenal.');
      if (u.role === 'owner' && !isTop(c.user!.role)) fail('FORBIDDEN', 'Hanya owner yang bisa membuat atau mengubah akun owner.');
      if (isNew && str(p.password).length < 6) fail('VALIDATION', 'Password minimal 6 karakter.');
      return c.s.withLock(() => {
        const users = c.s.all('users');
        if (users.some((x) => str(x.username).toLowerCase() === username && x.id !== u.id)) fail('VALIDATION', `Username ${username} sudah dipakai.`);
        const cur = users.find((x) => x.id === u.id);
        if (cur?.role === 'owner' && !isTop(c.user!.role)) fail('FORBIDDEN', 'Hanya owner yang bisa mengubah akun owner.');
        if (u.role === 'superadmin' && cur?.role !== 'superadmin' && c.user!.role !== 'superadmin') fail('FORBIDDEN', 'Akun superadmin (pengembang) hanya bisa dibuat oleh superadmin atau dari editor Apps Script.');
        // owner boleh menonaktifkan/mengaktifkan akun pengembang, tapi tidak mengubah isinya
        if (cur?.role === 'superadmin' && c.user!.role !== 'superadmin') {
          if (c.user!.role !== 'owner') fail('FORBIDDEN', 'Hanya owner yang bisa menonaktifkan akun superadmin.');
          const akt = u.aktif !== false;
          const row = c.s.update('users', 'id', str(cur.id), { aktif: akt, ...stamp(c, false) })!;
          if (!akt) c.s.all('sessions').filter((x) => x.user_id === cur.id).forEach((x) => c.s.remove('sessions', 'token_hash', str(x.token_hash)));
          log(c, 'ubah', 'users', str(cur.id), `${akt ? 'Mengaktifkan' : 'Menonaktifkan'} akun superadmin ${str(cur.username)}`);
          return publicUser(row);
        }
        const aktif = u.aktif !== false;
        if (cur && cur.role === 'owner' && (u.role !== 'owner' || !aktif) && users.filter((x) => x.role === 'owner' && bool(x.aktif)).length <= 1) {
          fail('VALIDATION', 'Harus ada minimal satu owner aktif.');
        }
        const data: Row = {
          username, nama: str(u.nama), role: u.role, khusus_kantor: bool(u.khusus_kantor), aktif,
          jam_login_dari: str(u.jam_login_dari), jam_login_sampai: str(u.jam_login_sampai),
          email: str(u.email).trim().toLowerCase(),
        };
        if (data.email && !EMAIL_RE.test(str(data.email))) fail('VALIDATION', 'Format email tidak valid.');
        if (data.email && users.some((x) => str(x.email).toLowerCase() === data.email && x.id !== u.id)) fail('VALIDATION', 'Email itu sudah dipakai akun lain.');
        if (str(p.password)) {
          if (str(p.password).length < 6) fail('VALIDATION', 'Password minimal 6 karakter.');
          const salt = c.env.uuid();
          Object.assign(data, { salt, password_hash: hashPassword(str(p.password), salt), harus_ganti_password: true });
        }
        let row: Row;
        if (isNew) row = c.s.insert('users', { id: newId(c.env, 'usr'), ...data, ...stamp(c, true) });
        else row = c.s.update('users', 'id', u.id, { ...data, ...stamp(c, false) }) || fail('NOT_FOUND', 'User tidak ditemukan.');
        if (!aktif) c.s.all('sessions').filter((x) => x.user_id === row.id).forEach((x) => c.s.remove('sessions', 'token_hash', str(x.token_hash)));
        log(c, isNew ? 'tambah' : 'ubah', 'users', str(row.id), `${isNew ? 'Menambah' : 'Mengubah'} user ${username} (${u.role})${str(p.password) && !isNew ? ', reset password' : ''}`);
        return publicUser(row);
      });
    },
  },
  'roles.get': {
    auth: true,
    fn: (c) => {
      need(c, 'pengaturan.role');
      const out: Record<string, PermissionMap> = {};
      ['superadmin', 'owner', 'admin', 'cs', 'kasir', 'operator', 'keuangan'].forEach((r) => (out[r] = permsFor(c.s, r)));
      return out;
    },
  },
  'roles.save': {
    auth: true,
    fn: (c, p) => {
      need(c, 'pengaturan.role', 'ubah');
      if (isTop(p.role)) fail('VALIDATION', 'Hak akses owner & superadmin selalu penuh.');
      if (p.role === 'admin' && !isTop(c.user!.role)) fail('FORBIDDEN', 'Hanya owner yang bisa mengubah hak akses admin.');
      const clean: PermissionMap = {};
      MODULES.forEach((m) => {
        const v = (p.permissions || {})[m.key] || {};
        clean[m.key] = { lihat: !!v.lihat, tambah: !!v.tambah, ubah: !!v.ubah, hapus: !!v.hapus, ekspor: !!v.ekspor };
      });
      c.s.withLock(() => {
        const exists = c.s.all('role_permissions').some((r) => r.role === p.role);
        if (exists) c.s.update('role_permissions', 'role', p.role, { permissions: clean, updated_at: iso(c.env), updated_by: str(c.user!.id) });
        else c.s.insert('role_permissions', { role: p.role, permissions: clean, updated_at: iso(c.env), updated_by: str(c.user!.id) });
      });
      log(c, 'ubah_hak_akses', 'role_permissions', p.role, `Mengubah hak akses role ${p.role}`);
      return clean;
    },
  },

  // ----- kasir & order (Tahap 2) -----
  'pos.bootstrap': {
    auth: true,
    fn: (c) => {
      if (!c.perms?.fo?.lihat && !c.perms?.kasir?.lihat) fail('FORBIDDEN', 'Anda tidak punya akses untuk tindakan ini.');
      const today = c.env.today();
      const prices = c.s.all('price_history');
      const st = settingsMap(c.s);
      const dev = deviceRow(c);
      const kode = dev && dev.status === 'disetujui' ? str(dev.kode_pc) : '';
      const counter = kode ? Number(c.s.all('counters').find((r) => r.key === counterKey(kode, today))?.value || 0) : 0;
      return {
        today,
        settings: st,
        device: dev ? { kode_pc: kode, nama: dev.nama, status: dev.status, printer_koneksi: dev.printer_koneksi, printer_alamat: dev.printer_alamat, lebar_kertas: dev.lebar_kertas, laci_otomatis: bool(dev.laci_otomatis) } : null,
        counter: { key: kode ? counterKey(kode, today) : '', value: counter },
        products: c.s.all('products').filter((p) => bool(p.aktif)).map((p) => productWithPrice(c.s, p, today, prices)),
        // harga terjadwal ikut dikirim supaya saat offline lewat tengah malam harga tetap benar
        price_rows: prices.filter((r) => !str(r.berlaku_sampai) || str(r.berlaku_sampai) >= addDays(today, -1)),
        customers: c.s.all('customers').filter((x) => bool(x.aktif)).map((x) => ({ id: x.id, kode: x.kode, nama: x.nama, percetakan: x.percetakan ?? '', telp: x.telp, tipe: x.tipe })),
        payment_methods: c.s.all('payment_methods').filter((x) => bool(x.aktif)),
        machines: c.s.all('machines'),
        can_manual: !!c.perms?.['kasir.harga_manual']?.ubah,
      };
    },
  },
  'orders.create': {
    auth: true,
    fn: (c, p) => {
      need(c, 'fo', 'tambah');
      return c.s.withLock(() => createOrder(c, p));
    },
  },

  // ----- Input Massal FO (impor banyak nota sekaligus; khusus owner/superadmin) -----
  /** Tinjau: cocokkan tiap baris ke master, hitung harga, kumpulkan masalah + ringkasan. Tidak menyimpan apa pun. */
  'fo.bulkPreview': {
    auth: true,
    fn: (c, p) => {
      if (!isTop(c.user!.role)) fail('FORBIDDEN', 'Khusus owner / superadmin.');
      const rows: any[] = Array.isArray(p.rows) ? p.rows : [];
      if (!rows.length) fail('VALIDATION', 'File tidak berisi baris.');
      if (rows.length > 4000) fail('VALIDATION', 'Maksimal 4.000 baris sekali impor.');
      const today = c.env.today();
      const cust = c.s.all('customers');
      const prods = c.s.all('products');
      const prodById = Object.fromEntries(prods.map((x) => [str(x.id), x]));
      const prices = c.s.all('price_history');
      const st = settingsMap(c.s);
      const minQty = Number(st.min_qty_banyak || 26);

      // kelompokkan per No Nota (urut kemunculan); baris tanpa No Nota = nota sendiri
      const urut: string[] = [];
      const grup: Record<string, any[]> = {};
      rows.forEach((r, i) => {
        const key = str(r.no_nota) || `__b${i}`;
        if (!grup[key]) { grup[key] = []; urut.push(key); }
        grup[key].push({ ...r, _baris: Number(r.baris) || (i + 2) });
      });

      let siap = 0; let cocokItem = 0; let totalItem = 0; let totalNilai = 0;
      const konsumen = { reseller_nota: 0, enduser_nota: 0, reseller_nilai: 0, enduser_nilai: 0 };
      const prodQty: Record<string, number> = {};
      let pmin = ''; let pmax = '';

      const notas = urut.map((key) => {
        const g = grup[key];
        const head = g[0];
        const tglRaw = str(head.tanggal);
        const tgl = isYmd(tglRaw) ? tglRaw : (tglRaw ? '' : today);
        const km = cariKonsumen(cust, str(head.konsumen));
        const custRow = km.id ? cust.find((x) => str(x.id) === km.id) : null;
        const tipe: 'reseller' | 'enduser' = custRow && str(custRow.tipe) === 'reseller' ? 'reseller' : 'enduser';
        const issues: any[] = [];
        if (!km.id) issues.push({ baris: head._baris, cell: 'Konsumen', nilai: str(head.konsumen), sebab: 'tidak ada di master konsumen', saran: km.saran });
        if (tglRaw && !isYmd(tglRaw)) issues.push({ baris: head._baris, cell: 'Tanggal', nilai: tglRaw, sebab: 'format tanggal salah (pakai 2026-10-15)' });
        else if (tgl && tgl > today) issues.push({ baris: head._baris, cell: 'Tanggal', nilai: tgl, sebab: 'tanggal melebihi hari ini' });

        const items = g.map((r) => {
          totalItem++;
          const pm = cariProduk(prods, str(r.produk));
          const prod = pm.id ? prodById[pm.id] : null;
          const qty = Math.round(Number(r.jumlah));
          const it: any = { baris: r._baris, produk_raw: str(r.produk), product_id: pm.id, nama: prod ? str(prod.nama) : '', qty: qty || 0, keterangan: str(r.keterangan), saran_produk: pm.saran };
          if (!prod) { it.issue = 'produk'; issues.push({ baris: r._baris, cell: 'Produk', nilai: str(r.produk), sebab: 'tidak ada di master produk', saran: pm.saran }); return it; }
          cocokItem++;
          if (!(qty >= 1)) { it.issue = 'jumlah'; issues.push({ baris: r._baris, cell: 'Jumlah', nilai: str(r.jumlah), sebab: 'jumlah tidak valid' }); }
          const jenis = str(prod.jenis_harga);
          const hargaDiisi = str(r.harga) !== '';
          let harga: number | null = null; let manual = false; let auto = false;
          if (jenis === 'manual' || hargaDiisi) {
            const v = Math.round(Number(r.harga));
            if (!(v >= 0)) { it.issue = it.issue || 'harga'; issues.push({ baris: r._baris, cell: 'Harga satuan', nilai: str(r.harga), sebab: jenis === 'manual' ? 'produk harga manual — wajib isi harga' : 'harga tidak valid' }); }
            else { harga = v; manual = true; }
          } else {
            const prow = hargaBerlaku(prices.filter((x) => x.product_id === prod.id) as any, tgl || today) as any;
            const sisi = jenis === 'matriks' && Number(prod.sisi) === 2 ? 2 : 1;
            const calc = hitungHarga({ jenis: jenis as any, harga: prow, tipe, qty: qty || 1, sisi: sisi as 1 | 2, ukuran: 0, minQtyBanyak: effBanyak(prod.min_banyak, minQty) });
            if (calc.harga == null) { it.issue = it.issue || 'harga'; issues.push({ baris: r._baris, cell: 'Harga satuan', nilai: '', sebab: `${str(prod.nama)} belum punya harga berlaku — isi harga manual` }); }
            else { harga = calc.harga; auto = true; }
          }
          it.harga = harga; it.manual = manual; it.auto = auto;
          it.subtotal = harga != null && qty >= 1 ? harga * qty : 0;
          return it;
        });

        const ok = issues.length === 0;
        const nilai = items.reduce((a, i) => a + (i.subtotal || 0), 0);
        if (ok) {
          siap++; totalNilai += nilai;
          konsumen[tipe === 'reseller' ? 'reseller_nota' : 'enduser_nota']++;
          konsumen[tipe === 'reseller' ? 'reseller_nilai' : 'enduser_nilai'] += nilai;
          items.forEach((i) => { if (i.nama) prodQty[i.nama] = (prodQty[i.nama] || 0) + (i.qty || 0); });
          if (tgl) { if (!pmin || tgl < pmin) pmin = tgl; if (!pmax || tgl > pmax) pmax = tgl; }
        }
        return {
          ref: key, no_nota: str(head.no_nota), tanggal: tgl, baris: head._baris,
          konsumen_raw: str(head.konsumen), customer_id: km.id, customer_nama: custRow ? str(custRow.nama) : '', tipe, saran_konsumen: km.saran,
          desain: str(head.desain), janji_selesai: str(head.janji), catatan: str(head.catatan),
          items, issues, ok, nilai,
        };
      });

      const top = Object.entries(prodQty).sort((a, b) => b[1] - a[1]).slice(0, 6).map(([nama, qty]) => ({ nama, qty }));
      return {
        notas,
        stats: { total_nilai: totalNilai, nota: notas.length, item: totalItem, periode: { from: pmin, to: pmax }, konsumen, top_produk: top },
        ringkas: { siap, bermasalah: notas.length - siap, cocok_item: cocokItem, total_item: totalItem },
      };
    },
  },
  /** Eksekusi: simpan nota yang sudah dicocokkan (customer_id & product_id final dari UI). Tanggal lampau diizinkan (owner). */
  'fo.bulkCommit': {
    auth: true,
    fn: (c, p) => {
      if (!isTop(c.user!.role)) fail('FORBIDDEN', 'Khusus owner / superadmin.');
      const notas: any[] = Array.isArray(p.notas) ? p.notas : [];
      if (!notas.length) fail('VALIDATION', 'Tidak ada nota untuk disimpan.');
      if (notas.length > 2000) fail('VALIDATION', 'Maksimal 2.000 nota sekali eksekusi.');
      const today = c.env.today();
      const st = settingsMap(c.s);
      const prefix = st.prefix_nota || 'FT';
      const kode = (st.kode_pc_web || 'W').toUpperCase();
      const prodById = Object.fromEntries(c.s.all('products').map((x) => [str(x.id), x]));
      const custById = Object.fromEntries(c.s.all('customers').map((x) => [str(x.id), x]));
      const prices = c.s.all('price_history');
      const costs = c.s.all('cost_history');
      const minQty = Number(st.min_qty_banyak || 26);

      const hasil = c.s.withLock(() => {
        const used = new Set(c.s.all('orders').map((o) => str(o.nomor)));
        const ctr: Record<string, number> = {};
        c.s.all('counters').forEach((r) => { ctr[str(r.key)] = Number(r.value) || 0; });
        let dibuat = 0; const gagal: any[] = []; const nomorBaru: string[] = [];
        const now = iso(c.env);

        notas.forEach((n) => {
          try {
            const tgl = isYmd(str(n.tanggal)) ? str(n.tanggal) : today;
            if (tgl > today) throw new Error('tanggal melebihi hari ini');
            const cust = custById[str(n.customer_id)]; if (!cust) throw new Error('konsumen belum dicocokkan');
            const tipe = str(cust.tipe) === 'reseller' ? 'reseller' : 'enduser';
            const rawItems: any[] = Array.isArray(n.items) ? n.items : [];
            if (!rawItems.length) throw new Error('tidak ada item');
            if (rawItems.length > 60) throw new Error('maksimal 60 item per nota');
            const id = newId(c.env, 'ord');
            const items = rawItems.map((r, ii) => {
              const prod = prodById[str(r.product_id)]; if (!prod) throw new Error(`item ${ii + 1}: produk belum dicocokkan`);
              const qty = Math.round(Number(r.qty)); if (!(qty >= 1 && qty <= 1000000)) throw new Error(`item ${ii + 1}: jumlah tidak valid`);
              const jenis = str(prod.jenis_harga);
              const sisi = jenis === 'matriks' && Number(prod.sisi) === 2 ? 2 : 1;
              const prow = hargaBerlaku(prices.filter((x) => x.product_id === prod.id) as any, tgl) as any;
              const calc = hitungHarga({ jenis: jenis as any, harga: prow, tipe, qty, sisi: sisi as 1 | 2, ukuran: 0, minQtyBanyak: effBanyak(prod.min_banyak, minQty) });
              let harga = calc.harga; let manual = false;
              const cv = Math.round(Number(r.harga_satuan));
              if (jenis === 'manual' || bool(r.harga_manual)) { if (!(cv >= 0)) throw new Error(`item ${ii + 1}: isi harga`); harga = cv; manual = true; }
              else if (str(r.harga_satuan) !== '' && cv >= 0 && cv !== calc.harga) { harga = cv; } // hormati harga yang diisi/diubah owner
              if (harga == null) throw new Error(`item ${ii + 1}: ${str(prod.nama)} belum punya harga`);
              const cost = costs.filter((x) => x.product_id === prod.id && str(x.berlaku_mulai) <= tgl).sort((a, b) => str(b.berlaku_mulai).localeCompare(str(a.berlaku_mulai)))[0];
              return {
                id: `${id}-i${ii + 1}`, order_id: id, product_id: prod.id, nama_produk: str(prod.nama), keterangan: str(r.keterangan).slice(0, 200), qty, sisi, ukuran_cutting: 0,
                klik: jenis === 'matriks' ? qty * sisi : qty, tier: manual ? 'manual' : str(calc.tier), harga_satuan: harga, harga_beli: cost ? Number(cost.harga_beli) : null,
                harga_manual: manual, subtotal: (harga as number) * qty, mesin_id: str(prod.mesin_id), status_produksi: 'selesai', operator_id: '', selesai_at: now,
              };
            });
            const total = items.reduce((a, i) => a + i.subtotal, 0);
            const key = counterKey(kode, tgl);
            let no = ctr[key] || 0; let nomor = '';
            do { no++; nomor = formatNota(prefix, kode, tgl, no); } while (used.has(nomor));
            ctr[key] = no; used.add(nomor);
            const ref = str(n.ref || n.no_nota);
            const catatan = [str(n.catatan).slice(0, 250), ref ? `impor massal · ref ${ref}` : 'impor massal'].filter(Boolean).join(' · ').slice(0, 300);
            c.s.insert('orders', {
              id, nomor, tanggal: tgl, kode_pc: kode, no_urut: no, customer_id: str(cust.id), cs_id: str(c.user!.id), total, terbayar: 0, sisa: total,
              status_bayar: statusBayar(total, 0), status_ambil: 'belum', tgl_ambil: '', batal: false, alasan_batal: '', dibuat_offline: false,
              catatan, desain: str(n.desain).slice(0, 200), janji_selesai: str(n.janji_selesai).slice(0, 20), impor_massal: true,
              created_at: now, created_by: str(c.user!.id), updated_at: now, updated_by: str(c.user!.id),
            });
            items.forEach((i) => c.s.insert('order_items', { ...i, created_at: now, created_by: str(c.user!.id), updated_at: now, updated_by: str(c.user!.id) }));
            dibuat++; nomorBaru.push(nomor);
          } catch (e) { gagal.push({ ref: str(n.ref || n.no_nota), pesan: (e as Error).message }); }
        });
        // simpan counter final per bulan
        Object.entries(ctr).forEach(([key, val]) => {
          const row = c.s.all('counters').find((r) => str(r.key) === key);
          if (!row) c.s.insert('counters', { key, value: val });
          else if (Number(row.value) < val) c.s.update('counters', 'key', key, { value: val });
        });
        return { dibuat, gagal, nomor: nomorBaru };
      });
      log(c, 'import', 'orders', '', `Impor massal FO: ${hasil.dibuat} nota dibuat${hasil.gagal.length ? `, ${hasil.gagal.length} gagal` : ''}`);
      return hasil;
    },
  },
  'orders.list': {
    auth: true,
    fn: (c, p) => {
      if (!c.perms?.order?.lihat && !c.perms?.piutang?.lihat && !c.perms?.kasir?.lihat && !c.perms?.fo?.lihat) fail('FORBIDDEN', 'Anda tidak punya akses untuk tindakan ini.');
      const from = str(p.from), to = str(p.to), piutang = !!p.piutang;
      const cust = Object.fromEntries(c.s.all('customers').map((x) => [x.id, x]));
      const users = Object.fromEntries(c.s.all('users').map((x) => [x.id, x.nama]));
      const orders = c.s.all('orders').filter((o) => piutang ? !bool(o.batal) && Number(o.sisa) > 0 : (!from || str(o.tanggal) >= from) && (!to || str(o.tanggal) <= to));
      const ids = new Set(orders.map((o) => o.id));
      const itemsBy: Record<string, Row[]> = {};
      c.s.all('order_items').forEach((it) => { if (ids.has(it.order_id)) (itemsBy[str(it.order_id)] ||= []).push(it); });
      return orders.map((o) => {
        const its = itemsBy[str(o.id)] || [];
        const cu = cust[str(o.customer_id)] || {};
        return {
          ...o, customer_nama: str((cu as Row).nama), customer_telp: str((cu as Row).telp), customer_tipe: str((cu as Row).tipe), cs_nama: str(users[str(o.cs_id)]),
          item_count: its.length, ringkas: its.map((i) => i.nama_produk).filter((v, i, a) => a.indexOf(v) === i).join(', ').slice(0, 120),
          produksi_selesai: its.length > 0 && its.every((i) => i.status_produksi === 'selesai'),
        };
      });
    },
  },
  'orders.get': {
    auth: true,
    fn: (c, p) => {
      if (!c.perms?.order?.lihat && !c.perms?.piutang?.lihat && !c.perms?.kasir?.lihat && !c.perms?.fo?.lihat) fail('FORBIDDEN', 'Anda tidak punya akses untuk tindakan ini.');
      return orderDetail(c, str(p.order_id));
    },
  },
  'orders.pay': {
    auth: true,
    fn: (c, p) => {
      // Pembayaran hanya untuk kasir (dan keuangan via piutang). order.ubah TIDAK boleh bayar — FO yang menandai selesai/diambil tidak berhak terima uang.
      if (!c.perms?.kasir?.tambah && !c.perms?.piutang?.ubah) fail('FORBIDDEN', 'Anda tidak punya akses untuk mencatat pembayaran.');
      return c.s.withLock(() => {
        const pid = str(p.payment_id) || newId(c.env, 'pmt');
        const exist = c.s.all('payments').find((x) => x.id === pid);
        if (exist) return { ...orderDetail(c, str(exist.order_id)), duplikat: true };
        const o = c.s.all('orders').find((x) => x.id === p.order_id) || fail('NOT_FOUND', 'Nota tidak ditemukan. Bila nota dibuat saat offline, tunggu sampai nota itu terkirim.');
        if (bool((o as Row).batal)) fail('VALIDATION', 'Nota ini sudah dibatalkan.');
        const nominal = Math.round(Number(p.nominal) || 0);
        if (nominal <= 0) fail('VALIDATION', 'Nominal pembayaran harus lebih dari 0.');
        const offline = bool(p.dibuat_offline);
        const pakaiDeposit = p.method_id === DEPOSIT;
        const keDeposit = !offline && !pakaiDeposit && !!p.lebih_ke_deposit;
        if (!offline && !keDeposit && nominal > Number((o as Row).sisa)) fail('VALIDATION', `Nominal melebihi sisa tagihan (${Number((o as Row).sisa).toLocaleString('id-ID')}).`);
        if (pakaiDeposit && offline) fail('VALIDATION', 'Bayar pakai deposit hanya bisa saat online.');
        const method = pakaiDeposit ? { id: DEPOSIT, nama: 'Deposit' } : c.s.all('payment_methods').find((m) => m.id === p.method_id) || fail('VALIDATION', 'Pilih metode pembayaran.');
        const tanggal = offline && isYmd(str(p.tanggal)) && str(p.tanggal) <= c.env.today() ? str(p.tanggal) : c.env.today();
        if (pakaiDeposit) batal.payWithDeposit(c, o as Row, nominal, pid);
        c.s.insert('payments', { id: pid, order_id: (o as Row).id, tanggal, nominal, method_id: (method as Row).id, kasir_id: str(c.user!.id), catatan: str(p.catatan), ...stamp(c, true) });
        recalcOrder(c, str((o as Row).id));
        if (keDeposit) batal.overpayToDeposit(c, str((o as Row).id));
        ext.hooks.onPayment(c, str((o as Row).id));
        log(c, 'bayar', 'orders', str((o as Row).id), `Pembayaran ${nominal.toLocaleString('id-ID')} (${(method as Row).nama}) untuk ${(o as Row).id}${offline ? ' — dibuat offline' : ''}`);
        return orderDetail(c, str((o as Row).id));
      });
    },
  },
  // Set/ubah nomor WA konsumen cepat dari form FO (tanpa buka master lengkap).
  'customer.setWa': {
    auth: true,
    fn: (c, p) => {
      need(c, 'master.konsumen', 'ubah');
      return c.s.withLock(() => {
        const cust = c.s.all('customers').find((x) => x.id === p.id) || fail('NOT_FOUND', 'Konsumen tidak ditemukan.');
        const telp = str(p.telp).trim();
        if (!telp) fail('VALIDATION', 'Nomor WA tidak boleh kosong.');
        c.s.update('customers', 'id', str((cust as Row).id), { telp, ...stamp(c, false) });
        log(c, 'ubah', 'customers', str((cust as Row).id), `Set no. WA ${(cust as Row).nama}: ${telp}`);
        return { ok: true, id: str((cust as Row).id), telp };
      });
    },
  },
  // Koreksi metode sebuah pembayaran (mis. salah pilih Transfer padahal Tunai). Nominal & tanggal tetap.
  'payment.metode': {
    auth: true,
    fn: (c, p) => {
      if (!c.perms?.['kasir.koreksi_metode']?.ubah) fail('FORBIDDEN', 'Anda tidak punya akses untuk mengoreksi metode pembayaran.');
      return c.s.withLock(() => {
        const pay = c.s.all('payments').find((x) => x.id === p.payment_id) || fail('NOT_FOUND', 'Pembayaran tidak ditemukan.');
        if (str((pay as Row).method_id) === DEPOSIT) fail('VALIDATION', 'Pembayaran via deposit tidak bisa diganti metodenya.');
        const method = c.s.all('payment_methods').find((m) => m.id === p.method_id) || fail('VALIDATION', 'Pilih metode pembayaran.');
        if ((method as Row).id === DEPOSIT) fail('VALIDATION', 'Metode tidak valid.');
        if (str((pay as Row).method_id) === str((method as Row).id)) return orderDetail(c, str((pay as Row).order_id));
        const lama = c.s.all('payment_methods').find((m) => m.id === (pay as Row).method_id);
        c.s.update('payments', 'id', str((pay as Row).id), { method_id: str((method as Row).id), ...stamp(c, false) });
        log(c, 'ubah', 'payments', str((pay as Row).id), `Koreksi metode bayar ${(pay as Row).order_id}: ${str(lama ? (lama as Row).nama : '?')} → ${(method as Row).nama} (Rp ${Number((pay as Row).nominal || 0).toLocaleString('id-ID')})`);
        return orderDetail(c, str((pay as Row).order_id));
      });
    },
  },
  'orders.ambil': {
    auth: true,
    fn: (c, p) => {
      need(c, 'order', 'ubah');
      return c.s.withLock(() => {
        const o = c.s.all('orders').find((x) => x.id === p.order_id) || fail('NOT_FOUND', 'Nota tidak ditemukan.');
        const ambil = p.diambil !== false;
        if (ambil && Number((o as Row).sisa) > 0 && !str(p.alasan)) fail('NEED_REASON', 'Nota masih ada sisa tagihan. Isi alasan bila tetap diserahkan.');
        c.s.update('orders', 'id', str((o as Row).id), { status_ambil: ambil ? 'diambil' : 'belum', tgl_ambil: ambil ? iso(c.env) : '', ...stamp(c, false) });
        if (ambil) ext.hooks.onPickup(c, str((o as Row).id));
        log(c, ambil ? 'ambil' : 'batal_ambil', 'orders', str((o as Row).id), `${ambil ? 'Diambil' : 'Batal diambil'}: ${(o as Row).id}`, str(p.alasan));
        return orderDetail(c, str((o as Row).id));
      });
    },
  },
  'orders.cancel': {
    auth: true,
    // v1.3.5: tidak lagi menandai nota batal langsung. Membuat dokumen pembatalan penuh (jalur cepat atau menunggu persetujuan).
    fn: (c, p) => (handlers['cancel.request'].fn(c, { order_id: p.order_id, jenis: 'penuh', alasan: p.alasan, kategori: p.kategori || 'Lainnya' }) as { order: unknown }).order,
  },

  // ----- produksi (Tahap 4) -----
  'production.list': {
    auth: true,
    fn: (c, p) => {
      need(c, 'produksi');
      // Antrian/Proses & Selesai-belum-diambil selalu tampil (status aktif). Item yang SUDAH diambil dibatasi rentang tgl ambil (default hari ini).
      const today = c.env.today();
      const from = isYmd(str(p.from)) ? str(p.from) : today;
      const to = isYmd(str(p.to)) ? str(p.to) : today;
      const orders = Object.fromEntries(c.s.all('orders').filter((o) => !bool(o.batal)).map((o) => [o.id, o]));
      const cust = Object.fromEntries(c.s.all('customers').map((x) => [x.id, x.nama]));
      const users = Object.fromEntries(c.s.all('users').map((x) => [x.id, x.nama]));
      const jenis = Object.fromEntries(c.s.all('products').map((x) => [x.id, x.jenis_harga]));
      const ksProd = new Set(c.s.all('products').filter((x) => bool(x.kertas_sendiri)).map((x) => str(x.id)));
      const mesinNama = Object.fromEntries(c.s.all('machines').map((x) => [x.id, x.nama]));
      return c.s.all('order_items').filter((i) => {
        const o = orders[str(i.order_id)];
        if (!o || i.status_produksi === 'batal') return false;
        if (i.status_produksi !== 'selesai') return true;        // antrian & proses: selalu
        if (o.status_ambil !== 'diambil') return true;           // selesai belum diambil: selalu (nunggu diambil)
        const t = str(o.tgl_ambil).slice(0, 10);                 // selesai & sudah diambil: ikut rentang tanggal ambil
        return t >= from && t <= to;
      }).map((i) => {
        const o = orders[str(i.order_id)] as Row;
        const diambil = o.status_ambil === 'diambil';
        return {
          id: i.id, order_id: i.order_id, nomor: o.nomor, tanggal: o.tanggal, order_created: o.created_at, customer: str(cust[str(o.customer_id)]), fo: str(users[str(o.cs_id)]),
          desain: o.desain, janji_selesai: o.janji_selesai, catatan: o.catatan, status_bayar: o.status_bayar,
          nama_produk: i.nama_produk, keterangan: i.keterangan, qty: i.qty, sisi: i.sisi, klik: i.klik, ukuran_cutting: i.ukuran_cutting, jenis_harga: str(jenis[str(i.product_id)]), kertas_sendiri: ksProd.has(str(i.product_id)),
          mesin_id: i.mesin_id, mesin_nama: str(mesinNama[str(i.mesin_id)]), status_produksi: i.status_produksi, operator: str(users[str(i.operator_id)]), selesai_at: i.selesai_at, updated_at: i.updated_at,
          diambil, tgl_ambil: diambil ? o.tgl_ambil : '',
        };
      });
    },
  },
  'production.move': {
    auth: true,
    fn: (c, p) => {
      need(c, 'produksi', 'ubah');
      const to = str(p.status);
      if (!['antrian', 'proses', 'selesai'].includes(to)) fail('VALIDATION', 'Status tidak dikenal.');
      return c.s.withLock(() => {
        const ids: string[] = Array.isArray(p.item_ids) ? p.item_ids.map(str) : [str(p.item_id)];
        const items = c.s.all('order_items').filter((i) => ids.includes(str(i.id)));
        if (!items.length) fail('NOT_FOUND', 'Item tidak ditemukan.');
        items.forEach((i) => {
          if (i.status_produksi === 'batal') fail('VALIDATION', 'Item dari nota yang dibatalkan.');
          c.s.update('order_items', 'id', str(i.id), {
            status_produksi: to, operator_id: to === 'antrian' ? '' : str(i.operator_id) || str(c.user!.id), selesai_at: to === 'selesai' ? iso(c.env) : '', ...stamp(c, false),
          });
        });
        if (to === 'selesai') ext.hooks.onProductionDone(c, ids);
        log(c, 'produksi', 'order_items', ids.join(','), `${items.map((i) => i.nama_produk).join(', ')} → ${to}`);
        return { ok: true, count: items.length };
      });
    },
  },

  // ----- counter mesin (Tahap 4) -----
  'counter.list': {
    auth: true,
    fn: (c, p) => {
      need(c, 'mesin');
      const from = str(p.from) || addDays(c.env.today(), -30), to = str(p.to) || c.env.today();
      const machines = c.s.all('machines').filter((m) => bool(m.pakai_counter));
      const mSet = new Set(machines.map((m) => str(m.id)));
      const mName: Record<string, string> = Object.fromEntries(machines.map((m) => [str(m.id), str(m.nama)]));
      const orders = Object.fromEntries(c.s.all('orders').map((o) => [str(o.id), o]));

      // RENCANA (target "kalau semua jalan"): klik semua item non-batal per mesin, dipecah per status,
      // berdasarkan tanggal nota. Selisih Selesai↔Total = beban yang belum kelar.
      const plan: Record<string, { antrian: number; proses: number; selesai: number }> = {};
      machines.forEach((m) => (plan[str(m.id)] = { antrian: 0, proses: 0, selesai: 0 }));
      c.s.all('order_items').forEach((i) => {
        const mid = str(i.mesin_id); if (!mSet.has(mid)) return;
        const st = str(i.status_produksi);
        if (st !== 'antrian' && st !== 'proses' && st !== 'selesai') return; // 'batal' & lainnya diabaikan
        const o = orders[str(i.order_id)]; if (!o) return;
        const t = str(o.tanggal); if (t < from || t > to) return;
        plan[mid][st] += Number(i.klik || 0);
      });

      // REALISASI: klik yang BENAR dicetak = item 'selesai', dihitung pada TANGGAL SELESAI (selesai_at).
      const ksel: Record<string, number> = {};
      c.s.all('order_items').forEach((i) => {
        if (str(i.status_produksi) !== 'selesai') return;
        const mid = str(i.mesin_id); if (!mSet.has(mid)) return;
        const d = str(i.selesai_at).slice(0, 10); if (!d || d < from || d > to) return;
        const k = `${d}|${mid}`; ksel[k] = (ksel[k] || 0) + Number(i.klik || 0);
      });
      // Reject otomatis dari pencatatan Kesalahan Cetak (print_rejects), per tanggal+mesin.
      const rej: Record<string, number> = {};
      c.s.all('print_rejects').forEach((r) => {
        const mid = str(r.mesin_id); if (!mSet.has(mid)) return;
        const t = str(r.tanggal); if (t < from || t > to) return;
        const k = `${t}|${mid}`; rej[k] = (rej[k] || 0) + Number(r.jumlah || 0);
      });
      const counters = c.s.all('machine_counters').filter((r) => str(r.tanggal) >= from && str(r.tanggal) <= to && mSet.has(str(r.mesin_id)));
      const last = (mesin: string, before: string) => c.s.all('machine_counters').filter((r) => str(r.mesin_id) === mesin && str(r.tanggal) < before && r.counter_akhir != null)
        .sort((a, b) => str(b.tanggal).localeCompare(str(a.tanggal)))[0];

      const keys = new Set<string>([...counters.map((r) => `${str(r.tanggal)}|${str(r.mesin_id)}`), ...Object.keys(ksel), ...Object.keys(rej)]);
      const rows = Array.from(keys).map((k) => {
        const [t, mid] = k.split('|');
        const cr = counters.find((r) => str(r.tanggal) === t && str(r.mesin_id) === mid);
        const awal = cr && cr.counter_awal != null ? Number(cr.counter_awal) : null;
        const akhir = cr && cr.counter_akhir != null ? Number(cr.counter_akhir) : null;
        const klikMesin = awal != null && akhir != null ? akhir - awal : null;
        const klikSelesai = ksel[k] || 0;
        const reject = rej[k] || 0;
        return {
          id: cr ? str(cr.id) : '', tanggal: t, mesin_id: mid, mesin_nama: mName[mid] || '',
          counter_awal: awal, counter_akhir: akhir, klik_mesin: klikMesin, klik_selesai: klikSelesai, reject,
          selisih: klikMesin == null ? null : klikMesin - klikSelesai - reject,
          keterangan: cr ? str(cr.keterangan) : '', awal_saran: last(mid, t)?.counter_akhir ?? null,
        };
      }).sort((a, b) => b.tanggal.localeCompare(a.tanggal) || a.mesin_nama.localeCompare(b.mesin_nama));

      return {
        machines: machines.map((m) => ({ id: str(m.id), nama: str(m.nama), aktif: bool(m.aktif) })),
        rencana: machines.map((m) => { const r = plan[str(m.id)]; return { mesin_id: str(m.id), mesin_nama: str(m.nama), antrian: r.antrian, proses: r.proses, selesai: r.selesai, total: r.antrian + r.proses + r.selesai }; }),
        rows,
        last_akhir: Object.fromEntries(machines.map((m) => [str(m.id), last(str(m.id), '9999')?.counter_akhir ?? null])),
      };
    },
  },
  'counter.save': {
    auth: true,
    fn: (c, p) => {
      const r = p.row || {};
      if (!isYmd(str(r.tanggal))) fail('VALIDATION', 'Tanggal tidak valid.');
      if (str(r.tanggal) > c.env.today()) fail('VALIDATION', 'Tanggal tidak boleh setelah hari ini.');
      const m = c.s.all('machines').find((x) => x.id === r.mesin_id) || fail('VALIDATION', 'Pilih mesin.');
      const n = (k: string) => { const v = numOrNull(r[k]); if (v != null && v < 0) fail('VALIDATION', `${k} tidak boleh negatif.`); return v; };
      const data: Row = {
        tanggal: str(r.tanggal), mesin_id: (m as Row).id, counter_awal: n('counter_awal'), counter_akhir: n('counter_akhir'), reject_trouble: n('reject_trouble') || 0,
        reject_operator: n('reject_operator') || 0, reject_fo: n('reject_fo') || 0, batal: n('batal') || 0, keterangan: str(r.keterangan).slice(0, 300),
      };
      if (data.counter_awal != null && data.counter_akhir != null && Number(data.counter_akhir) < Number(data.counter_awal)) fail('VALIDATION', 'Counter tutup lebih kecil dari counter masuk.');
      return c.s.withLock(() => {
        const ex = c.s.all('machine_counters').find((x) => x.tanggal === data.tanggal && x.mesin_id === data.mesin_id);
        need(c, 'mesin', ex ? 'ubah' : 'tambah');
        const row = ex ? c.s.update('machine_counters', 'id', str(ex.id), { ...data, ...stamp(c, false) }) : c.s.insert('machine_counters', { id: newId(c.env, 'cnt'), ...data, ...stamp(c, true) });
        log(c, ex ? 'ubah' : 'tambah', 'machine_counters', str(row!.id), `Counter ${(m as Row).nama} ${data.tanggal}: ${data.counter_awal ?? '-'} → ${data.counter_akhir ?? '-'}`);
        return row;
      });
    },
  },

  // ----- kas (Tahap 4) -----
  'kas.rekap': {
    auth: true,
    fn: (c, p) => {
      need(c, 'kas');
      const t = isYmd(str(p.tanggal)) ? str(p.tanggal) : c.env.today();
      const users = Object.fromEntries(c.s.all('users').map((x) => [x.id, x.nama]));
      const methods = c.s.all('payment_methods');
      // Kasir tanpa hak "Pindah dana" hanya melihat rekap lacinya sendiri; owner/admin/keuangan melihat semua kasir.
      const semua = !!c.perms?.pindah_dana?.lihat;
      const me = str(c.user?.id);
      const sys: Record<string, number> = {}; const cnt: Record<string, number> = {};
      kasHarian(c, t).filter((x) => semua || x.kasir_id === me).forEach((x) => { const k = `${x.kasir_id}|${x.method_id}`; sys[k] = (sys[k] || 0) + x.nominal; cnt[k] = (cnt[k] || 0) + 1; });
      const deps = c.s.all('cash_deposits').filter((d) => d.tanggal === t && (semua || d.kasir_id === me));
      const keys = new Set([...Object.keys(sys), ...deps.map((d) => `${d.kasir_id}|${d.method_id}`)]);
      const pcOut = c.s.all('petty_cash').filter((x) => x.tanggal === t && !bool(x.deleted)).reduce((a, x) => a + Number(x.keluar || 0), 0);
      return {
        tanggal: t,
        kas_kecil_keluar: pcOut,
        rows: Array.from(keys).map((k) => {
          const [kasir, method] = k.split('|');
          const d = deps.find((x) => x.kasir_id === kasir && x.method_id === method);
          const m = methods.find((x) => x.id === method);
          return { kasir_id: kasir, kasir_nama: str(users[kasir]) || '(tanpa kasir)', method_id: method, method_nama: str(m?.nama), jenis: str(m?.jenis), sistem: sys[k] || 0, transaksi: cnt[k] || 0,
            aktual: d ? d.aktual : null, selisih: d ? Number(d.aktual) - (sys[k] || 0) : null, keterangan: d ? d.keterangan : '', dicatat_oleh: d ? str(users[str(d.updated_by)]) : '', dicatat_at: d ? d.updated_at : '' };
        }).sort((a, b) => a.kasir_nama.localeCompare(b.kasir_nama) || a.method_nama.localeCompare(b.method_nama)),
      };
    },
  },
  'kas.setor': {
    auth: true,
    fn: (c, p) => {
      need(c, 'kas', 'ubah');
      const t = str(p.tanggal);
      if (!isYmd(t)) fail('VALIDATION', 'Tanggal tidak valid.');
      const rows: any[] = Array.isArray(p.rows) ? p.rows : [];
      if (!c.perms?.pindah_dana?.lihat && rows.some((r) => str(r.kasir_id) !== str(c.user?.id))) fail('FORBIDDEN', 'Kasir hanya bisa menutup laci sendiri.');
      return c.s.withLock(() => {
        rows.forEach((r) => {
          if (r.aktual === '' || r.aktual == null) return;
          const aktual = Math.round(Number(r.aktual));
          if (isNaN(aktual) || aktual < 0) fail('VALIDATION', 'Nominal aktual tidak valid.');
          const sistem = kasHarian(c, t).filter((x) => x.kasir_id === str(r.kasir_id) && x.method_id === str(r.method_id)).reduce((a, x) => a + x.nominal, 0);
          const ex = c.s.all('cash_deposits').find((d) => d.tanggal === t && d.kasir_id === r.kasir_id && d.method_id === r.method_id);
          const data = { tanggal: t, kasir_id: str(r.kasir_id), method_id: str(r.method_id), sistem, aktual, selisih: aktual - sistem, keterangan: str(r.keterangan).slice(0, 300) };
          if (aktual !== sistem && !data.keterangan) fail('VALIDATION', 'Ada selisih. Isi keterangan untuk baris yang tidak cocok.');
          if (ex) c.s.update('cash_deposits', 'id', str(ex.id), { ...data, ...stamp(c, false) });
          else c.s.insert('cash_deposits', { id: newId(c.env, 'dep'), ...data, ...stamp(c, true) });
        });
        log(c, 'tutup_kasir', 'cash_deposits', t, `Tutup kasir ${t}: ${rows.filter((r) => r.aktual !== '' && r.aktual != null).length} baris`);
        return { ok: true };
      });
    },
  },
  'pettycash.list': {
    auth: true,
    fn: (c, p) => {
      need(c, 'kas');
      const names = ext.accNames(c);
      // Isi ulang / pengembalian lewat Pindah dana & penyesuaian rekonsiliasi ikut tampil (tidak bisa dihapus dari sini).
      const fromTransfers: Row[] = c.s.all('fund_transfers').filter((f) => !bool(f.batal) && (f.ke === 'kas_kecil' || f.dari === 'kas_kecil')).map((f) => {
        const masukKK = f.ke === 'kas_kecil';
        return { id: f.id, tanggal: f.tanggal, item: masukKK ? `Pindah dana dari ${names[str(f.dari)] || f.dari}` : `Pindah dana ke ${names[str(f.ke)] || f.ke}`, masuk: masukKK ? Number(f.nominal) : 0,
          keluar: masukKK ? 0 : Number(f.nominal) + Number(f.biaya_admin || 0), keterangan: f.keterangan, sumber: 'pindah_dana', ref_tabel: 'fund_transfers', perlu_cek: f.perlu_cek, cek_status: f.cek_status, cek_oleh: f.cek_oleh, cek_catatan: f.cek_catatan, created_by: f.created_by, created_at: f.created_at };
      });
      const fromRecon: Row[] = c.s.all('reconciliations').filter((r) => r.akun === 'kas_kecil' && bool(r.disesuaikan) && Number(r.selisih)).map((r) => ({
        id: r.id, tanggal: r.tanggal, item: `Penyesuaian rekonsiliasi: ${str(r.alasan)}`, masuk: Number(r.selisih) > 0 ? Number(r.selisih) : 0, keluar: Number(r.selisih) < 0 ? -Number(r.selisih) : 0,
        keterangan: r.keterangan, sumber: 'rekonsiliasi', created_by: r.created_by, created_at: r.created_at }));
      const all = [...c.s.all('petty_cash').filter((x) => !bool(x.deleted)).map((x): Row => ({ ...x, ref_tabel: 'petty_cash' })), ...fromTransfers, ...fromRecon].sort((a, b) => (str(a.tanggal) + str(a.created_at)).localeCompare(str(b.tanggal) + str(b.created_at)));
      let saldo = 0;
      const users = Object.fromEntries(c.s.all('users').map((x) => [x.id, x.nama]));
      const rows: Row[] = all.map((x) => { saldo += Number(x.masuk || 0) - Number(x.keluar || 0); return { ...x, saldo, oleh: str(users[str(x.created_by)]), cek_oleh_nama: str(users[str(x.cek_oleh)]) }; });
      const from = str(p.from), to = str(p.to);
      return { saldo, rows: rows.filter((x) => (!from || str(x.tanggal) >= from) && (!to || str(x.tanggal) <= to)) };
    },
  },
  'pettycash.save': {
    auth: true,
    fn: (c, p) => {
      need(c, 'kas', 'tambah');
      const r = p.row || {};
      if (!isYmd(str(r.tanggal)) || str(r.tanggal) > c.env.today()) fail('VALIDATION', 'Tanggal tidak valid.');
      if (!str(r.item)) fail('VALIDATION', 'Isi keterangan transaksi.');
      const masuk = Math.round(Number(r.masuk) || 0), keluar = Math.round(Number(r.keluar) || 0);
      if ((masuk > 0) === (keluar > 0)) fail('VALIDATION', 'Isi salah satu: uang masuk atau uang keluar.');
      if (masuk < 0 || keluar < 0) fail('VALIDATION', 'Nominal tidak boleh negatif.');
      if (masuk && !c.perms?.pindah_dana?.tambah) fail('FORBIDDEN', 'Kas kecil diisi lewat "Isi dari laci saya" atau oleh owner.');
      return c.s.withLock(() => {
        const set = settingsMap(c.s);
        const saldo = ext.kasKecilSaldo(c);
        if (keluar > saldo) fail('VALIDATION', `Saldo kas kecil tidak cukup (sisa Rp ${saldo.toLocaleString('id-ID')}). Isi dulu dari laci atau minta isi ulang ke owner.`);
        const batas = Number(set.kas_kecil_batas_cek || 300000);
        const perluCek = keluar > 0 && keluar > batas;
        const row = c.s.insert('petty_cash', { id: newId(c.env, 'kk'), tanggal: str(r.tanggal), item: str(r.item).slice(0, 200), masuk, keluar, keterangan: str(r.keterangan).slice(0, 300), deleted: false,
          perlu_cek: perluCek, cek_status: '', cek_oleh: '', cek_at: '', cek_catatan: '', ...stamp(c, true) });
        log(c, 'kas_kecil', 'petty_cash', str(row.id), `${masuk ? 'Masuk' : 'Keluar'} ${(masuk || keluar).toLocaleString('id-ID')}: ${r.item}`);
        ext.emit(c, { tipe: masuk ? 'kk_masuk' : 'kk_keluar', judul: `${str(c.user?.nama)}: ${masuk ? 'uang masuk' : 'uang keluar'} kas kecil Rp ${(masuk || keluar).toLocaleString('id-ID')}`,
          detail: str(r.item) + (perluCek ? ` · di atas batas Rp ${batas.toLocaleString('id-ID')}, perlu dicek` : ''), nominal: masuk || keluar, scope: 'kas_kecil', tindakan: perluCek ? 'cek' : '', ref_tabel: 'petty_cash', ref_id: str(row.id) });
        return row;
      });
    },
  },
  'pettycash.delete': {
    auth: true,
    fn: (c, p) => {
      need(c, 'kas', 'hapus');
      if (!str(p.alasan)) fail('VALIDATION', 'Isi alasan penghapusan.');
      return c.s.withLock(() => {
        const x = c.s.all('petty_cash').find((r) => r.id === p.id) || fail('NOT_FOUND', 'Data tidak ditemukan.');
        c.s.update('petty_cash', 'id', str((x as Row).id), { deleted: true, ...stamp(c, false) });
        log(c, 'hapus', 'petty_cash', str((x as Row).id), `Hapus kas kecil ${(x as Row).item} (${Number((x as Row).masuk || (x as Row).keluar).toLocaleString('id-ID')})`, str(p.alasan));
        return { ok: true };
      });
    },
  },

  // ----- pengeluaran (Tahap 5) -----
  'expense.meta': {
    auth: true,
    fn: (c) => {
      if (!c.perms?.pengeluaran?.lihat && !c.perms?.hutang?.lihat) fail('FORBIDDEN', 'Anda tidak punya akses untuk tindakan ini.');
      return {
        categories: c.s.all('expense_categories'),
        suppliers: c.s.all('suppliers').filter((x) => bool(x.aktif)).map((x) => ({ id: x.id, nama: x.nama, bahan: x.bahan })),
        products: c.s.all('products').filter((x) => bool(x.aktif)).map((x) => ({ id: x.id, kode: x.kode, nama: x.nama, satuan: x.satuan })),
        machines: c.s.all('machines').filter((x) => bool(x.aktif)).map((x) => ({ id: x.id, nama: x.nama })),
        payment_methods: c.s.all('payment_methods').filter((x) => bool(x.aktif)).map((x) => ({ id: x.id, nama: x.nama, jenis: x.jenis })),
      };
    },
  },
  'expense.category.save': {
    auth: true,
    fn: (c, p) => {
      need(c, 'pengeluaran', 'ubah');
      const r = p.category || {};
      if (!str(r.nama)) fail('VALIDATION', 'Nama kategori wajib diisi.');
      const jenis = ['bahan', 'operasional', 'gaji', 'aset', 'klik', 'lain'].includes(r.jenis) ? r.jenis : 'operasional';
      return c.s.withLock(() => {
        if (c.s.all('expense_categories').some((x) => str(x.nama).toLowerCase() === str(r.nama).toLowerCase() && x.id !== r.id)) fail('VALIDATION', 'Kategori sudah ada.');
        const data = { nama: str(r.nama), jenis, aktif: r.aktif !== false };
        const row = r.id ? c.s.update('expense_categories', 'id', r.id, { ...data, ...stamp(c, false) }) : c.s.insert('expense_categories', { id: newId(c.env, 'cat'), ...data, ...stamp(c, true) });
        log(c, r.id ? 'ubah' : 'tambah', 'expense_categories', str(row!.id), `Kategori pengeluaran ${data.nama}`);
        return row;
      });
    },
  },
  'expense.list': {
    auth: true,
    fn: (c, p) => {
      need(c, 'pengeluaran');
      const from = str(p.from), to = str(p.to);
      const cats = Object.fromEntries(c.s.all('expense_categories').map((x) => [x.id, x]));
      const sup = Object.fromEntries(c.s.all('suppliers').map((x) => [x.id, x.nama]));
      const met = Object.fromEntries(c.s.all('payment_methods').map((x) => [x.id, x.nama]));
      const users = Object.fromEntries(c.s.all('users').map((x) => [x.id, x.nama]));
      const bills = Object.fromEntries(c.s.all('supplier_bills').map((x) => [x.id, x]));
      return c.s.all('expenses').filter((x) => !bool(x.deleted) && (!from || str(x.tanggal) >= from) && (!to || str(x.tanggal) <= to)).map((x) => ({
        ...x, kategori: str((cats[str(x.kategori_id)] as Row)?.nama), kategori_jenis: str((cats[str(x.kategori_id)] as Row)?.jenis), supplier: str(sup[str(x.supplier_id)]),
        metode: str(met[str(x.method_id)]), oleh: str(users[str(x.created_by)]), sisa_hutang: x.bill_id ? Number((bills[str(x.bill_id)] as Row)?.sisa || 0) : 0,
      }));
    },
  },
  'expense.save': {
    auth: true,
    fn: (c, p) => {
      need(c, 'pengeluaran', 'tambah');
      const r = p.expense || {};
      const t = str(r.tanggal);
      if (!isYmd(t) || t > c.env.today()) fail('VALIDATION', 'Tanggal tidak valid.');
      const cat = c.s.all('expense_categories').find((x) => x.id === r.kategori_id) || fail('VALIDATION', 'Pilih kategori.');
      if (!str(r.item)) fail('VALIDATION', 'Isi nama barang / keperluan.');
      const qty = Number(r.qty) || 0, harga = Math.round(Number(r.harga) || 0);
      if (!(qty > 0) || !(harga > 0)) fail('VALIDATION', 'Isi jumlah dan harga.');
      const total = Math.round(qty * harga);
      const cara = r.cara_bayar === 'hutang' ? 'hutang' : 'lunas';
      if (cara === 'hutang' && !r.supplier_id) fail('VALIDATION', 'Pembelian hutang harus memilih supplier.');
      if (cara === 'lunas' && !c.s.all('payment_methods').some((m) => m.id === r.method_id)) fail('VALIDATION', 'Pilih metode pembayaran.');
      const isi = Number(r.isi_per_satuan) || 0;
      return c.s.withLock(() => {
        if (cara === 'lunas') ext.assertKasCukup(c, str(r.method_id), total);
        const id = newId(c.env, 'exp');
        let billId = '';
        if (cara === 'hutang') {
          billId = newId(c.env, 'bil');
          const jt = isYmd(str(r.jatuh_tempo)) ? str(r.jatuh_tempo) : addDays(t, 30);
          c.s.insert('supplier_bills', { id: billId, tanggal: t, nota: str(r.nota), supplier_id: str(r.supplier_id), expense_id: id, total, terbayar: 0, sisa: total, jatuh_tempo: jt, keterangan: str(r.item), ...stamp(c, true) });
        }
        const row = c.s.insert('expenses', {
          id, tanggal: t, nota: str(r.nota).slice(0, 80), supplier_id: str(r.supplier_id), kategori_id: (cat as Row).id, product_id: str(r.product_id), item: str(r.item).slice(0, 200),
          qty, satuan: str(r.satuan) || 'pcs', harga, total, isi_per_satuan: isi || null, mesin_id: str(r.mesin_id), cara_bayar: cara, method_id: cara === 'lunas' ? str(r.method_id) : '',
          bill_id: billId, keterangan: str(r.keterangan).slice(0, 300), deleted: false, ...stamp(c, true),
        });
        // harga beli otomatis: pembelian bahan yang dihubungkan ke produk + isi per satuan jual
        let hargaBeli: number | null = null;
        if (str(r.product_id) && isi > 0) {
          hargaBeli = Math.round((harga / isi) * 100) / 100;
          c.s.insert('cost_history', { id: newId(c.env, 'cst'), product_id: str(r.product_id), berlaku_mulai: t, harga_beli: hargaBeli, supplier_id: str(r.supplier_id), sumber: `pembelian ${id}`, ...stamp(c, true) });
        }
        log(c, 'pengeluaran', 'expenses', id, `${(cat as Row).nama}: ${r.item} ${total.toLocaleString('id-ID')} (${cara})${hargaBeli != null ? `, harga beli ${hargaBeli}/satuan` : ''}`);
        ext.emit(c, { tipe: 'pengeluaran', judul: `${str(c.user?.nama)}: pengeluaran Rp ${total.toLocaleString('id-ID')}`, detail: `${(cat as Row).nama} · ${str(r.item)}${cara === 'hutang' ? ' · hutang' : ''}`, nominal: total, scope: 'keuangan', ref_tabel: 'expenses', ref_id: id });
        return { ...row, harga_beli_baru: hargaBeli };
      });
    },
  },
  'expense.delete': {
    auth: true,
    fn: (c, p) => {
      need(c, 'pengeluaran', 'hapus');
      if (!str(p.alasan)) fail('VALIDATION', 'Isi alasan penghapusan.');
      return c.s.withLock(() => {
        const x = c.s.all('expenses').find((r) => r.id === p.id) || fail('NOT_FOUND', 'Data tidak ditemukan.');
        if (str((x as Row).purchase_id)) fail('VALIDATION', 'Pengeluaran ini berasal dari Pembelian Bahan. Hapus lewat menu Pembelian Bahan supaya stoknya ikut dikoreksi.');
        if ((x as Row).bill_id) {
          const b = c.s.all('supplier_bills').find((r) => r.id === (x as Row).bill_id);
          if (b && Number(b.terbayar) > 0) fail('VALIDATION', 'Hutang dari pembelian ini sudah dicicil. Hapus tidak diizinkan.');
          if (b) c.s.update('supplier_bills', 'id', str(b.id), { sisa: 0, total: 0, keterangan: `DIHAPUS: ${b.keterangan}`, ...stamp(c, false) });
        }
        c.s.update('expenses', 'id', str((x as Row).id), { deleted: true, ...stamp(c, false) });
        log(c, 'hapus', 'expenses', str((x as Row).id), `Hapus pengeluaran ${(x as Row).item} ${Number((x as Row).total).toLocaleString('id-ID')}`, str(p.alasan));
        return { ok: true };
      });
    },
  },

  // ----- hutang supplier (Tahap 5) -----
  'bills.list': {
    auth: true,
    fn: (c, p) => {
      need(c, 'hutang');
      const sup = Object.fromEntries(c.s.all('suppliers').map((x) => [x.id, x.nama]));
      const met = Object.fromEntries(c.s.all('payment_methods').map((x) => [x.id, x.nama]));
      const users = Object.fromEntries(c.s.all('users').map((x) => [x.id, x.nama]));
      const pays = c.s.all('bill_payments');
      return c.s.all('supplier_bills').filter((b) => Number(b.total) > 0 && (p.semua || Number(b.sisa) > 0 || str(b.updated_at).slice(0, 10) >= addDays(c.env.today(), -60))).map((b) => ({
        ...b, supplier: str(sup[str(b.supplier_id)]),
        pembayaran: pays.filter((x) => x.bill_id === b.id).map((x) => ({ ...x, metode: str(met[str(x.method_id)]), oleh: str(users[str(x.created_by)]) })),
      }));
    },
  },
  'bills.save': {
    auth: true,
    fn: (c, p) => {
      need(c, 'hutang', 'tambah');
      const r = p.bill || {};
      if (!isYmd(str(r.tanggal))) fail('VALIDATION', 'Tanggal tidak valid.');
      if (!c.s.all('suppliers').some((x) => x.id === r.supplier_id)) fail('VALIDATION', 'Pilih supplier.');
      const total = Math.round(Number(r.total) || 0);
      if (total <= 0) fail('VALIDATION', 'Isi total tagihan.');
      return c.s.withLock(() => {
        const row = c.s.insert('supplier_bills', { id: newId(c.env, 'bil'), tanggal: str(r.tanggal), nota: str(r.nota), supplier_id: str(r.supplier_id), expense_id: '', total, terbayar: 0, sisa: total,
          jatuh_tempo: isYmd(str(r.jatuh_tempo)) ? str(r.jatuh_tempo) : addDays(str(r.tanggal), 30), keterangan: str(r.keterangan), ...stamp(c, true) });
        log(c, 'hutang_baru', 'supplier_bills', str(row.id), `Hutang ${total.toLocaleString('id-ID')} ke ${r.supplier_id}: ${r.keterangan}`);
        return row;
      });
    },
  },
  // ----- titip catat pengeluaran owner (v1.3.3): kasir mencatat, owner mengonfirmasi -----
  'titip.meta': {
    auth: true,
    fn: (c) => {
      need(c, 'pengeluaran.titip');
      const sup = Object.fromEntries(c.s.all('suppliers').map((x) => [x.id, x.nama]));
      return {
        methods: c.s.all('payment_methods').filter((m) => bool(m.aktif) && m.jenis === 'transfer').map((m) => ({ id: m.id, nama: m.nama })),
        categories: c.s.all('expense_categories').filter((x) => bool(x.aktif) || x.aktif === '' || x.aktif == null).map((x) => ({ id: x.id, nama: x.nama, jenis: x.jenis })),
        bills: c.s.all('supplier_bills').filter((b) => Number(b.sisa) > 0).map((b) => ({ id: b.id, supplier: str(sup[str(b.supplier_id)]), nota: b.nota, keterangan: b.keterangan, sisa: Number(b.sisa) })),
      };
    },
  },
  'titip.create': {
    auth: true,
    fn: (c, p) => {
      need(c, 'pengeluaran.titip', 'tambah');
      const r = p.titip || {};
      const t = str(r.tanggal) || c.env.today();
      if (!isYmd(t) || t > c.env.today()) fail('VALIDATION', 'Tanggal tidak valid.');
      const jenis = ['umum', 'bahan', 'bon'].includes(str(r.jenis)) ? str(r.jenis) : 'umum';
      const m = c.s.all('payment_methods').find((x) => x.id === r.method_id && x.jenis === 'transfer') || fail('VALIDATION', 'Pilih rekening yang dipakai owner.');
      const nominal = Math.round(Number(r.nominal) || 0);
      if (nominal <= 0) fail('VALIDATION', 'Isi nominal.');
      if (jenis === 'bon') { const b = c.s.all('supplier_bills').find((x) => x.id === r.bill_id) || fail('VALIDATION', 'Pilih bon supplier yang dibayar.'); if (nominal > Number(b.sisa)) fail('VALIDATION', 'Nominal melebihi sisa bon.'); }
      else { c.s.all('expense_categories').find((x) => x.id === r.kategori_id) || fail('VALIDATION', 'Pilih kategori.'); if (!str(r.item).trim()) fail('VALIDATION', 'Isi untuk pembayaran apa.'); }
      const bukti = str(r.bukti);
      if (!bukti) fail('VALIDATION', 'Lampirkan foto bukti (screenshot chat / bukti transfer).');
      if (!/^data:image\//.test(bukti)) fail('VALIDATION', 'Bukti harus berupa gambar.');
      if (bukti.length > 1500000) fail('VALIDATION', 'Foto bukti terlalu besar.');
      checkPassword(c, p.password);
      return c.s.withLock(() => {
        const id = newId(c.env, 'tp');
        const url = c.env.saveFile ? c.env.saveFile(`bukti-${t}-${id}.jpg`, bukti) : bukti;
        const row = c.s.insert('expense_requests', { id, tanggal: t, method_id: m.id, jenis, kategori_id: jenis === 'bon' ? '' : str(r.kategori_id), bill_id: jenis === 'bon' ? str(r.bill_id) : '',
          item: str(r.item).slice(0, 200), nominal, penerima: str(r.penerima).slice(0, 120), bukti: url, catatan: str(r.catatan).slice(0, 300), status: 'menunggu', expense_id: '', diputus_oleh: '', diputus_at: '', catatan_owner: '', ...stamp(c, true) });
        log(c, 'titip_pengeluaran', 'expense_requests', id, `Titip catat ${jenis} Rp ${nominal.toLocaleString('id-ID')} dari ${m.nama}: ${str(r.item)}`);
        ext.emit(c, { tipe: 'titip_baru', judul: `${str(c.user?.nama)} mencatat titipan pengeluaran Rp ${nominal.toLocaleString('id-ID')}`, detail: `Menunggu konfirmasi · ${m.nama} · ${str(r.item) || 'bayar bon'}`, nominal, scope: 'setoran', target: str(c.user?.id), tindakan: 'titip', ref_tabel: 'expense_requests', ref_id: id });
        return row;
      });
    },
  },
  'titip.cancel': {
    auth: true,
    fn: (c, p) => {
      need(c, 'pengeluaran.titip');
      return c.s.withLock(() => {
        const r = c.s.all('expense_requests').find((x) => x.id === p.id) || fail('NOT_FOUND', 'Titipan tidak ditemukan.');
        if (r.created_by !== c.user!.id) fail('FORBIDDEN', 'Hanya pencatat yang bisa membatalkan.');
        if (r.status !== 'menunggu') fail('VALIDATION', 'Titipan sudah diputuskan.');
        c.s.update('expense_requests', 'id', str(r.id), { status: 'dibatalkan', diputus_oleh: str(c.user!.id), diputus_at: iso(c.env), ...stamp(c, false) });
        log(c, 'titip_batal', 'expense_requests', str(r.id), `Batalkan titipan Rp ${Number(r.nominal).toLocaleString('id-ID')}`);
        return { ok: true };
      });
    },
  },
  'titip.decide': {
    auth: true,
    fn: (c, p) => {
      need(c, 'pindah_dana', 'ubah');
      const ok = !!p.konfirmasi;
      const cat = str(p.catatan).trim();
      if (!ok && !cat) fail('VALIDATION', 'Isi alasan penolakan.');
      checkPassword(c, p.password);
      return c.s.withLock(() => {
        const r = c.s.all('expense_requests').find((x) => x.id === p.id) || fail('NOT_FOUND', 'Titipan tidak ditemukan.');
        if (r.status !== 'menunggu') fail('VALIDATION', 'Titipan ini sudah diputuskan.');
        const users = Object.fromEntries(c.s.all('users').map((x) => [x.id, x.nama]));
        const pencatat = str(users[str(r.created_by)]);
        let expenseId = '';
        const k = p.koreksi || {};
        const nominal = Math.round(Number(k.nominal) || Number(r.nominal));
        const methodId = str(k.method_id) || str(r.method_id);
        const kategori = str(k.kategori_id) || str(r.kategori_id);
        if (ok) {
          const ket = `Titipan dicatat ${pencatat}${r.penerima ? ` · dibayar ke ${str(r.penerima)}` : ''}${r.catatan ? ` · ${str(r.catatan)}` : ''}`;
          if (r.jenis === 'bon') {
            handlers['bills.pay'].fn(c, { bill_id: r.bill_id, nominal, method_id: methodId, tanggal: r.tanggal, keterangan: ket });
            expenseId = 'bill:' + str(r.bill_id);
          } else {
            const e = handlers['expense.save'].fn(c, { expense: { tanggal: r.tanggal, kategori_id: kategori, item: r.item, nota: '', supplier_id: '', qty: 1, harga: nominal, satuan: '', cara_bayar: 'lunas', method_id: methodId, keterangan: ket } }) as Row;
            expenseId = str(e.id);
          }
        }
        c.s.update('expense_requests', 'id', str(r.id), { status: ok ? 'dikonfirmasi' : 'ditolak', expense_id: expenseId, nominal, method_id: methodId, kategori_id: kategori,
          diputus_oleh: str(c.user!.id), diputus_at: iso(c.env), catatan_owner: cat.slice(0, 300), ...stamp(c, false) });
        log(c, ok ? 'titip_konfirmasi' : 'titip_tolak', 'expense_requests', str(r.id), `${ok ? 'Konfirmasi' : 'Tolak'} titipan ${pencatat} Rp ${nominal.toLocaleString('id-ID')}`, cat);
        ext.emit(c, { tipe: ok ? 'titip_konfirmasi' : 'titip_tolak', judul: `Titipan pengeluaran Rp ${nominal.toLocaleString('id-ID')} ${ok ? 'dikonfirmasi' : 'ditolak'}`, detail: `${str(r.item) || 'bayar bon'} · oleh ${str(c.user!.nama)}${cat ? ` · "${cat}"` : ''}`, nominal, scope: 'setoran', target: str(r.created_by), ref_tabel: 'expense_requests', ref_id: str(r.id) });
        return { ok: true, expense_id: expenseId };
      });
    },
  },
  'bills.pay': {
    auth: true,
    fn: (c, p) => {
      need(c, 'hutang', 'ubah');
      return c.s.withLock(() => {
        const b = c.s.all('supplier_bills').find((x) => x.id === p.bill_id) || fail('NOT_FOUND', 'Tagihan tidak ditemukan.');
        const nominal = Math.round(Number(p.nominal) || 0);
        if (nominal <= 0) fail('VALIDATION', 'Isi nominal.');
        if (nominal > Number((b as Row).sisa)) fail('VALIDATION', `Nominal melebihi sisa hutang (${Number((b as Row).sisa).toLocaleString('id-ID')}).`);
        if (!c.s.all('payment_methods').some((m) => m.id === p.method_id)) fail('VALIDATION', 'Pilih metode pembayaran.');
        ext.assertKasCukup(c, str(p.method_id), nominal);
        const t = isYmd(str(p.tanggal)) && str(p.tanggal) <= c.env.today() ? str(p.tanggal) : c.env.today();
        c.s.insert('bill_payments', { id: newId(c.env, 'bpy'), bill_id: (b as Row).id, tanggal: t, nominal, method_id: str(p.method_id), keterangan: str(p.keterangan), ...stamp(c, true) });
        const terbayar = c.s.all('bill_payments').filter((x) => x.bill_id === (b as Row).id).reduce((a, x) => a + Number(x.nominal || 0), 0);
        const row = c.s.update('supplier_bills', 'id', str((b as Row).id), { terbayar, sisa: Number((b as Row).total) - terbayar, ...stamp(c, false) });
        log(c, 'bayar_hutang', 'supplier_bills', str((b as Row).id), `Bayar hutang ${nominal.toLocaleString('id-ID')} (${(b as Row).nota || (b as Row).keterangan})`);
        ext.emit(c, { tipe: 'bayar_hutang', judul: `${str(c.user?.nama)}: bayar bon supplier Rp ${nominal.toLocaleString('id-ID')}`, detail: str((b as Row).nota || (b as Row).keterangan), nominal, scope: 'keuangan', ref_tabel: 'supplier_bills', ref_id: str((b as Row).id) });
        return row;
      });
    },
  },

  // ----- laporan (Tahap 5) -----
  /** Omzet per tanggal setahun (nota tidak batal), dipecah cash (sudah dibayar) dan piutang (sisa saat ini). */
  'report.daily_year': {
    auth: true,
    fn: (c, p) => {
      need(c, 'laporan');
      const today = c.env.today();
      const tahun = /^\d{4}$/.test(str(p.tahun)) ? str(p.tahun) : today.slice(0, 4);
      const all = c.s.all('orders').filter((o) => !bool(o.batal));
      const hari: Record<string, { omzet: number; piutang: number; batal: number; nota: number }> = {};
      all.forEach((o) => {
        const t = str(o.tanggal);
        if (t.slice(0, 4) !== tahun) return;
        const h = (hari[t] ||= { omzet: 0, piutang: 0, batal: 0, nota: 0 });
        const total = Number(o.total || 0), bt = Math.min(total, Number(o.batal_nilai || 0));
        h.omzet += total; h.batal += bt; h.piutang += Math.min(total - bt, Math.max(0, Number(o.sisa || 0))); h.nota++;
      });
      const tahunAda = [...new Set(all.map((o) => str(o.tanggal).slice(0, 4)).filter((y) => /^\d{4}$/.test(y)))];
      if (!tahunAda.includes(today.slice(0, 4))) tahunAda.push(today.slice(0, 4));
      return { tahun, today, hari, tahun_tersedia: tahunAda.sort().reverse() };
    },
  },
  // ===== Pendapatan & Pengeluaran Lain (entri kas manual) =====
  'cashlain.list': {
    auth: true,
    fn: (c, p) => {
      need(c, 'kas_lain');
      const methods = Object.fromEntries(c.s.all('payment_methods').map((m) => [str(m.id), str(m.nama)]));
      const users = Object.fromEntries(c.s.all('users').map((u) => [str(u.id), str(u.nama)]));
      const jenis = str(p.jenis);
      let entries: Row[] = [];
      try { entries = c.s.all('cash_entries'); } catch { return []; } // sheet belum dibuat (setup belum dijalankan)
      return entries
        .filter((e) => !bool(e.deleted) && (!jenis || str(e.jenis) === jenis))
        .map((e) => ({ id: str(e.id), nomor: str(e.nomor), tanggal: str(e.tanggal), jenis: str(e.jenis), kategori: str(e.kategori), keterangan: str(e.keterangan), nominal: Number(e.nominal || 0), method_id: str(e.method_id), method_nama: methods[str(e.method_id)] || '–', non_beban: bool(e.non_beban), oleh: users[str(e.created_by)] || '', created_at: str(e.created_at) }))
        .sort((a, b) => (a.tanggal === b.tanggal ? (a.created_at < b.created_at ? 1 : -1) : (a.tanggal < b.tanggal ? 1 : -1)));
    },
  },
  'cashlain.save': {
    auth: true,
    fn: (c, p) => {
      need(c, 'kas_lain', 'tambah');
      const r = (p.entry || {}) as Row;
      const jenis = str(r.jenis) === 'keluar' ? 'keluar' : 'masuk';
      const nominal = Math.round(Number(r.nominal) || 0);
      if (nominal <= 0) fail('VALIDATION', 'Nominal harus lebih dari 0.');
      const tanggal = isYmd(str(r.tanggal)) ? str(r.tanggal) : c.env.today();
      const method = c.s.all('payment_methods').find((m) => m.id === r.method_id) || fail('VALIDATION', jenis === 'masuk' ? 'Pilih kas/bank tujuan.' : 'Pilih kas/bank sumber.');
      const data = { tanggal, jenis, kategori: str(r.kategori).slice(0, 120), keterangan: str(r.keterangan).slice(0, 300), nominal, method_id: str((method as Row).id), non_beban: jenis === 'keluar' ? bool(r.non_beban) : false };
      if (jenis === 'keluar' && !r.id) ext.assertKasCukup(c, str((method as Row).id), nominal);
      let row;
      if (r.id) {
        row = c.s.update('cash_entries', 'id', str(r.id), { ...data, ...stamp(c, false) });
      } else {
        const n = c.s.all('cash_entries').filter((e) => str(e.jenis) === jenis).length + 1;
        const nomor = `${jenis === 'masuk' ? 'PM' : 'PK'}-${String(n).padStart(4, '0')}`;
        row = c.s.insert('cash_entries', { id: newId(c.env, 'cle'), nomor, ...data, deleted: false, ...stamp(c, true) });
      }
      log(c, r.id ? 'ubah' : 'tambah', 'cash_entries', str(row!.id), `${jenis === 'masuk' ? 'Pendapatan' : 'Pengeluaran'} lain ${nominal.toLocaleString('id-ID')}: ${data.keterangan || data.kategori}`);
      return row;
    },
  },
  'cashlain.delete': {
    auth: true,
    fn: (c, p) => {
      need(c, 'kas_lain', 'hapus');
      const row = c.s.all('cash_entries').find((e) => e.id === p.id) || fail('NOT_FOUND', 'Data tidak ditemukan.');
      c.s.update('cash_entries', 'id', str((row as Row).id), { deleted: true, ...stamp(c, false) });
      log(c, 'hapus', 'cash_entries', str((row as Row).id), `Hapus ${str((row as Row).jenis) === 'masuk' ? 'pendapatan' : 'pengeluaran'} lain ${Number((row as Row).nominal).toLocaleString('id-ID')}`, str(p.alasan));
      return { ok: true };
    },
  },

  'report.summary': {
    auth: true,
    fn: (c, p) => {
      need(c, 'laporan');
      const today = c.env.today();
      const from = isYmd(str(p.from)) ? str(p.from) : today.slice(0, 8) + '01';
      const to = isYmd(str(p.to)) ? str(p.to) : today;
      const inR = (t: unknown) => str(t) >= from && str(t) <= to;
      const canLaba = !!c.perms?.['laporan.laba']?.lihat;
      const users = Object.fromEntries(c.s.all('users').map((x) => [x.id, x.nama]));
      const cust = Object.fromEntries(c.s.all('customers').map((x) => [x.id, x]));
      const machines = Object.fromEntries(c.s.all('machines').map((x) => [x.id, x.nama]));
      const methods = Object.fromEntries(c.s.all('payment_methods').map((x) => [x.id, x]));
      const cats = Object.fromEntries(c.s.all('expense_categories').map((x) => [x.id, x]));
      const orders = c.s.all('orders').filter((o) => !bool(o.batal) && inR(o.tanggal));
      const oIds = new Set(orders.map((o) => o.id));
      const items = c.s.all('order_items').filter((i) => oIds.has(i.order_id));
      const pays = c.s.all('payments').filter((x) => inR(x.tanggal) && x.method_id !== DEPOSIT); // bayar pakai deposit bukan uang masuk baru
      const exps = c.s.all('expenses').filter((x) => !bool(x.deleted) && inR(x.tanggal));
      const billPays = c.s.all('bill_payments').filter((x) => inR(x.tanggal));
      const pc = c.s.all('petty_cash').filter((x) => !bool(x.deleted) && inR(x.tanggal));
      const costs = c.s.all('cost_history');
      // harga beli per item: snapshot di item, atau harga beli yang berlaku saat tanggal nota (kalau belum ada saat nota dibuat)
      const oDate = Object.fromEntries(orders.map((o) => [o.id, o.tanggal]));
      // total HPP item: dari stok (bahan + klik) bila stok sudah dipotong, atau harga beli × qty (cara lama)
      const costOf = (i: Row) => {
        if (str(i.stok_at)) return Number(i.hpp_bahan || 0) + Number(i.hpp_klik || 0);
        const u = unitCost(i);
        return u == null ? null : u * Number(i.qty);
      };
      const unitCost = (i: Row) => {
        if (i.harga_beli != null && i.harga_beli !== '') return Number(i.harga_beli);
        const t = str(oDate[str(i.order_id)]);
        const r = costs.filter((x) => x.product_id === i.product_id && str(x.berlaku_mulai) <= t).sort((a, b) => str(b.berlaku_mulai).localeCompare(str(a.berlaku_mulai)))[0];
        return r ? Number(r.harga_beli) : null;
      };
      const omzet = orders.reduce((a, o) => a + Number(o.total || 0), 0);
      let hpp = 0, omzetBerHpp = 0;
      const perProduk: Record<string, Row> = {};
      items.forEach((i) => {
        const cst = costOf(i);
        const k = str(i.product_id);
        const r = (perProduk[k] ||= { product_id: k, nama: i.nama_produk, qty: 0, klik: 0, omzet: 0, hpp: 0, hpp_lengkap: true, nota: new Set<string>() });
        r.qty = Number(r.qty) + Number(i.qty); r.klik = Number(r.klik) + Number(i.klik || 0); r.omzet = Number(r.omzet) + Number(i.subtotal);
        (r.nota as Set<string>).add(str(i.order_id));
        if (cst != null) { const h = cst; r.hpp = Number(r.hpp) + h; hpp += h; omzetBerHpp += Number(i.subtotal); } else r.hpp_lengkap = false;
      });
      const groupSum = <T extends string>(rows: Row[], key: (r: Row) => T, val: (r: Row) => number) => {
        const m: Record<string, number> = {}; rows.forEach((r) => { const k = key(r); m[k] = (m[k] || 0) + val(r); }); return m;
      };
      const csOf = (orderId: string) => str(orders.find((o) => o.id === orderId)?.cs_id);
      const perCs = Object.entries(groupSum(orders, (o) => str(o.cs_id), (o) => Number(o.total))).map(([id, v]) => ({
        id, nama: str(users[id]) || '–', omzet: v, nota: orders.filter((o) => o.cs_id === id).length,
        file: items.filter((i) => csOf(str(i.order_id)) === id).length, // jumlah file = jumlah item di nota/SPK FO ini
        klik: items.filter((i) => csOf(str(i.order_id)) === id).reduce((a, i) => a + Number(i.klik || 0), 0),
      }));
      const perMesin = Object.entries(groupSum(items, (i) => str(i.mesin_id), (i) => Number(i.subtotal))).map(([id, v]) => ({
        id, nama: str(machines[id]) || '–', omzet: v, item: items.filter((i) => i.mesin_id === id).length, klik: items.filter((i) => i.mesin_id === id).reduce((a, i) => a + Number(i.klik || 0), 0),
      }));
      const perMetode = Object.entries(groupSum(pays, (x) => str(x.method_id), (x) => Number(x.nominal))).map(([id, v]) => ({ id, nama: str((methods[id] as Row)?.nama) || '–', jenis: str((methods[id] as Row)?.jenis), masuk: v, transaksi: pays.filter((x) => x.method_id === id).length }));
      const perKonsumen = Object.entries(groupSum(orders, (o) => str(o.customer_id), (o) => Number(o.total))).map(([id, v]) => ({
        id, nama: str((cust[id] as Row)?.nama) || '–', tipe: str((cust[id] as Row)?.tipe), omzet: v, nota: orders.filter((o) => o.customer_id === id).length,
        sisa: orders.filter((o) => o.customer_id === id).reduce((a, o) => a + Math.max(0, Number(o.sisa || 0)), 0),
      }));
      const perKategori = Object.entries(groupSum(exps, (x) => str(x.kategori_id), (x) => Number(x.total))).map(([id, v]) => ({ id, nama: str((cats[id] as Row)?.nama) || '–', jenis: str((cats[id] as Row)?.jenis), total: v, transaksi: exps.filter((x) => x.kategori_id === id).length }));
      const days: string[] = []; for (let d = from; d <= to && days.length < 400; d = addDays(d, 1)) days.push(d);
      const harian = days.map((d) => ({
        tanggal: d,
        omzet: orders.filter((o) => o.tanggal === d).reduce((a, o) => a + Number(o.total || 0), 0),
        masuk: pays.filter((x) => x.tanggal === d).reduce((a, x) => a + Number(x.nominal || 0), 0),
        nota: orders.filter((o) => o.tanggal === d).length,
      }));
      const masuk = pays.reduce((a, x) => a + Number(x.nominal || 0), 0);
      const keluarLunas = exps.filter((x) => x.cara_bayar === 'lunas').reduce((a, x) => a + Number(x.total || 0), 0);
      const keluarHutang = billPays.reduce((a, x) => a + Number(x.nominal || 0), 0);
      const kasKecil = pc.reduce((a, x) => a + Number(x.keluar || 0), 0);
      const opsNonBahan = exps.filter((x) => str((cats[str(x.kategori_id)] as Row)?.jenis) !== 'bahan' && str((cats[str(x.kategori_id)] as Row)?.jenis) !== 'aset').reduce((a, x) => a + Number(x.total || 0), 0);
      return {
        from, to, can_laba: canLaba,
        ringkas: {
          omzet, nota: orders.length, rata_nota: orders.length ? Math.round(omzet / orders.length) : 0, klik: items.reduce((a, i) => a + Number(i.klik || 0), 0),
          piutang_periode: orders.reduce((a, o) => a + Math.max(0, Number(o.sisa || 0)), 0),
          batal_nota: orders.reduce((a, o) => a + Number(o.batal_nilai || 0), 0),
          pembatalan: c.s.all('cancellations').filter((x) => x.status === 'disetujui' && inR(str(x.diputus_at).slice(0, 10))).reduce((a, x) => a + Number(x.nilai_batal || 0), 0),
          masuk, keluar_lunas: keluarLunas, keluar_hutang: keluarHutang, kas_kecil: kasKecil, arus_kas: masuk - keluarLunas - keluarHutang - kasKecil,
          pengeluaran_total: exps.reduce((a, x) => a + Number(x.total || 0), 0),
          ...(canLaba ? { hpp: Math.round(hpp), laba_kotor: Math.round(omzetBerHpp - hpp), omzet_ber_hpp: omzetBerHpp, cakupan_hpp: omzet ? Math.round((omzetBerHpp / omzet) * 1000) / 10 : 0, biaya_operasional: opsNonBahan + kasKecil } : {}),
        },
        harian, per_cs: perCs, per_mesin: perMesin, per_metode: perMetode, per_konsumen: perKonsumen, per_kategori: perKategori,
        per_produk: Object.values(perProduk).map((r) => ({ ...r, nota: (r.nota as Set<string>).size, ...(canLaba ? { laba: Number(r.omzet) - Number(r.hpp) } : { hpp: undefined, hpp_lengkap: undefined }) })),
      };
    },
  },

  // Rincian nota per FO/CS pada periode (drill-down kolom "File" di laporan CS/FO).
  'report.cs_notas': {
    auth: true,
    fn: (c, p) => {
      need(c, 'laporan');
      const today = c.env.today();
      const from = isYmd(str(p.from)) ? str(p.from) : today.slice(0, 8) + '01';
      const to = isYmd(str(p.to)) ? str(p.to) : today;
      const csId = str(p.cs_id);
      const inR = (t: unknown) => str(t) >= from && str(t) <= to;
      const cust = Object.fromEntries(c.s.all('customers').map((x) => [str(x.id), str(x.nama)]));
      const orders = c.s.all('orders').filter((o) => !bool(o.batal) && inR(o.tanggal) && str(o.cs_id) === csId);
      const oIds = new Set(orders.map((o) => str(o.id)));
      const fileOf: Record<string, number> = {};
      c.s.all('order_items').forEach((i) => { const k = str(i.order_id); if (oIds.has(k)) fileOf[k] = (fileOf[k] || 0) + 1; });
      const rows = orders
        .map((o) => ({ id: str(o.id), nomor: str(o.nomor), tanggal: str(o.tanggal), created_at: str(o.created_at), customer: cust[str(o.customer_id)] || '–', file: fileOf[str(o.id)] || 0, total: Number(o.total || 0) }))
        .sort((a, b) => (a.created_at < b.created_at ? 1 : -1));
      return { nama: str((c.s.all('users').find((u) => str(u.id) === csId) || {}).nama) || '–', from, to, total_file: rows.reduce((a, r) => a + r.file, 0), rows };
    },
  },

  // ===== Kinerja Team: agregat + deret harian per peran (FO / Kasir / Operator) =====
  'report.team': {
    auth: true,
    fn: (c, p) => {
      need(c, 'laporan');
      const today = c.env.today();
      const from = isYmd(str(p.from)) ? str(p.from) : today.slice(0, 8) + '01';
      const to = isYmd(str(p.to)) ? str(p.to) : today;
      const inR = (t: unknown) => str(t) >= from && str(t) <= to;
      const days: string[] = [];
      { let dt = new Date(from + 'T00:00:00Z'); const end = new Date(to + 'T00:00:00Z');
        for (let n = 0; dt <= end && n < 370; n++) { days.push(dt.toISOString().slice(0, 10)); dt.setUTCDate(dt.getUTCDate() + 1); } }
      const dayIdx: Record<string, number> = {}; days.forEach((d, i) => { dayIdx[d] = i; });
      const uname = Object.fromEntries(c.s.all('users').map((u) => [str(u.id), str(u.nama)]));
      const methodJenis = Object.fromEntries(c.s.all('payment_methods').map((m) => [str(m.id), str(m.jenis)]));
      const orders = c.s.all('orders').filter((o) => !bool(o.batal) && inR(o.tanggal));
      const oById: Record<string, Row> = {}; orders.forEach((o) => { oById[str(o.id)] = o as Row; });
      const items = c.s.all('order_items');

      const fo: Record<string, { id: string; nama: string; nota: number; file: number; klik: number; omzet: number; series: number[] }> = {};
      const foGet = (id: string) => (fo[id] ||= { id, nama: uname[id] || '–', nota: 0, file: 0, klik: 0, omzet: 0, series: Array(days.length).fill(0) });
      orders.forEach((o) => { const r = foGet(str(o.cs_id)); r.nota++; r.omzet += Number(o.total || 0); const di = dayIdx[str(o.tanggal).slice(0, 10)]; if (di != null) r.series[di] += Number(o.total || 0); });
      items.forEach((i) => { const o = oById[str(i.order_id)]; if (!o) return; const r = foGet(str(o.cs_id)); r.file++; r.klik += Number(i.klik || 0); });

      const ks: Record<string, { id: string; nama: string; transaksi: number; notas: Set<string>; tunai: number; transfer: number; total: number; series: number[] }> = {};
      const ksGet = (id: string) => (ks[id] ||= { id, nama: uname[id] || '–', transaksi: 0, notas: new Set(), tunai: 0, transfer: 0, total: 0, series: Array(days.length).fill(0) });
      c.s.all('payments').forEach((pm) => { if (str(pm.method_id) === DEPOSIT || !inR(pm.tanggal)) return; const r = ksGet(str(pm.kasir_id)); const n = Number(pm.nominal || 0); r.transaksi++; r.notas.add(str(pm.order_id)); r.total += n; if (methodJenis[str(pm.method_id)] === 'tunai') r.tunai += n; else r.transfer += n; const di = dayIdx[str(pm.tanggal).slice(0, 10)]; if (di != null) r.series[di] += n; });

      const op: Record<string, { id: string; nama: string; item: number; klik: number; hari: Set<string>; series: number[] }> = {};
      const opGet = (id: string) => (op[id] ||= { id, nama: uname[id] || '–', item: 0, klik: 0, hari: new Set(), series: Array(days.length).fill(0) });
      items.forEach((i) => { if (str(i.status_produksi) !== 'selesai') return; const d = str(i.selesai_at).slice(0, 10); if (!d || d < from || d > to) return; const r = opGet(str(i.operator_id)); r.item++; r.klik += Number(i.klik || 0); r.hari.add(d); const di = dayIdx[d]; if (di != null) r.series[di] += Number(i.klik || 0); });

      return {
        from, to, days,
        fo: Object.values(fo).sort((a, b) => b.omzet - a.omzet).map((r) => ({ id: r.id, nama: r.nama, nota: r.nota, file: r.file, klik: r.klik, omzet: r.omzet, rata: r.nota ? Math.round(r.omzet / r.nota) : 0, series: r.series })),
        kasir: Object.values(ks).sort((a, b) => b.total - a.total).map((r) => ({ id: r.id, nama: r.nama, transaksi: r.transaksi, nota: r.notas.size, tunai: r.tunai, transfer: r.transfer, total: r.total, series: r.series })),
        operator: Object.values(op).sort((a, b) => b.klik - a.klik).map((r) => ({ id: r.id, nama: r.nama, item: r.item, klik: r.klik, hari: r.hari.size, rata: r.hari.size ? Math.round(r.klik / r.hari.size) : 0, series: r.series })),
      };
    },
  },

  // Drill-down Kasir: daftar pembayaran yang diproses kasir ini pada periode.
  'report.kasir_bayar': {
    auth: true,
    fn: (c, p) => {
      need(c, 'laporan');
      const today = c.env.today();
      const from = isYmd(str(p.from)) ? str(p.from) : today.slice(0, 8) + '01';
      const to = isYmd(str(p.to)) ? str(p.to) : today;
      const kasirId = str(p.kasir_id);
      const inR = (t: unknown) => str(t) >= from && str(t) <= to;
      const method = Object.fromEntries(c.s.all('payment_methods').map((m) => [str(m.id), { nama: str(m.nama), jenis: str(m.jenis) }]));
      const oById = Object.fromEntries(c.s.all('orders').map((o) => [str(o.id), o as Row]));
      const cust = Object.fromEntries(c.s.all('customers').map((x) => [str(x.id), str(x.nama)]));
      const rows = c.s.all('payments').filter((pm) => str(pm.kasir_id) === kasirId && str(pm.method_id) !== DEPOSIT && inR(pm.tanggal))
        .map((pm) => { const o = oById[str(pm.order_id)]; const m = method[str(pm.method_id)]; return {
          id: str(pm.id), order_id: str(pm.order_id), nomor: str(o?.nomor), tanggal: str(pm.tanggal), created_at: str(pm.created_at), customer: cust[str(o?.customer_id)] || '–',
          metode: m?.nama || '–', jenis: m?.jenis || '', nominal: Number(pm.nominal || 0), catatan: str(pm.catatan) }; })
        .sort((a, b) => (a.created_at < b.created_at ? 1 : -1));
      return { nama: str((c.s.all('users').find((u) => str(u.id) === kasirId) || {}).nama) || '–', from, to, total: rows.reduce((a, r) => a + r.nominal, 0), rows };
    },
  },

  // Drill-down Operator: daftar item yang ditandai "Selesai" oleh operator ini pada periode.
  'report.operator_detail': {
    auth: true,
    fn: (c, p) => {
      need(c, 'laporan');
      const today = c.env.today();
      const from = isYmd(str(p.from)) ? str(p.from) : today.slice(0, 8) + '01';
      const to = isYmd(str(p.to)) ? str(p.to) : today;
      const opId = str(p.operator_id);
      const oById = Object.fromEntries(c.s.all('orders').map((o) => [str(o.id), o as Row]));
      const cust = Object.fromEntries(c.s.all('customers').map((x) => [str(x.id), str(x.nama)]));
      const rows = c.s.all('order_items').filter((i) => str(i.status_produksi) === 'selesai' && str(i.operator_id) === opId && str(i.selesai_at).slice(0, 10) >= from && str(i.selesai_at).slice(0, 10) <= to)
        .map((i) => { const o = oById[str(i.order_id)]; return {
          id: str(i.id), order_id: str(i.order_id), nomor: str(o?.nomor), nama_produk: str(i.nama_produk), qty: Number(i.qty || 0), klik: Number(i.klik || 0),
          selesai_at: str(i.selesai_at), customer: cust[str(o?.customer_id)] || '–' }; })
        .sort((a, b) => (a.selesai_at < b.selesai_at ? 1 : -1));
      return { nama: str((c.s.all('users').find((u) => str(u.id) === opId) || {}).nama) || '–', from, to, total_item: rows.length, total_klik: rows.reduce((a, r) => a + r.klik, 0), rows };
    },
  },

  // ----- dashboard -----
  'dashboard.summary': {
    auth: true,
    fn: (c) => {
      need(c, 'dashboard');
      const today = c.env.today();
      const from = addDays(today, -30);
      const products = c.s.all('products');
      const prices = c.s.all('price_history');
      const customers = c.s.all('customers').filter((x) => bool(x.aktif));
      const changes: Row[] = [];
      products.forEach((p) => {
        const rows = prices.filter((r) => r.product_id === p.id).sort((a, b) => str(a.berlaku_mulai).localeCompare(str(b.berlaku_mulai)));
        rows.forEach((r, i) => {
          if (i === 0 || str(r.berlaku_mulai) < from) return;
          const prev = rows[i - 1] as any, cur = r as any;
          const base = Number(prev.rb), now = Number(cur.rb);
          changes.push({ product_id: p.id, kode: p.kode, nama: p.nama, berlaku_mulai: r.berlaku_mulai, sebelum: base || null, sesudah: now || null,
            persen: base && now ? Math.round(((now - base) / base) * 1000) / 10 : null, terjadwal: str(r.berlaku_mulai) > today, catatan: r.catatan });
        });
      });
      changes.sort((a, b) => str(b.berlaku_mulai).localeCompare(str(a.berlaku_mulai)));
      const tanpaHarga = products.filter((p) => bool(p.aktif) && p.jenis_harga !== 'manual' && !hargaBerlaku(prices.filter((r) => r.product_id === p.id) as any, today)).length;
      const canDev = !!c.perms?.['pengaturan.perangkat']?.lihat;
      // angka transaksi (Tahap 2): hari ini, 14 hari terakhir, piutang
      const orders = c.s.all('orders').filter((o) => !bool(o.batal));
      const pays = c.s.all('payments').filter((x) => x.method_id !== DEPOSIT);
      const days: string[] = []; for (let i = 13; i >= 0; i--) days.push(addDays(today, -i));
      const yest = addDays(today, -1);
      const sumOrders = (d: string) => orders.filter((o) => o.tanggal === d).reduce((a, o) => a + Number(o.total || 0), 0);
      const sumPays = (d: string) => pays.filter((x) => x.tanggal === d).reduce((a, x) => a + Number(x.nominal || 0), 0);
      const canMoney = !!(c.perms?.order?.lihat || c.perms?.kasir?.lihat || c.perms?.piutang?.lihat);
      const trx = canMoney ? {
        omzet_hari_ini: sumOrders(today), omzet_kemarin: sumOrders(yest),
        omzet_hari_ini_sisa: orders.filter((o) => o.tanggal === today).reduce((a, o) => a + Math.max(0, Number(o.sisa || 0)), 0),
        omzet_hari_ini_batal: orders.filter((o) => o.tanggal === today).reduce((a, o) => a + Number(o.batal_nilai || 0), 0),
        masuk_hari_ini: sumPays(today), masuk_kemarin: sumPays(yest),
        nota_hari_ini: orders.filter((o) => o.tanggal === today).length, nota_kemarin: orders.filter((o) => o.tanggal === yest).length,
        piutang_total: orders.reduce((a, o) => a + Math.max(0, Number(o.sisa || 0)), 0),
        piutang_nota: orders.filter((o) => Number(o.sisa) > 0).length,
        tren: days.map((d) => ({ tanggal: d, omzet: sumOrders(d), masuk: sumPays(d) })),
      } : null;
      let produksi: Row[] | null = null;
      if (c.perms?.produksi?.lihat) {
        const live = new Set(c.s.all('orders').filter((o) => !bool(o.batal)).map((o) => o.id));
        const ms = c.s.all('machines');
        const agg: Record<string, { antrian: number; proses: number }> = {};
        c.s.all('order_items').forEach((i) => {
          if (!live.has(i.order_id) || (i.status_produksi !== 'antrian' && i.status_produksi !== 'proses')) return;
          const a = (agg[str(i.mesin_id)] ||= { antrian: 0, proses: 0 });
          a[i.status_produksi as 'antrian' | 'proses']++;
        });
        produksi = Object.entries(agg).map(([id, v]) => ({ mesin_id: id, mesin: str(ms.find((m) => m.id === id)?.nama) || '–', ...v })).sort((a, b) => (b.antrian + b.proses) - (a.antrian + a.proses));
      }
      let hutang: Row | null = null;
      if (c.perms?.hutang?.lihat) {
        const open = c.s.all('supplier_bills').filter((b) => Number(b.sisa) > 0);
        const week = addDays(today, 7);
        hutang = { total: open.reduce((a, b) => a + Number(b.sisa), 0), tagihan: open.length,
          jatuh_tempo: open.filter((b) => str(b.jatuh_tempo) <= week).sort((a, b) => str(a.jatuh_tempo).localeCompare(str(b.jatuh_tempo))).slice(0, 6)
            .map((b) => ({ id: b.id, supplier: str(c.s.all('suppliers').find((x) => x.id === b.supplier_id)?.nama), sisa: b.sisa, jatuh_tempo: b.jatuh_tempo, nota: b.nota })) };
      }
      let bulan: Row | null = null;
      if (c.perms?.laporan?.lihat) {
        const m0 = today.slice(0, 8) + '01';
        const prevEnd = addDays(m0, -1), prev0 = prevEnd.slice(0, 8) + '01';
        const dayN = Number(today.slice(8, 10));
        const prevSame = addDays(prev0, Math.min(dayN, Number(prevEnd.slice(8, 10))) - 1);
        const sumO = (a: string, b: string) => orders.filter((o) => str(o.tanggal) >= a && str(o.tanggal) <= b).reduce((x, o) => x + Number(o.total || 0), 0);
        const items = c.s.all('order_items');
        const top: Record<string, { nama: string; omzet: number; qty: number }> = {};
        const cur = new Set(orders.filter((o) => str(o.tanggal) >= m0).map((o) => o.id));
        items.forEach((i) => { if (!cur.has(i.order_id)) return; const t = (top[str(i.product_id)] ||= { nama: str(i.nama_produk), omzet: 0, qty: 0 }); t.omzet += Number(i.subtotal); t.qty += Number(i.qty); });
        const omzetBulan = sumO(m0, today);
        const nDays = Number(addDays(addDays(m0, 32).slice(0, 8) + '01', -1).slice(8, 10));
        const target = Number(settingsMap(c.s)['target_' + today.slice(0, 7).replace('-', '')]) || 0;
        const sisaBulan = orders.filter((o) => str(o.tanggal) >= m0 && str(o.tanggal) <= today).reduce((x, o) => x + Math.max(0, Number(o.sisa || 0)), 0);
        const batalBulan = orders.filter((o) => str(o.tanggal) >= m0 && str(o.tanggal) <= today).reduce((x, o) => x + Number(o.batal_nilai || 0), 0);
        bulan = { omzet: omzetBulan, omzet_sisa: sisaBulan, omzet_batal: batalBulan, omzet_bulan_lalu_sd: sumO(prev0, prevSame), omzet_bulan_lalu: sumO(prev0, prevEnd),
          top_produk: Object.values(top).sort((a, b) => b.omzet - a.omzet).slice(0, 5),
          target, hari_ke: dayN, jumlah_hari: nDays, proyeksi: Math.round((omzetBulan / dayN) * nDays),
          perlu_per_hari: target && dayN < nDays ? Math.max(0, Math.round((target - omzetBulan) / (nDays - dayN))) : 0,
          bisa_atur_target: !!c.perms?.['pengaturan.umum']?.ubah };
      }
      const low = c.perms?.stok?.lihat ? ext.lowStock(c) : null;
      const stok = low ? { menipis: low.slice(0, 8), jumlah: low.length } : null;
      return {
        trx, produksi, hutang, bulan, stok,
        produk_aktif: products.filter((p) => bool(p.aktif)).length,
        produk_tanpa_harga: tanpaHarga,
        konsumen: customers.length,
        reseller: customers.filter((x) => x.tipe === 'reseller').length,
        perangkat_menunggu: canDev ? c.s.all('devices').filter((d) => d.status === 'menunggu').length : null,
        perubahan_harga: changes.slice(0, 20),
      };
    },
  },
  /** Infografis master data (pelanggan, supplier, produk) untuk dashboard owner/superadmin. */
  'dashboard.master': {
    auth: true,
    fn: (c) => {
      if (!isTop(c.user!.role)) fail('FORBIDDEN', 'Khusus owner / superadmin.');
      const today = c.env.today();
      const m0 = today.slice(0, 8) + '01';
      const customers = c.s.all('customers');
      const suppliers = c.s.all('suppliers');
      const products = c.s.all('products');
      const prices = c.s.all('price_history');
      const orders = c.s.all('orders').filter((o) => !bool(o.batal));
      const items = c.s.all('order_items');
      const bulanIni = new Set(orders.filter((o) => str(o.tanggal) >= m0).map((o) => str(o.id)));

      // ---- pelanggan ----
      const custOmzet: Record<string, { omzet: number; nota: number }> = {};
      const sisa: Record<string, number> = {};
      orders.forEach((o) => {
        const k = str(o.customer_id);
        const r = (custOmzet[k] ||= { omzet: 0, nota: 0 });
        r.omzet += Number(o.total || 0) - Number(o.batal_nilai || 0); r.nota++;
        if (Number(o.sisa) > 0) sisa[k] = (sisa[k] || 0) + Number(o.sisa);
      });
      const tipeOf = (id: string) => (str(customers.find((x) => x.id === id)?.tipe) === 'reseller' ? 'reseller' : 'enduser');
      const topCust = Object.entries(custOmzet).sort((a, b) => b[1].omzet - a[1].omzet).slice(0, 5).map(([id, v]) => {
        const x = customers.find((y) => y.id === id);
        return { nama: str(x?.percetakan || x?.nama) || '(umum)', tipe: tipeOf(id), omzet: v.omzet, nota: v.nota };
      });
      const aktifC = customers.filter((x) => bool(x.aktif));
      const pelanggan = {
        total: customers.length, aktif: aktifC.length, nonaktif: customers.length - aktifC.length,
        reseller: customers.filter((x) => str(x.tipe) === 'reseller').length,
        enduser: customers.filter((x) => str(x.tipe) !== 'reseller').length,
        baru_bulan: customers.filter((x) => str(x.created_at).slice(0, 10) >= m0).length,
        piutang_konsumen: Object.keys(sisa).length, piutang_total: Object.values(sisa).reduce((a, b) => a + b, 0),
        top: topCust,
      };

      // ---- supplier ----
      const beli: Record<string, { nilai: number; nota: number }> = {};
      c.s.all('purchases').filter((p) => !bool(p.deleted)).forEach((p) => {
        const k = str(p.supplier_id); const r = (beli[k] ||= { nilai: 0, nota: 0 }); r.nilai += Number(p.total || 0); r.nota++;
      });
      const openBill = c.s.all('supplier_bills').filter((b) => Number(b.sisa) > 0);
      const suplayer = {
        total: suppliers.length, aktif: suppliers.filter((x) => bool(x.aktif)).length,
        hutang_total: openBill.reduce((a, b) => a + Number(b.sisa), 0),
        hutang_supplier: new Set(openBill.map((b) => str(b.supplier_id))).size,
        top: Object.entries(beli).sort((a, b) => b[1].nilai - a[1].nilai).slice(0, 5)
          .map(([id, v]) => ({ nama: str(suppliers.find((s) => s.id === id)?.nama) || '(lain)', nilai: v.nilai, nota: v.nota })),
      };

      // ---- produk ----
      const prodTop: Record<string, { nama: string; omzet: number; qty: number }> = {};
      items.forEach((i) => { if (!bulanIni.has(str(i.order_id))) return; const t = (prodTop[str(i.product_id)] ||= { nama: str(i.nama_produk), omzet: 0, qty: 0 }); t.omzet += Number(i.subtotal || 0); t.qty += Number(i.qty || 0); });
      const kat: Record<string, number> = {};
      products.filter((p) => bool(p.aktif)).forEach((p) => { const k = str(p.kategori) || 'Lainnya'; kat[k] = (kat[k] || 0) + 1; });
      const tanpaHarga = products.filter((p) => bool(p.aktif) && p.jenis_harga !== 'manual' && !hargaBerlaku(prices.filter((r) => r.product_id === p.id) as any, today)).length;
      const produk = {
        total: products.length, aktif: products.filter((p) => bool(p.aktif)).length,
        nonaktif: products.filter((p) => !bool(p.aktif)).length, tanpa_harga: tanpaHarga,
        kategori: Object.entries(kat).map(([nama, jumlah]) => ({ nama, jumlah })).sort((a, b) => b.jumlah - a.jumlah),
        top: Object.values(prodTop).sort((a, b) => b.omzet - a.omzet).slice(0, 5),
      };
      return { pelanggan, suplayer, produk, bulan: today.slice(0, 7) };
    },
  },

  // ----- pengaturan & log -----
  'settings.get': { auth: true, fn: (c) => settingsMap(c.s) },
  'maintenance.status': {
    auth: false,
    fn: (c) => {
      const m = maintenanceOf(c.s, c.env);
      return m.aktif ? m : { aktif: false, nama_usaha: m.nama_usaha, sekarang: m.sekarang };
    },
  },
  'maintenance.get': {
    auth: true,
    fn: (c) => {
      if (!isTop(c.user!.role)) fail('FORBIDDEN', 'Hanya superadmin / owner yang bisa membuka mode perbaikan.');
      const m = maintenanceOf(c.s, c.env), set = settingsMap(c.s);
      const now = iso(c.env);
      const users = c.s.all('users');
      const per: Record<string, { id: string; nama: string; role: string; sesi: number; terakhir: string }> = {};
      c.s.all('sessions').filter((x) => str(x.expired_at) >= now && x.user_id !== c.user!.id).forEach((x) => {
        const u = users.find((y) => y.id === x.user_id);
        if (!u || isTop(u.role)) return;
        const r = (per[str(u.id)] ||= { id: str(u.id), nama: str(u.nama || u.username), role: str(u.role), sesi: 0, terakhir: '' });
        r.sesi++; if (str(x.created_at) > r.terakhir) r.terakhir = str(x.created_at);
      });
      const riwayat = c.s.all('activity_log').filter((x) => str(x.aksi).startsWith('maintenance_')).sort((a, b) => str(b.waktu).localeCompare(str(a.waktu))).slice(0, 20)
        .map((x) => ({ waktu: str(x.waktu), aksi: str(x.aksi), oleh: str(x.user_nama), ringkasan: str(x.ringkasan) }));
      return { ...m, disimpan_aktif: set.maintenance_aktif === '1', sesi_lain: Object.values(per), riwayat };
    },
  },
  'maintenance.set': {
    auth: true,
    fn: (c, p) => {
      if (!isTop(c.user!.role)) fail('FORBIDDEN', 'Hanya superadmin / owner yang bisa mengubah mode perbaikan.');
      const judul = str(p.judul).trim().slice(0, 80), pesan = str(p.pesan).trim().slice(0, 500), kontak = str(p.kontak).trim().slice(0, 60);
      const selesai = str(p.selesai).trim();
      if (selesai && !/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}$/.test(selesai)) fail('VALIDATION', 'Format perkiraan selesai tidak dikenali.');
      const aktif = !!p.aktif, autoOff = !!p.auto_off;
      if (aktif && autoOff && (!selesai || selesai <= lokal(c.env))) fail('VALIDATION', 'Isi perkiraan selesai di masa depan untuk memakai "matikan otomatis".');
      let dikeluarkan = 0;
      c.s.withLock(() => {
        const cur = settingsMap(c.s);
        const sebelum = maintenanceOf(c.s, c.env).aktif;
        const v: Record<string, string> = {
          maintenance_judul: judul, maintenance_pesan: pesan, maintenance_kontak: kontak, maintenance_selesai: selesai,
          maintenance_progres: p.progres === false ? '0' : '1', maintenance_manual: p.manual === false ? '0' : '1', maintenance_auto_off: autoOff ? '1' : '0',
          maintenance_aktif: aktif ? '1' : '0',
        };
        if (aktif && !sebelum) { v.maintenance_sejak = iso(c.env); v.maintenance_oleh = str(c.user!.nama || c.user!.username); }
        Object.entries(v).forEach(([k, val]) => { if (k in cur) { if (cur[k] !== val) c.s.update('settings', 'key', k, { value: val }); } else c.s.insert('settings', { key: k, value: val }); });
        if (aktif) {
          // keluarkan semua sesi selain owner saat itu juga
          const owners = new Set(c.s.all('users').filter((u) => isTop(u.role)).map((u) => str(u.id)));
          c.s.all('sessions').filter((x) => !owners.has(str(x.user_id))).forEach((x) => { c.s.remove('sessions', 'token_hash', str(x.token_hash)); dikeluarkan++; });
        }
        if (aktif && !sebelum) log(c, 'maintenance_on', 'settings', '', `Mode perbaikan diaktifkan${selesai ? ` · perkiraan selesai ${selesai.replace('T', ' ')}` : ''}${dikeluarkan ? ` · ${dikeluarkan} sesi dikeluarkan` : ''}`);
        else if (!aktif && sebelum) log(c, 'maintenance_off', 'settings', '', 'Mode perbaikan dimatikan');
        else log(c, 'maintenance_ubah', 'settings', '', `Pengaturan mode perbaikan diubah (${aktif ? 'aktif' : 'tidak aktif'})`);
      });
      return { ...maintenanceOf(c.s, c.env), dikeluarkan };
    },
  },
  'settings.save': {
    auth: true,
    fn: (c, p) => {
      need(c, 'pengaturan.umum', 'ubah');
      const s = p.settings || {};
      if (s.min_qty_banyak !== undefined && !(Number(s.min_qty_banyak) >= 2)) fail('VALIDATION', 'Minimal qty harga banyak harus angka ≥ 2.');
      if (s.stok_kurang_saat !== undefined && !['selesai', 'bayar'].includes(str(s.stok_kurang_saat))) fail('VALIDATION', 'Pilihan potong stok tidak dikenal.');
      ['kas_kecil_plafon', 'kas_kecil_batas_cek'].forEach((k) => { if (s[k] !== undefined && !(Number(s[k]) >= 0)) fail('VALIDATION', 'Plafon / batas kas kecil harus angka.'); });
      if (s.margin_min !== undefined && !(Number(s.margin_min) >= 0 && Number(s.margin_min) <= 90)) fail('VALIDATION', 'Margin minimum 0–90%.');
      if (s.batal_ditahan_mode !== undefined && !['hpp', 'persen', 'manual'].includes(str(s.batal_ditahan_mode))) fail('VALIDATION', 'Pilihan biaya ditahan tidak dikenal.');
      if (s.batal_ditahan_persen !== undefined && !(Number(s.batal_ditahan_persen) >= 0 && Number(s.batal_ditahan_persen) <= 100)) fail('VALIDATION', 'Persen biaya ditahan 0–100.');
      Object.keys(s).filter((k) => /^target_\d{6}$/.test(k)).forEach((k) => { if (str(s[k]) !== '' && !(Number(s[k]) >= 0)) fail('VALIDATION', 'Target omzet harus angka.'); });
      if (s.sesi_jam !== undefined && !(Number(s.sesi_jam) >= 1 && Number(s.sesi_jam) <= 72)) fail('VALIDATION', 'Lama sesi 1–72 jam.');
      if (s.maks_perangkat !== undefined && str(s.maks_perangkat) !== '' && !(Number.isInteger(Number(s.maks_perangkat)) && Number(s.maks_perangkat) >= 1 && Number(s.maks_perangkat) <= 99)) fail('VALIDATION', 'Batas perangkat 1–99, atau kosongkan untuk tanpa batas.');
      c.s.withLock(() => {
        const cur = settingsMap(c.s);
        Object.keys(s).forEach((k) => {
          if (!/^[a-z0-9_]{2,40}$/.test(k) || k.startsWith('maintenance_')) return; // mode perbaikan hanya lewat maintenance.set (owner)
          const v = str(s[k]);
          if (k in cur) { if (cur[k] !== v) c.s.update('settings', 'key', k, { value: v }); }
          else c.s.insert('settings', { key: k, value: v });
        });
      });
      log(c, 'ubah_pengaturan', 'settings', '', 'Mengubah: ' + Object.keys(s).join(', '));
      return settingsMap(c.s);
    },
  },
  'log.list': {
    auth: true,
    fn: (c, p) => {
      need(c, 'pengaturan.log');
      const from = str(p.from), to = str(p.to);
      return c.s.all('activity_log')
        .filter((r) => (!from || str(r.waktu).slice(0, 10) >= from) && (!to || str(r.waktu).slice(0, 10) <= to))
        .sort((a, b) => str(b.waktu).localeCompare(str(a.waktu)))
        .slice(0, 5000);
    },
  },
};

/** Titik masuk semua request. */
// ----- v1.1: stok, pembelian, opname, HPP, buku besar, laba rugi, margin (src/server/ext.ts) -----
/** Verifikasi password user yang sedang login (untuk tindakan keuangan sensitif). */
function checkPassword(c: Ctx, password: unknown) {
  if (!str(password)) fail('VALIDATION', 'Masukkan password Anda untuk verifikasi.');
  if (hashPassword(str(password), str(c.user!.salt)) !== c.user!.password_hash) fail('VALIDATION', 'Password verifikasi salah.');
}
const ext = makeExt({ fail, str, bool, newId, iso, addDays, isYmd, settingsMap, need, stamp, log, checkPassword });
Object.keys(ext.handlers).forEach((k) => { if (handlers[k]) throw new Error('Handler ganda: ' + k); handlers[k] = ext.handlers[k]; });
const batal = makeBatal({ fail, str, bool, newId, iso, addDays, isYmd, settingsMap, stamp, log, checkPassword, recalcOrder, orderDetail, ext });
Object.keys(batal.handlers).forEach((k) => { if (handlers[k]) throw new Error('Handler ganda: ' + k); handlers[k] = batal.handlers[k]; });

// ---- Cache hasil baca yang berat di Apps Script (CacheService). Digugurkan otomatis tiap ada penulisan. ----
declare const CacheService: any;
/** Aksi baca berat yang boleh di-cache (home screen & saldo). Selalu gugur saat ada transaksi baru, jadi tak pernah basi. */
const READ_CACHE = new Set(['dashboard.summary', 'dashboard.master', 'kas.saldo']);
function cacheVer(): string { if (typeof CacheService === 'undefined') return '0'; try { return CacheService.getScriptCache().get('dv') || '0'; } catch { return '0'; } }
function cacheBump(): void { if (typeof CacheService === 'undefined') return; try { CacheService.getScriptCache().put('dv', String(Date.now()), 21600); } catch { /* abaikan */ } }
function cacheRead<T>(c: Ctx, name: string, fn: () => T): T {
  if (typeof CacheService === 'undefined') return fn();
  let cache: any; try { cache = CacheService.getScriptCache(); } catch { return fn(); }
  const key = `c1:${name}:${c.user?.id || '-'}:${cacheVer()}`;
  try { const hit = cache.get(key); if (hit != null) return JSON.parse(hit) as T; } catch { /* abaikan */ }
  const data = fn();
  try { const str = JSON.stringify(data); if (str.length <= 95000) cache.put(key, str, 120); } catch { /* abaikan */ }
  return data;
}

export function handle(s: Store, env: Env, req: Request): Response {
  try {
    const h = handlers[req.action];
    if (!h) fail('NOT_FOUND', `Aksi "${req.action}" tidak dikenal.`);
    const c: Ctx = { s, env, req };
    s.mutated = false;
    if (h!.auth) {
      authenticate(c);
      if (!isTop(c.user!.role) && !MAINT_BEBAS.has(req.action) && maintenanceOf(s, env).aktif) fail('MAINTENANCE', MAINT_MSG);
    }
    const data = READ_CACHE.has(req.action)
      ? cacheRead(c, req.action, () => h!.fn(c, req.payload || {}))
      : h!.fn(c, req.payload || {});
    if (s.mutated) cacheBump();
    return { ok: true, data, version: API_VERSION };
  } catch (e) {
    if (e instanceof ApiError) return { ok: false, error: { code: e.code, message: e.message }, version: API_VERSION };
    return { ok: false, error: { code: 'SERVER_ERROR', message: (e as Error)?.message || String(e) }, version: API_VERSION };
  }
}

// ---------------- data awal ----------------
export const BASE_MACHINES = ['versant', 'Mahogani', 'Dopo', 'graphtech', 'laminating', 'DTF', 'Seng', 'nomorator', 'Scan', 'desain', 'potong'];
export const BASE_METHODS: [string, string][] = [
  ['Tunai', 'tunai'], ['Mandiri', 'transfer'], ['BNI', 'transfer'], ['BCA', 'transfer'], ['EDC Mandiri', 'edc'], ['BSI', 'transfer'],
];
export const BASE_CATEGORIES: [string, string][] = [
  ['Bahan baku (kertas, stiker, film)', 'bahan'], ['Bahan finishing (laminating, plastik)', 'bahan'], ['Operasional', 'operasional'], ['Listrik, air & internet', 'operasional'],
  ['Tagihan biaya klik mesin', 'klik'], ['Perawatan & sparepart mesin', 'operasional'], ['Gaji, upah & cashbon', 'gaji'], ['Sewa tempat', 'operasional'], ['Pengembalian uang konsumen', 'lain'], ['Aset & peralatan', 'aset'], ['Lain-lain', 'lain'],
];
export const BASE_PRODUCT_CATEGORIES = ['Kertas', 'Stiker', 'Hitam putih', 'Finishing', 'DTF', 'Jasa', 'Lain-lain'];
export const BASE_SETTINGS: Record<string, string> = {
  nama_usaha: 'Fortuner Digital Printing', alamat: '', telp: '', min_qty_banyak: '26', sesi_jam: '12', prefix_nota: 'FT', maks_perangkat: '',
  stok_kurang_saat: 'selesai', margin_min: '20', batal_ditahan_mode: 'hpp', batal_ditahan_persen: '50', kas_kecil_plafon: '1000000', kas_kecil_batas_cek: '300000',
  catatan_struk: 'Terima kasih. Barang yang tidak diambil lebih dari 30 hari di luar tanggung jawab kami.',
};

/** Isi data dasar bila sheet masih kosong. Aman dijalankan berulang. */
export function seedBase(s: Store, env: Env, owner: { username: string; password: string; nama: string }) {
  const now = env.now().toISOString();
  const st = { created_at: now, created_by: 'setup', updated_at: now, updated_by: 'setup' };
  const cur = settingsMap(s);
  Object.entries(BASE_SETTINGS).forEach(([k, v]) => { if (!(k in cur)) s.insert('settings', { key: k, value: v }); });
  // v1.3.6: kode jenis konsumen (01 percetakan / 02 end user) untuk data lama
  s.all('customers').forEach((c) => { const k = c.tipe === 'reseller' ? '01' : '02'; if (str(c.kode_jenis) !== k) s.update('customers', 'id', str(c.id), { kode_jenis: k }); });
  if (!s.all('machines').length) BASE_MACHINES.forEach((n) => s.insert('machines', { id: newId(env, 'mes'), nama: n, pakai_counter: ['versant', 'Mahogani', 'Dopo'].includes(n), aktif: true, ...st }));
  if (!s.all('expense_categories').length) BASE_CATEGORIES.forEach(([n, j]) => s.insert('expense_categories', { id: newId(env, 'cat'), nama: n, jenis: j, aktif: true, ...st }));
  if (!s.all('expense_categories').some((x) => x.jenis === 'klik')) s.insert('expense_categories', { id: newId(env, 'cat'), nama: 'Tagihan biaya klik mesin', jenis: 'klik', aktif: true, ...st });
  if (!s.all('product_categories').length) {
    const ada = new Set(s.all('products').map((p) => str(p.kategori)).filter((k) => k && k !== 'Kertas sendiri'));
    [...new Set([...BASE_PRODUCT_CATEGORIES, ...ada])].forEach((n) => s.insert('product_categories', { id: newId(env, 'kat'), nama: n, aktif: true, ...st }));
  }
  if (!s.all('payment_methods').length) BASE_METHODS.forEach(([n, j]) => s.insert('payment_methods', { id: newId(env, 'pay'), nama: n, jenis: j, rekening: '', aktif: true, ...st }));
  if (!s.all('users').some((u) => u.role === 'owner')) {
    const salt = env.uuid();
    s.insert('users', {
      id: newId(env, 'usr'), username: owner.username, nama: owner.nama, role: 'owner', salt, password_hash: hashPassword(owner.password, salt),
      khusus_kantor: false, jam_login_dari: '', jam_login_sampai: '', aktif: true, harus_ganti_password: true, ...st,
    });
  }
}

/**
 * Darurat: atur ulang password akun owner dari editor Apps Script (hanya pemilik akun Google yang bisa menjalankannya).
 * username kosong = semua akun owner. Mengembalikan username yang direset.
 */
export function resetOwnerPassword(s: Store, env: Env, password: string, username = '') {
  if (password.length < 6) throw new Error('Isi Script Property OWNER_PASSWORD minimal 6 karakter dulu.');
  const owners = s.all('users').filter((u) => u.role === 'owner' && (!username || str(u.username).toLowerCase() === username.toLowerCase()));
  if (!owners.length) throw new Error(username ? `Akun owner "${username}" tidak ditemukan.` : 'Tidak ada akun owner.');
  const now = env.now().toISOString();
  owners.forEach((u) => {
    const salt = env.uuid();
    s.update('users', 'id', str(u.id), { salt, password_hash: hashPassword(password, salt), harus_ganti_password: true, aktif: true, reset_hash: '', reset_exp: '', reset_coba: 0, updated_at: now, updated_by: 'editor-apps-script' });
    s.all('sessions').filter((x) => x.user_id === u.id).forEach((x) => s.remove('sessions', 'token_hash', str(x.token_hash)));
    s.insert('activity_log', { id: newId(env, 'log'), waktu: now, user_id: str(u.id), user_nama: 'Editor Apps Script', aksi: 'reset_password', tabel: 'users', record_id: str(u.id), ringkasan: `Password owner ${str(u.username)} direset dari editor Apps Script`, alasan: '' });
  });
  return owners.map((u) => str(u.username));
}

/**
 * Buat (atau atur ulang password) akun superadmin pengembang dari editor Apps Script.
 * Akun ini terlihat di daftar User; owner bisa menonaktifkannya kapan saja.
 */
export function makeSuperadmin(s: Store, env: Env, username: string, password: string, nama: string) {
  const un = username.trim().toLowerCase();
  if (!/^[a-z0-9._-]{3,30}$/.test(un)) throw new Error('SUPERADMIN_USERNAME 3–30 karakter: huruf kecil, angka, titik, minus.');
  if (password.length < 6) throw new Error('Isi Script Property SUPERADMIN_PASSWORD minimal 6 karakter dulu.');
  const now = env.now().toISOString();
  const salt = env.uuid();
  const cur = s.all('users').find((u) => str(u.username).toLowerCase() === un);
  if (cur && cur.role !== 'superadmin') throw new Error(`Username ${un} sudah dipakai akun ${str(cur.role)}. Pakai username lain.`);
  const data = { username: un, nama, role: 'superadmin', salt, password_hash: hashPassword(password, salt), khusus_kantor: false, jam_login_dari: '', jam_login_sampai: '', aktif: true, harus_ganti_password: true, updated_at: now, updated_by: 'editor-apps-script' };
  const id = cur ? str(cur.id) : newId(env, 'usr');
  if (cur) { s.update('users', 'id', id, data); s.all('sessions').filter((x) => x.user_id === id).forEach((x) => s.remove('sessions', 'token_hash', str(x.token_hash))); }
  else s.insert('users', { id, ...data, email: '', created_at: now, created_by: 'editor-apps-script' });
  s.insert('activity_log', { id: newId(env, 'log'), waktu: now, user_id: id, user_nama: 'Editor Apps Script', aksi: cur ? 'reset_password' : 'tambah', tabel: 'users', record_id: id, ringkasan: `${cur ? 'Reset password' : 'Membuat'} akun superadmin ${un} dari editor Apps Script`, alasan: '' });
  return { username: un, baru: !cur };
}

/** Dipakai seed demo. */
export function _hashPasswordForSeed(password: string, salt: string) { return hashPassword(password, salt); }
export { newId as _newId, ext as _ext, permsFor as _permsFor };
