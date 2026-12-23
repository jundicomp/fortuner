import { useEffect, useRef, useState } from 'react';
import { Rocket } from 'lucide-react';
import { useSync } from '@/lib/offline';
import { checkUpdate, updateErrorText, type UpdateInfo } from '@/platform/updater';
import { isTauri } from '@/platform/desktop';

/** Gaya & animasi popup pembaruan (printer laser mencetak versi baru). Disuntik sekali saat dialog terbuka. */
const CSS = `
.fpu-ov{position:fixed;inset:0;z-index:60;display:flex;align-items:center;justify-content:center;padding:16px;background:rgba(5,8,13,.6)}
.fpu-card{width:100%;max-width:420px;background:#fff;color:#1a2230;border-radius:22px;box-shadow:0 30px 80px rgba(0,0,0,.5);overflow:hidden;text-align:center;animation:fpu-pop .32s cubic-bezier(.2,.9,.3,1.3) both}
@keyframes fpu-pop{0%{opacity:0;transform:translateY(16px) scale(.94)}100%{opacity:1;transform:none}}
.fpu-top{position:relative;padding:22px 24px 12px;background:radial-gradient(520px 220px at 50% -30%,#fff3ea,#ffffff)}
.fpu-cf{position:absolute;inset:0;pointer-events:none;overflow:hidden}
.fpu-cf i{position:absolute;width:9px;height:9px;border-radius:2px;opacity:.9;animation:fpu-fall 3.2s linear infinite}
@keyframes fpu-fall{0%{transform:translateY(-20px) rotate(0);opacity:0}10%{opacity:.95}100%{transform:translateY(250px) rotate(360deg);opacity:0}}
.fpu-scene{position:relative;width:200px;height:150px;margin:4px auto 0}
.fpu-feed{position:absolute;top:0;left:50%;transform:translateX(-50%);width:120px;height:40px;background:#fff;border:1px solid #e3e8ef;border-bottom:none;border-radius:6px 6px 0 0;overflow:hidden;z-index:1}
.fpu-feed .fl{height:5px;margin:7px 12px 0;background:#eef1f5;border-radius:3px}
.fpu-printer{position:absolute;top:34px;left:50%;transform:translateX(-50%);width:176px;height:66px;border-radius:14px;z-index:3;background:linear-gradient(#3a4760,#2b3444);box-shadow:0 10px 22px rgba(20,28,45,.4),inset 0 2px 0 rgba(255,255,255,.08)}
.fpu-printer .ridge{position:absolute;top:8px;left:14px;right:14px;height:6px;border-radius:4px;background:rgba(255,255,255,.06)}
.fpu-led{position:absolute;top:12px;right:16px;width:9px;height:9px;border-radius:50%;background:#19c37d;box-shadow:0 0 8px #19c37d;animation:fpu-blink 1s steps(1) infinite}
@keyframes fpu-blink{50%{opacity:.25;box-shadow:none}}
.fpu-blbl{position:absolute;top:26px;left:16px;font-size:9px;font-weight:800;letter-spacing:.1em;color:rgba(255,255,255,.55)}
.fpu-slot{position:absolute;bottom:12px;left:18px;right:18px;height:10px;border-radius:6px;background:#10151f;overflow:hidden;box-shadow:inset 0 2px 4px rgba(0,0,0,.6)}
.fpu-beam{position:absolute;top:0;bottom:0;width:26px;border-radius:6px;background:linear-gradient(90deg,transparent,rgba(255,60,60,.1),#ff3b3b,rgba(255,60,60,.1),transparent);box-shadow:0 0 12px 3px rgba(255,59,59,.65);animation:fpu-sweep 1.5s ease-in-out infinite}
.fpu-card.busy .fpu-beam{animation-duration:.7s}
@keyframes fpu-sweep{0%{left:-26px}50%{left:100%}100%{left:-26px}}
.fpu-outwrap{position:absolute;top:92px;left:50%;transform:translateX(-50%);width:118px;height:58px;overflow:hidden;z-index:2}
.fpu-page{position:absolute;top:0;left:0;right:0;background:#fff;border:1px solid #e3e8ef;border-top:none;border-radius:0 0 6px 6px;padding:8px 10px 10px;animation:fpu-emerge 4s ease-in-out infinite}
.fpu-card.busy .fpu-page{animation-duration:2s}
@keyframes fpu-emerge{0%{transform:translateY(-100%)}35%{transform:translateY(0)}85%{transform:translateY(0)}100%{transform:translateY(-100%)}}
.fpu-page .pl{height:4px;background:#e9edf3;border-radius:3px;margin-bottom:5px;opacity:0;animation:fpu-ink 4s ease-in-out infinite}
.fpu-card.busy .fpu-page .pl{animation-duration:2s}
.fpu-page .pl:nth-child(1){width:80%;animation-delay:.2s}
.fpu-page .pl:nth-child(2){width:95%;animation-delay:.5s}
.fpu-page .pl:nth-child(3){width:70%;animation-delay:.8s;background:#ffd9c4}
.fpu-page .pl:nth-child(4){width:88%;animation-delay:1.1s}
@keyframes fpu-ink{0%,10%{opacity:0}22%,80%{opacity:1}100%{opacity:1}}
.fpu-ribbon{display:inline-block;margin-top:10px;background:linear-gradient(90deg,#f1621f,#ff8a3d);color:#fff;font-weight:800;font-size:12px;letter-spacing:.06em;text-transform:uppercase;padding:5px 14px;border-radius:999px;box-shadow:0 6px 16px rgba(241,98,31,.35)}
.fpu-h2{font-size:21px;font-weight:800;margin:12px 0 4px}
.fpu-lead{font-size:13px;color:#6b7686;margin:0}
.fpu-vjump{display:inline-flex;align-items:center;gap:10px;margin-top:12px;font-weight:800}
.fpu-vjump .old{color:#aab3c0;font-size:14px;text-decoration:line-through}
.fpu-vjump .arrow{color:#f1621f}
.fpu-vjump .new{font-size:20px;color:#f1621f}
.fpu-body{padding:4px 22px 0}
.fpu-notes{text-align:left;background:#f7f9fc;border:1px solid #eef1f5;border-radius:14px;padding:12px 14px;margin-top:14px;max-height:160px;overflow:auto}
.fpu-notes .nt{font-size:11px;font-weight:800;letter-spacing:.05em;text-transform:uppercase;color:#6b7686;margin-bottom:6px}
.fpu-notes .nb{font-size:13px;color:#2b3444;white-space:pre-line}
.fpu-prog{margin-top:16px}
.fpu-prog .track{height:10px;background:#eef1f5;border-radius:999px;overflow:hidden}
.fpu-prog .fill{height:100%;background:linear-gradient(90deg,#f1621f,#ff8a3d);border-radius:999px;transition:width .3s}
.fpu-prog .fill.indet{width:35%;animation:fpu-indet 1.1s ease-in-out infinite}
@keyframes fpu-indet{0%{margin-left:-35%}100%{margin-left:100%}}
.fpu-prog .lbl{margin-top:7px;font-size:12px;color:#6b7686}
.fpu-warn{margin-top:14px;background:#fff6e6;color:#a9710a;border:1px solid #ffe4b3;border-radius:12px;padding:10px 12px;font-size:12.5px;font-weight:600;text-align:left}
.fpu-err{margin-top:12px;background:#fdecec;color:#c22;border:1px solid #f8d2d2;border-radius:12px;padding:9px 12px;font-size:12px;text-align:left}
.fpu-foot{padding:16px 22px 22px}
.fpu-big{width:100%;border:none;border-radius:14px;padding:14px;font-size:15px;font-weight:800;color:#fff;cursor:pointer;background:linear-gradient(90deg,#f1621f,#ff8a3d);box-shadow:0 12px 26px rgba(241,98,31,.4)}
.fpu-big:disabled{opacity:.6;cursor:default;box-shadow:none}
.fpu-later{display:block;width:100%;margin-top:10px;background:none;border:none;color:#6b7686;font-size:13px;font-weight:600;cursor:pointer}
.fpu-later:disabled{opacity:.4;cursor:default}
`;

