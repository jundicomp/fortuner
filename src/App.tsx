import { HashRouter, MemoryRouter, Navigate, Route, Routes } from 'react-router-dom';
import { useAuth } from '@/auth/AuthContext';
import { AppLayout } from '@/layout/AppLayout';
import { ALL_ITEMS } from '@/layout/menu';
import { LoginPage } from '@/pages/Login';
import { Dashboard } from '@/pages/Dashboard';
import { NotifikasiPage } from '@/pages/NotifikasiPage';
import { Forbidden, Placeholder } from '@/pages/Placeholder';
import { ProductsPage } from '@/pages/master/ProductsPage';
import { CustomersPage, MachinesPage, PaymentMethodsPage, SuppliersPage } from '@/pages/master/SimpleMasters';
import { UsersPage } from '@/pages/settings/UsersPage';
import { RolesPage } from '@/pages/settings/RolesPage';
import { DevicesPage } from '@/pages/settings/DevicesPage';
import { GeneralPage } from '@/pages/settings/GeneralPage';
import { NotaPage } from '@/pages/settings/NotaPage';
import { LogPage } from '@/pages/settings/LogPage';
import { MaintenancePage } from '@/pages/settings/MaintenancePage';
import { KasirPage } from '@/pages/kasir/KasirPage';
import { FoPage } from '@/pages/fo/FoPage';
import { InputMassalPage } from '@/pages/fo/InputMassalPage';
import { OrderPage } from '@/pages/order/OrderPage';
import { PiutangPage } from '@/pages/piutang/PiutangPage';
import { ProduksiPage } from '@/pages/produksi/ProduksiPage';
import { MesinPage } from '@/pages/mesin/MesinPage';
import { RejectPage } from '@/pages/mesin/RejectPage';
import { RejectReportPage } from '@/pages/mesin/RejectReportPage';
import { KasPage } from '@/pages/kas/KasPage';
import { PengeluaranPage } from '@/pages/keuangan/PengeluaranPage';
import { KasLainPage } from '@/pages/keuangan/KasLainPage';
import { HutangPage } from '@/pages/keuangan/HutangPage';
import { PindahDanaPage } from '@/pages/keuangan/PindahDanaPage';
import { RiwayatPage } from '@/pages/keuangan/RiwayatPage';
import { TitipPage } from '@/pages/keuangan/TitipPage';
import { LaporanPage } from '@/pages/laporan/LaporanPage';
import { PrinterPage } from '@/pages/desktop/PrinterPage';
import { AboutPage } from '@/pages/AboutPage';
import { BantuanPage } from '@/pages/BantuanPage';
import { StokPage } from '@/pages/stok/StokPage';
import { PembelianPage } from '@/pages/stok/PembelianPage';
import { LabaRugiPage } from '@/pages/laporan/LabaRugiPage';
import { AnalitikPage } from '@/pages/laporan/AnalitikPage';
import { KinerjaTeamPage } from '@/pages/laporan/KinerjaTeamPage';
import { OmzetHarianPage } from '@/pages/laporan/OmzetHarianPage';
import { PembatalanPage } from '@/pages/laporan/PembatalanPage';
import { DepositPage } from '@/pages/keuangan/DepositPage';
import { BukuBesarPage } from '@/pages/laporan/BukuBesarPage';
import { MarginPage } from '@/pages/laporan/MarginPage';
import { isDesktop } from '@/platform/desktop';
import { IS_DEMO, demoOk } from '@/lib/api';
import { ServerSetupScreen } from '@/pages/desktop/ServerSetupScreen';
import type { ReactElement } from 'react';

const PAGES: Record<string, () => ReactElement | null> = {
  '/': Dashboard,
  '/notifikasi': NotifikasiPage,
  '/fo': FoPage,
  '/fo/massal': InputMassalPage,
  '/kasir': KasirPage,
  '/order': OrderPage,
  '/piutang': PiutangPage,
  '/produksi': ProduksiPage,
  '/mesin': MesinPage,
  '/mesin/reject': RejectPage,
  '/laporan/reject': RejectReportPage,
  '/kas': KasPage,
  '/pengeluaran': PengeluaranPage,
  '/kas-lain': KasLainPage,
  '/hutang': HutangPage,
  '/pindah-dana': PindahDanaPage,
  '/riwayat': RiwayatPage,
  '/titip': TitipPage,
  '/laporan': LaporanPage,
  '/laporan/kinerja-team': KinerjaTeamPage,
  '/laporan/laba-rugi': LabaRugiPage,
  '/laporan/omzet-harian': OmzetHarianPage,
  '/laporan/pembatalan': PembatalanPage,
  '/deposit': DepositPage,
  '/laporan/analitik': AnalitikPage,
  '/laporan/buku-besar': BukuBesarPage,
  '/laporan/margin': MarginPage,
  '/stok': StokPage,
  '/pembelian': PembelianPage,
  '/master/produk': ProductsPage,
  '/master/konsumen': CustomersPage,
  '/master/supplier': SuppliersPage,
  '/master/mesin': MachinesPage,
  '/master/metode-bayar': PaymentMethodsPage,
  '/pengaturan/user': UsersPage,
  '/pengaturan/hak-akses': RolesPage,
  '/pengaturan/perangkat': DevicesPage,
  '/pengaturan/umum': GeneralPage,
  '/pengaturan/nota': NotaPage,
  '/pengaturan/log': LogPage,
  '/pengaturan/perbaikan': MaintenancePage,
  '/pengaturan/printer': PrinterPage,
  '/pengaturan/tentang': AboutPage,
  '/bantuan': BantuanPage,
};

function Guard({ perm, owner, children }: { perm: string; owner?: boolean; children: ReactElement }) {
  const { can, user } = useAuth();
  return can(perm) && (!owner || user?.role === 'owner' || user?.role === 'superadmin') ? children : <Forbidden />;
}

export default function App() {
  const { user, ready } = useAuth();
  // Aplikasi PC yang belum tersambung ke server: tampilkan HANYA layar setup alamat server (sekali saja).
  if (isDesktop() && IS_DEMO && !demoOk.get()) return <ServerSetupScreen />;
  if (!ready) return <div className="flex h-full items-center justify-center text-sm text-muted">Memuat…</div>;
  // HashRouter: URL jadi /#/master/produk sehingga tidak 404 di hosting statis.
  // Build demo satu-file memakai MemoryRouter supaya bisa jalan di halaman pratinjau yang membatasi perubahan URL.
  const Router = import.meta.env.MODE === 'demo' ? MemoryRouter : HashRouter;
  return (
    <Router>
      {!user ? (
        <Routes><Route path="*" element={<LoginPage />} /></Routes>
      ) : (
        <Routes>
          <Route element={<AppLayout />}>
            {ALL_ITEMS.filter((i) => !i.desktop || isDesktop()).map((i) => {
              const Page = PAGES[i.path];
              return <Route key={i.path} path={i.path} element={<Guard perm={i.perm} owner={i.owner}>{Page ? <Page /> : <Placeholder item={i} />}</Guard>} />;
            })}
            <Route path="*" element={<Navigate to="/" replace />} />
          </Route>
        </Routes>
      )}
    </Router>
  );
}
