import { useQuery } from '@tanstack/react-query';
import { useLayoutEffect, useMemo, useRef, useState, type MouseEvent } from 'react';
import { rp } from '@/lib/format';
import { api } from '@/lib/api';

interface DailyRes { hari: Record<string, { omzet: number }>; today: string }
type Preset = '7' | '30' | 'bulan_ini' | 'bulan_lalu' | '90' | 'custom';

const pad = (n: number) => String(n).padStart(2, '0');
const ymd = (d: Date) => `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`;
const addDays = (s: string, n: number) => { const d = new Date(s + 'T00:00:00'); d.setDate(d.getDate() + n); return ymd(d); };
const BLN = ['Jan', 'Feb', 'Mar', 'Apr', 'Mei', 'Jun', 'Jul', 'Agu', 'Sep', 'Okt', 'Nov', 'Des'];
const tglShort = (s: string) => `${Number(s.slice(8, 10))} ${BLN[Number(s.slice(5, 7)) - 1]}`;
const jt = (n: number) => n >= 1e6 ? `Rp ${(n / 1e6).toLocaleString('id-ID', { maximumFractionDigits: 1 })} jt` : rp(n);
const niceCeil = (v: number) => { if (v <= 0) return 1; const p = Math.pow(10, Math.floor(Math.log10(v))); const f = v / p; return (f <= 1 ? 1 : f <= 2 ? 2 : f <= 5 ? 5 : 10) * p; };
const axis = (g: number) => g === 0 ? '0' : g >= 1e6 ? `${+(g / 1e6).toFixed(1)}jt` : `${Math.round(g / 1e3)}rb`;

const PRESETS: [Preset, string][] = [['7', '7 hari'], ['30', '30 hari'], ['bulan_ini', 'Bulan ini'], ['bulan_lalu', 'Bulan lalu'], ['90', '90 hari'], ['custom', 'Custom']];