/** Dialog pembaruan bergaya perayaan + animasi printer. Pembaruan ditahan selama masih ada data offline yang belum terkirim. */
export function UpdateDialog({ info, onClose }: { info: UpdateInfo; onClose: () => void }) {
  const s = useSync();
  const [pct, setPct] = useState<number | null | undefined>(undefined);
  const [err, setErr] = useState('');
  const pending = s.outbox.length;
  const busy = pct !== undefined;
  const go = async () => {
    setErr(''); setPct(null);
    try { await info.install(setPct); } catch (e) { setErr(updateErrorText(e)); setPct(undefined); }
  };
  return (
    <div className="fpu-ov" onClick={busy ? undefined : onClose}>
      <style>{CSS}</style>
      <div className={`fpu-card${busy ? ' busy' : ''}`} onClick={(e) => e.stopPropagation()}>
        <div className="fpu-top">
          <div className="fpu-cf">
            <i style={{ left: '8%', background: '#7c5cff' }} />
            <i style={{ left: '22%', background: '#2ea7ff', borderRadius: '50%', animationDelay: '.6s' }} />
            <i style={{ left: '40%', background: '#19c37d', animationDelay: '1.1s' }} />
            <i style={{ left: '62%', background: '#ffc531', borderRadius: '50%', animationDelay: '.3s' }} />
            <i style={{ left: '78%', background: '#ff5fa2', animationDelay: '1.5s' }} />
            <i style={{ left: '90%', background: '#f1621f', animationDelay: '.9s' }} />
            <i style={{ left: '15%', background: '#ffc531', borderRadius: '50%', animationDelay: '1.9s' }} />
            <i style={{ left: '52%', background: '#7c5cff', animationDelay: '2.3s' }} />
          </div>
          <div className="fpu-scene">
            <div className="fpu-feed"><div className="fl" /><div className="fl" style={{ width: '70%' }} /></div>
            <div className="fpu-printer"><div className="ridge" /><div className="fpu-blbl">FORTUNER</div><div className="fpu-led" /><div className="fpu-slot"><div className="fpu-beam" /></div></div>
            <div className="fpu-outwrap"><div className="fpu-page"><div className="pl" /><div className="pl" /><div className="pl" /><div className="pl" /></div></div>
          </div>
          <div className="fpu-ribbon">✨ Versi baru tersedia</div>
          <div className="fpu-h2">Hore! Fortuner naik level 🎉</div>
          <p className="fpu-lead">{busy ? 'Sedang mencetak versi baru…' : 'Pembaruan aplikasi siap dipasang di PC ini.'}</p>
          <div className="fpu-vjump"><span className="old">v{info.current}</span><span className="arrow">→</span><span className="new">v{info.version}</span></div>
        </div>
        <div className="fpu-body">
          {busy ? (
            <div className="fpu-prog">
              <div className="track"><div className={`fill${pct == null ? ' indet' : ''}`} style={pct != null ? { width: `${pct}%` } : undefined} /></div>
              <div className="lbl">{pct == null ? 'Menyiapkan…' : `Mencetak ${pct}%`} · aplikasi akan terbuka ulang sendiri</div>
            </div>
          ) : info.notes ? (
            <div className="fpu-notes"><div className="nt">🎁 Yang baru di versi ini</div><div className="nb">{info.notes}</div></div>
          ) : null}
          {pending > 0 && !busy && <div id="update-blocked" className="fpu-warn">⚠ Menunggu {pending} data offline terkirim dulu. Klik “Sinkron sekarang” di header, lalu coba lagi.</div>}
          {err && <div className="fpu-err">{err}</div>}
        </div>
        <div className="fpu-foot">
          <button id="update-install" className="fpu-big" disabled={busy || pending > 0} onClick={go}>{busy ? 'Sedang mencetak…' : '🚀 Perbarui & buka ulang'}</button>
          <button className="fpu-later" disabled={busy} onClick={onClose}>Nanti saja</button>
        </div>
      </div>
    </div>
  );
}

/** Cek otomatis di aplikasi desktop asli: 15 detik setelah dibuka, lalu tiap 6 jam. Popup muncul sendiri saat ada versi baru; kalau ditunda, mengecil jadi pill di header. */
export function UpdateNotifier() {
  const [info, setInfo] = useState<UpdateInfo | null>(null);
  const [open, setOpen] = useState(false);
  const snoozed = useRef(false);
  useEffect(() => {
    if (!isTauri) return;
    const run = () => checkUpdate().then((u) => { setInfo(u); if (u && !snoozed.current) setOpen(true); }).catch(() => { /* offline / belum dikonfigurasi: diam saja */ });
    const t = setTimeout(run, 15e3);
    const i = setInterval(run, 6 * 3600e3);
    return () => { clearTimeout(t); clearInterval(i); };
  }, []);
  if (!info) return null;
  const close = () => { snoozed.current = true; setOpen(false); };
  return (
    <>
      <button className="pill pill-brand cursor-pointer py-1" onClick={() => setOpen(true)} title="Ada versi baru aplikasi"><Rocket size={13} />Versi {info.version}</button>
      {open && <UpdateDialog info={info} onClose={close} />}
    </>
  );
}
