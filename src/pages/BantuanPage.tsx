import { useMemo, useState, type ReactNode } from 'react';
import { Link } from 'react-router-dom';
import { ArrowRight, BookOpen, HelpCircle, Search, X } from 'lucide-react';
import { PageHeader } from '@/components/ui/Field';
import { useAuth } from '@/auth/AuthContext';
import { MENU } from '@/layout/menu';
import { OPS } from '@/lib/modules';
import { isDesktop } from '@/platform/desktop';
import { HOWTO, KATEGORI, MENU_DESC, MENU_KATA, type HelpEntry } from '@/lib/bantuan';

/** Sorot kemunculan pertama kata kunci pada teks. */
function hl(text: string, term: string): ReactNode {
  if (!term) return text;
  const i = text.toLowerCase().indexOf(term);
  if (i < 0) return text;
  return <>{text.slice(0, i)}<mark className="rounded-sm bg-warn/30 px-0.5 text-ink">{text.slice(i, i + term.length)}</mark>{text.slice(i + term.length)}</>;
}

/** Pusat Bantuan: panduan seluruh fitur, dicari per kata kunci, disaring sesuai hak akses. */
export function BantuanPage() {
  const { can, user } = useAuth();
  const [q, setQ] = useState('');
  const [cat, setCat] = useState('');

  const role = user?.role;
  const seeAll = role === 'owner' || role === 'superadmin' || role === 'admin';
  const isOwner = role === 'owner' || role === 'superadmin';

  // ikhtisar tiap menu (judul + deskripsi + tombol buka)
  const overview = useMemo<HelpEntry[]>(() => MENU.flatMap((g) => g.items
    .filter((i) => !i.desktop || isDesktop())
    .map((i) => ({ id: 'nav' + i.path, judul: i.label, isi: i.desc || MENU_DESC[i.path] || 'Buka menu ini untuk detailnya.', kategori: g.label, menu: i.label, to: i.path, perm: i.perm, owner: i.owner, kataKunci: MENU_KATA[i.path] }))), []);

  const all = useMemo(() => [...HOWTO, ...overview], [overview]);

  const canAccess = (e: HelpEntry) => {
    if (e.owner && !isOwner) return false;
    if (seeAll) return true;
    const perms = Array.isArray(e.perm) ? e.perm : e.perm ? [e.perm] : [];
    if (!perms.length) return true;
    return perms.some((p) => OPS.some((op) => can(p, op)));
  };

  const term = q.trim().toLowerCase();
  const match = (e: HelpEntry) => {
    if (!term) return true;
    return [e.judul, e.isi, e.menu || '', ...(e.langkah || []), ...(e.kataKunci || [])].join(' ').toLowerCase().includes(term);
  };

  const availCats = KATEGORI.filter((k) => all.some((e) => e.kategori === k && canAccess(e)));
  const groups = KATEGORI.map((k) => ({ k, items: all.filter((e) => e.kategori === k && canAccess(e) && match(e) && (!cat || e.kategori === k)) }))
    .filter((g) => g.items.length && (!cat || g.k === cat));
  const totalShown = groups.reduce((n, g) => n + g.items.length, 0);

  const catIcon = useMemo(() => {
    const m: Record<string, typeof HelpCircle> = { 'Cara pakai': BookOpen };
    MENU.forEach((g) => { if (g.icon) m[g.label] = g.icon; });
    return m;
  }, []);

  return (
    <>
      <PageHeader title="Pusat Bantuan" desc="Panduan fitur Fortuner POS. Ketik kata kunci — nama menu, istilah, atau yang mau kamu kerjakan — penjelasannya langsung muncul. Isi menyesuaikan hak aksesmu." />

      <div className="relative my-4">
        <Search size={18} className="pointer-events-none absolute left-4 top-1/2 -translate-y-1/2 text-muted" />
        <input autoFocus className="input w-full rounded-2xl border-brand/50 py-3.5 pl-12 text-base" placeholder="Cari: bikin nota, terima pembayaran, batalkan, barang diambil, reject, stok, hak akses…" value={q} onChange={(e) => setQ(e.target.value)} />
        {q && <button className="absolute right-3 top-1/2 -translate-y-1/2 rounded-md p-1 text-muted hover:bg-sunk" onClick={() => setQ('')} aria-label="Hapus pencarian"><X size={16} /></button>}
      </div>

      <div className="mb-5 flex flex-wrap gap-2">
        <button className={`chip ${!cat ? 'border-ink bg-ink text-canvas' : 'hover:border-muted'}`} onClick={() => setCat('')}>Semua</button>
        {availCats.map((k) => <button key={k} className={`chip ${cat === k ? 'border-ink bg-ink text-canvas' : 'hover:border-muted'}`} onClick={() => setCat(k)}>{k}</button>)}
      </div>

      {!groups.length ? (
        <div className="card p-10 text-center text-sm text-muted">
          {term ? <>Tidak ada bantuan yang cocok dengan “{q}”.</> : 'Belum ada bantuan untuk ditampilkan.'}
        </div>
      ) : (
        <>
          {term && <div className="mb-3 text-sm text-muted">{totalShown} hasil untuk “<b className="text-ink">{q}</b>”</div>}
          <div className="flex flex-col gap-7">
            {groups.map(({ k, items }) => {
              const Ic = catIcon[k] || HelpCircle;
              return (
                <section key={k}>
                  <div className="mb-3 flex items-center gap-2.5">
                    <span className="flex h-8 w-8 items-center justify-center rounded-lg bg-brand/15 text-brand"><Ic size={17} /></span>
                    <h2 className="text-[15px] font-extrabold">{k}</h2>
                    <span className="text-xs font-semibold text-muted">· {items.length} topik</span>
                  </div>
                  <div className="grid gap-3 md:grid-cols-2">
                    {items.map((e) => (
                      <div key={e.id} className="card flex flex-col p-4">
                        <h3 className="font-bold">{hl(e.judul, term)}</h3>
                        <p className="mt-1.5 text-[13px] leading-relaxed text-muted">{hl(e.isi, term)}</p>
                        {e.langkah && (
                          <ol className="mt-2 list-decimal space-y-1 pl-5 text-[13px] leading-relaxed text-muted marker:font-bold marker:text-brand">
                            {e.langkah.map((s, idx) => <li key={idx}>{s}</li>)}
                          </ol>
                        )}
                        {e.to && (
                          <div className="mt-auto pt-3">
                            <Link to={e.to} className="inline-flex items-center gap-1.5 rounded-lg bg-brand/12 px-2.5 py-1.5 text-xs font-bold text-brand hover:bg-brand/20">Buka: {e.menu} <ArrowRight size={13} /></Link>
                          </div>
                        )}
                      </div>
                    ))}
                  </div>
                </section>
              );
            })}
          </div>
        </>
      )}
    </>
  );
}