/** Grafik garis pergerakan omzet (berdasarkan tanggal nota dibuat) dengan pemilih rentang. Data dari report.daily_year, jadi tanpa endpoint baru. */
export function OmzetTrenChart({ className = '' }: { className?: string }) {
  const today = ymd(new Date());
  const [preset, setPreset] = useState<Preset>('bulan_ini');
  const [cFrom, setCFrom] = useState(today.slice(0, 8) + '01');
  const [cTo, setCTo] = useState(today);

  const range = useMemo(() => {
    if (preset === '7') return { from: addDays(today, -6), to: today };
    if (preset === '30') return { from: addDays(today, -29), to: today };
    if (preset === '90') return { from: addDays(today, -89), to: today };
    if (preset === 'bulan_ini') return { from: today.slice(0, 8) + '01', to: today };
    if (preset === 'bulan_lalu') { const d = new Date(today + 'T00:00:00'); return { from: ymd(new Date(d.getFullYear(), d.getMonth() - 1, 1)), to: ymd(new Date(d.getFullYear(), d.getMonth(), 0)) }; }
    return cFrom <= cTo ? { from: cFrom, to: cTo } : { from: cTo, to: cFrom };
  }, [preset, cFrom, cTo, today]);

  const prev = useMemo(() => { const len = Math.round((+new Date(range.to) - +new Date(range.from)) / 864e5) + 1; return { from: addDays(range.from, -len), to: addDays(range.from, -1) }; }, [range]);
  const years = useMemo(() => [...new Set([prev.from.slice(0, 4), range.from.slice(0, 4), range.to.slice(0, 4)])].sort(), [prev, range]);
  const q = useQuery({
    queryKey: ['omzet_tren', years.join(',')],
    queryFn: async () => { const parts = await Promise.all(years.map((y) => api<DailyRes>('report.daily_year', { tahun: y }))); const hari: Record<string, { omzet: number }> = {}; parts.forEach((p) => Object.assign(hari, p.hari)); return { hari }; },
    staleTime: 60e3,
  });
  const hari = q.data?.hari;

  const series = useMemo(() => { if (!hari) return [] as { tanggal: string; omzet: number }[]; const out = []; for (let d = range.from; d <= range.to; d = addDays(d, 1)) out.push({ tanggal: d, omzet: Number(hari[d]?.omzet || 0) }); return out; }, [hari, range]);
  const prevTotal = useMemo(() => { if (!hari) return 0; let s = 0; for (let d = prev.from; d <= prev.to; d = addDays(d, 1)) s += Number(hari[d]?.omzet || 0); return s; }, [hari, prev]);
  const total = series.reduce((a, p) => a + p.omzet, 0);
  const avg = series.length ? total / series.length : 0;
  const best = series.reduce((a, p) => (p.omzet > a.omzet ? p : a), { tanggal: '', omzet: 0 });
  const delta = prevTotal > 0 ? Math.round(((total - prevTotal) / prevTotal) * 100) : null;

  const ref = useRef<HTMLDivElement>(null);
  const [w, setW] = useState(760);
  useLayoutEffect(() => { const el = ref.current; if (!el) return; const ro = new ResizeObserver((es) => setW(Math.max(320, es[0].contentRect.width))); ro.observe(el); return () => ro.disconnect(); }, []);

  const H = 240, PL = 52, PR = 14, PT = 16, PB = 26;
  const niceMax = niceCeil(Math.max(1, ...series.map((p) => p.omzet)));
  const n = series.length;
  const X = (i: number) => PL + (w - PL - PR) * (n <= 1 ? 0.5 : i / (n - 1));
  const Y = (v: number) => PT + (H - PT - PB) * (1 - v / niceMax);
  const by = Y(0);
  const UP = '#22c55e', DOWN = '#ef4444', FLAT = '#8a97a6';
  const colOf = (i: number) => i === 0 ? FLAT : series[i].omzet >= series[i - 1].omzet ? UP : DOWN;
  const grids = [0, niceMax / 2, niceMax];
  const nTick = Math.min(7, n); const tickIdx = n <= 1 ? [0] : Array.from({ length: nTick }, (_, k) => Math.round((k * (n - 1)) / (nTick - 1)));

  const [hi, setHi] = useState<number | null>(null);
  const onMove = (e: MouseEvent<SVGSVGElement>) => {
    const r = (e.currentTarget as SVGSVGElement).getBoundingClientRect();
    const x = (e.clientX - r.left) * (w / r.width);
    if (n <= 1) { setHi(0); return; }
    const i = Math.round(((x - PL) / (w - PL - PR)) * (n - 1));
    setHi(Math.max(0, Math.min(n - 1, i)));
  };

  return (
    <section className={`card p-4 ${className}`}>
      <div className="mb-1 flex flex-wrap items-start justify-between gap-2">
        <div>
          <h2 className="text-sm font-bold">Pergerakan Omzet</h2>
          <div className="text-[11px] text-muted">Berdasarkan tanggal nota dibuat</div>
        </div>
        <div className="flex flex-wrap items-center gap-1.5">
          {PRESETS.map(([k, l]) => (
            <button key={k} onClick={() => setPreset(k)} className={`rounded-full border px-3 py-1 text-xs font-semibold ${preset === k ? 'border-brand bg-brand text-white' : 'border-line bg-sunk text-muted hover:text-ink'}`}>{l}</button>
          ))}
          {preset === 'custom' && (
            <span className="flex items-center gap-1 rounded-full border border-line bg-sunk py-0.5 pl-2 pr-1 text-xs">
              <input type="date" className="input !w-auto !py-0.5 !text-xs" value={cFrom} max={cTo} onChange={(e) => setCFrom(e.target.value)} />
              <span className="text-muted">–</span>
              <input type="date" className="input !w-auto !py-0.5 !text-xs" value={cTo} min={cFrom} max={today} onChange={(e) => setCTo(e.target.value)} />
            </span>
          )}
        </div>
      </div>

      <div className="mb-1 flex flex-wrap items-center gap-x-3 gap-y-1 text-xs text-muted">
        <span className="font-bold" style={{ color: '#22c55e' }}>▲ naik</span>
        <span className="font-bold" style={{ color: '#ef4444' }}>▼ turun</span>
        <span className="text-muted">vs hari sebelumnya</span>
        <span>· total periode <b className="num text-ink">{rp(total)}</b></span>
        <span className="ml-auto hidden sm:block">Arahkan ke grafik untuk lihat angka</span>
      </div>

      <div ref={ref} className="relative">
        {q.isLoading ? <div className="h-[240px] animate-pulse rounded-lg bg-sunk" /> : !series.length ? <div className="flex h-[240px] items-center justify-center text-sm text-muted">Belum ada data pada rentang ini.</div> : (
          <svg width="100%" height={H} viewBox={`0 0 ${w} ${H}`} onMouseMove={onMove} onMouseLeave={() => setHi(null)} style={{ display: 'block', touchAction: 'none' }}>
            {grids.map((g, i) => <g key={i}><line x1={PL} y1={Y(g)} x2={w - PR} y2={Y(g)} stroke="#8a97a6" strokeOpacity="0.18" /><text x={PL - 8} y={Y(g) + 4} fill="#8a97a6" fontSize="11" textAnchor="end">{axis(g)}</text></g>)}
            {/* area + garis per segmen, warnanya ikut naik (hijau) / turun (merah) */}
            {series.map((p, i) => { if (i === 0) return null; const c = colOf(i); const x1 = X(i - 1), y1 = Y(series[i - 1].omzet), x2 = X(i), y2 = Y(p.omzet); return (
              <g key={i}>
                <path d={`M${x1.toFixed(1)} ${by.toFixed(1)} L${x1.toFixed(1)} ${y1.toFixed(1)} L${x2.toFixed(1)} ${y2.toFixed(1)} L${x2.toFixed(1)} ${by.toFixed(1)} Z`} fill={c} opacity="0.12" />
                <line x1={x1} y1={y1} x2={x2} y2={y2} stroke={c} strokeWidth="2.5" strokeLinecap="round" />
              </g>
            ); })}
            {/* penanda ▲/▼ per titik */}
            {n <= 40 && series.map((p, i) => { const cx = X(i), cy = Y(p.omzet); if (i === 0) return <circle key={i} cx={cx} cy={cy} r="3.2" fill={FLAT} stroke="#fff" strokeWidth="1" />; const up = p.omzet >= series[i - 1].omzet; const c = up ? UP : DOWN; const pts = up ? `${cx},${(cy - 5).toFixed(1)} ${(cx - 4.5).toFixed(1)},${(cy + 3).toFixed(1)} ${(cx + 4.5).toFixed(1)},${(cy + 3).toFixed(1)}` : `${cx},${(cy + 5).toFixed(1)} ${(cx - 4.5).toFixed(1)},${(cy - 3).toFixed(1)} ${(cx + 4.5).toFixed(1)},${(cy - 3).toFixed(1)}`; return <polygon key={i} points={pts} fill={c} stroke="#fff" strokeWidth="1" />; })}
            {tickIdx.map((i) => <text key={i} x={X(i)} y={H - 7} fill="#8a97a6" fontSize="11" textAnchor="middle">{n > 45 ? `${series[i].tanggal.slice(8, 10)}/${series[i].tanggal.slice(5, 7)}` : Number(series[i].tanggal.slice(8, 10))}</text>)}
            {hi != null && series[hi] && <>
              <line x1={X(hi)} y1={PT} x2={X(hi)} y2={H - PB} stroke={colOf(hi)} strokeOpacity="0.5" strokeDasharray="3 3" />
              <circle cx={X(hi)} cy={Y(series[hi].omzet)} r="5" fill={colOf(hi)} stroke="#fff" strokeWidth="2" />
            </>}
          </svg>
        )}
        {hi != null && series[hi] && (() => {
          const ch = hi > 0 ? series[hi].omzet - series[hi - 1].omzet : null;
          const pct = hi > 0 && series[hi - 1].omzet > 0 ? Math.round((ch! / series[hi - 1].omzet) * 100) : null;
          const up = (ch ?? 0) >= 0;
          return (
            <div className="pointer-events-none absolute z-10 -translate-x-1/2 rounded-lg border border-line bg-card px-2.5 py-1.5 text-xs shadow-lg" style={{ left: `${(X(hi) / w) * 100}%`, top: Y(series[hi].omzet) - 70 }}>
              <div className="font-semibold">{tglShort(series[hi].tanggal)}</div>
              <div className="num font-bold">{rp(series[hi].omzet)}</div>
              {ch != null && <div className="num" style={{ color: up ? '#22c55e' : '#ef4444' }}>{up ? '▲' : '▼'} {rp(Math.abs(ch))}{pct != null ? ` (${Math.abs(pct)}%)` : ''}</div>}
            </div>
          );
        })()}
      </div>

      <div className="mt-3 flex flex-wrap gap-x-6 gap-y-2 border-t border-line pt-3">
        <Kpi label="Total omzet" value={jt(total)} />
        <Kpi label="Rata-rata / hari" value={jt(avg)} />
        <Kpi label="Tertinggi" value={best.omzet ? jt(best.omzet) : '–'} sub={best.omzet ? tglShort(best.tanggal) : undefined} />
        <Kpi label="vs periode lalu" value={delta == null ? '–' : `${delta >= 0 ? '▲' : '▼'} ${Math.abs(delta)}%`} tone={delta == null ? '' : delta >= 0 ? 'text-ok' : 'text-bad'} />
      </div>
    </section>
  );
}

function Kpi({ label, value, sub, tone = '' }: { label: string; value: string; sub?: string; tone?: string }) {
  return (
    <div>
      <div className="text-[11px] font-bold uppercase tracking-wider text-muted">{label}</div>
      <div className={`num text-lg font-extrabold ${tone}`}>{value}{sub && <span className="ml-1 text-xs font-normal text-muted">({sub})</span>}</div>
    </div>
  );
}
