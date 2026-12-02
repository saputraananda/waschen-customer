import React, { useState, useEffect, useCallback, useMemo, useRef } from 'react';
import { useNavigate, useSearchParams } from 'react-router-dom';
import axios from 'axios';
import { ArrowLeft, Camera, ChevronDown, ChevronLeft, ChevronRight, ImageOff, Loader2, Scale, Shirt, Tag, X, Check } from 'lucide-react';
import Toast from '../components/Toast.jsx';
import NotaScanner, { extractOrderNo } from '../components/NotaScanner.jsx';
import waschenLogoWhite from '../assets/images/waschen_white.png';
import mascotWink from '../assets/images/maskot-sm.webp';
import mascotHappy from '../assets/images/maskot_happy-sm.webp';
import {
  buildItemTimeline,
  buildJourneySteps,
  customerLabel,
  getStepIndex,
  normalizeStatus,
  statusPercent,
} from '../utils/trackingStatus.js';
import { formatWibDateTime } from '../utils/wib.js';

/*
 * Halaman lacak cucian (publik, butuh nomor nota + kode akses).
 * Konsep visual dari dunia laundry & brand Waschen sendiri:
 *  - status = TIKET cucian maroon dengan sobekan perforasi + maskot berang-berang Waschen
 *  - catatan item = LABEL cucian (kertas krem, lubang tali)
 *  - rincian nota = STRUK kertas bergerigi dengan cap LUNAS / BELUM LUNAS
 * Palet dari maskot: maroon brand, emas (kancing), krem hangat.
 */

const PAGE_BG = '#f5efe8';

/**
 * Teks "PERHATIAN" yang dicetak di nota pelanggan POS.
 * Salinan dari my-waschen-new/src/utils/printerSettings.js (PERHATIAN_ITEMS) — ubah keduanya bersamaan.
 */
const PERHATIAN_ITEMS = [
  'Pengambilan barang harap disertai nota',
  'Barang tidak diambil >1 bulan: biaya penyimpanan Rp1.000/hari',
  'Barang tidak diambil >2 bulan jika hilang/rusak diluar tanggung jawab kami',
  'Barang hilang/rusak karena proses pengerjaan diganti maksimal 10x biaya cuci, Rp300.000',
  'Klaim luntur tidak dipisah diluar tanggungan',
  'Hak klaim berlaku 2 jam setelah barang diambil',
  'Kami tidak bertanggung jawab atas kerusakan karena force majeure seperti bencana alam dll.',
  'Setiap konsumen dianggap setuju dengan isi perhitungan tersebut diatas',
];

/** Warna per status: garis kiri kartu, pill, dan segmen progres. */
const STATUS_TONE = {
  Antrean: { rail: 'bg-[#b0477f]', pill: 'bg-[#fbe4f0] text-[#8a2560]' },
  Pencucian: { rail: 'bg-[#5f1340]', pill: 'bg-[#f6e6ee] text-[#5f1340]' },
  Penyetrikaan: { rail: 'bg-[#5f1340]', pill: 'bg-[#f6e6ee] text-[#5f1340]' },
  Pengemasan: { rail: 'bg-[#5f1340]', pill: 'bg-[#f6e6ee] text-[#5f1340]' },
  'Siap Diambil': { rail: 'bg-[#d6a24a]', pill: 'bg-[#fbefd6] text-[#94641a]' },
  'Siap Diantar': { rail: 'bg-[#d6a24a]', pill: 'bg-[#fbefd6] text-[#94641a]' },
  'Sedang Diantar': { rail: 'bg-[#2f7fa6]', pill: 'bg-[#e3f0f6] text-[#1f5f80]' },
  Selesai: { rail: 'bg-[#3f8f5e]', pill: 'bg-[#e4f2e9] text-[#2c6e45]' },
  Dibatalkan: { rail: 'bg-[#c25555]', pill: 'bg-[#f9e4e4] text-[#9e3434]' },
};
const toneOf = (status) => STATUS_TONE[status] || STATUS_TONE.Antrean;

/** "24 Nov 2026, 15.38" */
const formatDate = (value) => formatWibDateTime(value, { month: 'short' }) || '—';
/** "24 Nov, 15.38" */
const formatShort = (value) => formatWibDateTime(value, { year: undefined, month: 'short' }) || '';
const formatDay = (value) =>
  formatWibDateTime(value, { month: 'short', hour: undefined, minute: undefined }) || '—';
/** Nama hari (WIB), mis. "Jumat". */
const formatWeekday = (value) => {
  const d = value ? new Date(value) : null;
  if (!d || Number.isNaN(d.getTime())) return '';
  return d.toLocaleDateString('id-ID', { timeZone: 'Asia/Jakarta', weekday: 'long' });
};
const formatRp = (n) => `Rp ${Number(n || 0).toLocaleString('id-ID')}`;

const formatQty = (qty, unit) => {
  const n = Number(qty);
  if (Number.isNaN(n)) return `${qty ?? '—'} ${unit || ''}`.trim();
  const pretty = Number.isInteger(n) ? String(n) : n.toFixed(2).replace(/\.?0+$/, '');
  return `${pretty} ${unit || ''}`.trim();
};

/**
 * Rincian harga nota (sama dengan nota POS): subtotal → biaya express → promo → total.
 * speed_id 2 = Express; speed_surcharge nota lama sering tersimpan 0 → diturunkan dari total.
 */
function getOrderPricing(o) {
  if (!o) return null;
  const grand = Math.max(0, Number(o.grand_total) || 0);
  const discount = Math.max(0, Number(o.discount_amount) || 0);
  const isExpress = Number(o.speed_id) === 2
    || Number(o.speed_surcharge) > 0
    || /express|kilat/i.test(String(o.speed_name || ''));
  let surcharge = Math.max(0, Number(o.speed_surcharge) || 0);
  let subtotal = Math.max(0, Number(o.subtotal) || 0);
  // Phase 20: parfum per item (+) & Kemasan Go-Green (−) ikut grand_total
  const parfumeTotal = Math.max(0, Number(o.parfume_total) || 0);
  const goGreenTotal = Math.max(0, Number(o.go_green_total) || 0);
  const extrasNet = parfumeTotal - goGreenTotal;
  if (!surcharge && isExpress && subtotal > 0) {
    const derived = grand + discount - extrasNet - subtotal;
    if (derived > 1) surcharge = derived;
  }
  if (!subtotal) subtotal = Math.max(0, grand + discount - extrasNet - surcharge);
  // discount_amount = promo manual + promo member; discount_notes = "Manual + Member" (member paling akhir)
  const memberDiscount = Math.min(discount, Math.max(0, Number(o.member_discount_amount) || 0));
  const manualDiscount = discount - memberDiscount;
  const names = String(o.discount_notes || '')
    .split(' + ')
    .map((n) => n.trim())
    .filter((n) => n && !/^(none|tanpa promo|-)$/i.test(n));
  const memberPromoName = memberDiscount > 0 ? names.pop() || '' : '';
  const promoName = manualDiscount > 0 ? names.join(' + ') || 'Diskon' : '';
  const original = subtotal + surcharge + extrasNet;
  return {
    subtotal,
    surcharge,
    parfumeTotal,
    goGreenTotal,
    discount,
    manualDiscount,
    memberDiscount,
    grand,
    original,
    savePct: original > 0 ? Math.round((discount / original) * 100) : 0,
    promoName,
    memberPromoName,
    memberPromoLabel: memberDiscount > 0
      ? (/^promo member\b/i.test(memberPromoName) ? memberPromoName : `Promo Member ${memberPromoName}`.trim())
      : '',
    // Total hemat pelanggan = semua promo + Kemasan Go-Green
    saved: discount + goGreenTotal,
    isExpress: isExpress || surcharge > 0,
    showBreakdown: discount > 0 || surcharge > 0 || parfumeTotal > 0 || goGreenTotal > 0,
  };
}

/* ───────────────────────────── elemen tiket & struk ───────────────────────────── */

/** Sobekan perforasi tiket: dua lekukan setengah lingkaran di tepi + garis putus-putus. */
function Perforation({ lineClass = 'border-[#5f1340]/15' }) {
  return (
    <div className="relative h-0" aria-hidden="true">
      <span className="absolute -left-3 -top-3 h-6 w-6 rounded-full" style={{ background: PAGE_BG }} />
      <span className="absolute -right-3 -top-3 h-6 w-6 rounded-full" style={{ background: PAGE_BG }} />
      <div className={`mx-6 border-t-2 border-dashed ${lineClass}`} />
    </div>
  );
}

/** Tepi bawah struk yang bergerigi. */
function ReceiptEdge() {
  return (
    <div
      aria-hidden="true"
      className="h-3 w-full"
      style={{ background: `radial-gradient(circle at 8px 12px, ${PAGE_BG} 7px, #ffffff 7.5px) 0 0 / 16px 12px repeat-x` }}
    />
  );
}

/** Cap pembayaran di struk. */
function Stamp({ label }) {
  const paid = label === 'Lunas';
  return (
    <span
      className={`inline-block -rotate-6 rounded-md border-2 px-2 py-0.5 text-[11px] font-extrabold uppercase tracking-wide ${
        paid ? 'border-[#3f8f5e] text-[#3f8f5e]' : 'border-[#c0841f] text-[#c0841f]'
      }`}
    >
      {label}
    </span>
  );
}

/** Daftar item di satu langkah (popover dari angka di stepper). */
function StepItemsPopover({ step, items, align = 'center' }) {
  const pos = align === 'left' ? 'left-0' : align === 'right' ? 'right-0' : 'left-1/2 -translate-x-1/2';
  return (
    <div
      role="dialog"
      className={`absolute top-full z-40 mt-2 w-60 rounded-xl bg-white p-3 text-left text-[#2a1d23] shadow-[0_18px_40px_-12px_rgba(42,4,25,0.55)] ring-1 ring-[#ebe1d8] ${pos}`}
    >
      <p className="text-[11px] font-bold uppercase tracking-wider text-[#94641a]">
        {step.label} · {items.length} item
      </p>
      <ul className="mt-2 max-h-56 space-y-1.5 overflow-y-auto">
        {items.map((it) => (
          <li key={it.id} className="flex items-baseline justify-between gap-3 text-sm">
            <span className="min-w-0 break-words font-medium leading-snug">
              {it.service_name}
              {Number(it.is_cleanox) === 1 && <span className="ml-1 text-[10px] font-bold text-cyan-700">· Cleanox</span>}
            </span>
            <span className="shrink-0 text-xs tabular-nums text-[#8a7d75]">{formatQty(it.qty, it.unit)}</span>
          </li>
        ))}
      </ul>
    </div>
  );
}

/**
 * Perjalanan cucian di dalam tiket (latar maroon). Hanya tampil di layar ≥ sm.
 * groups[i] = item yang SEDANG di langkah i. Nota bisa campuran (mis. 3 item dikemas,
 * 2 masih disetrika): garis emas penuh = item paling lambat (status nota), garis emas tipis
 * = sampai item paling maju, angka di atas titik = jumlah item (hover / klik → daftar item).
 */
function Stepper({ steps, overallStatus, groups = [] }) {
  const [openIdx, setOpenIdx] = useState(null);
  const rootRef = useRef(null);
  const counts = steps.map((_, i) => groups[i]?.length || 0);
  const activeIdx = Math.max(0, getStepIndex(steps, overallStatus));
  const occupied = counts.map((c, i) => (c > 0 ? i : -1)).filter((i) => i >= 0);
  const leadIdx = occupied.length ? Math.max(activeIdx, ...occupied) : activeIdx;
  const mixed = occupied.length > 1;
  const span = Math.max(1, steps.length - 1);
  const inset = `${50 / Math.max(1, steps.length)}%`;
  const last = steps.length - 1;

  // Tutup popover saat klik di luar / tekan Esc
  useEffect(() => {
    if (openIdx == null) return undefined;
    const onDown = (e) => { if (!rootRef.current?.contains(e.target)) setOpenIdx(null); };
    const onKey = (e) => { if (e.key === 'Escape') setOpenIdx(null); };
    document.addEventListener('pointerdown', onDown);
    document.addEventListener('keydown', onKey);
    return () => {
      document.removeEventListener('pointerdown', onDown);
      document.removeEventListener('keydown', onKey);
    };
  }, [openIdx]);

  const toggle = (i) => setOpenIdx((cur) => (cur === i ? null : i));

  return (
    <div ref={rootRef}>
      <div className={`relative flex ${mixed ? 'pt-7' : ''}`}>
        <div
          className={`absolute h-0.5 rounded-full bg-white/20 ${mixed ? 'top-[33px]' : 'top-[5px]'}`}
          style={{ left: inset, right: inset }}
        >
          {/* sampai item paling maju */}
          <div
            className="absolute inset-y-0 left-0 rounded-full bg-[#e3b65c]/45 transition-all duration-500"
            style={{ width: `${(leadIdx / span) * 100}%` }}
          />
          {/* sampai item paling lambat (status nota) */}
          <div
            className="absolute inset-y-0 left-0 rounded-full bg-[#e3b65c] transition-all duration-500"
            style={{ width: `${(activeIdx / span) * 100}%` }}
          />
        </div>
        {steps.map((st, i) => {
          const n = counts[i];
          const done = i < activeIdx && n === 0;
          const active = i === activeIdx;
          const ahead = n > 0 && i > activeIdx;
          const align = i === 0 ? 'left' : i === last ? 'right' : 'center';
          return (
            <div key={st.name} className="group/step relative flex min-w-0 flex-1 flex-col items-center">
              {mixed && n > 0 && (
                <div className="absolute -top-7 flex justify-center">
                  <button
                    type="button"
                    onClick={() => toggle(i)}
                    aria-expanded={openIdx === i}
                    aria-label={`${n} item di tahap ${st.label}`}
                    className={`grid h-6 min-w-6 cursor-pointer place-items-center rounded-full px-1.5 text-xs font-extrabold tabular-nums shadow-sm transition-transform hover:scale-110 ${
                      active ? 'bg-[#fbf4e6] text-[#5f1340]' : 'bg-[#e3b65c] text-[#5f1340]'
                    } ${openIdx === i ? 'scale-110 ring-2 ring-white/70' : ''}`}
                  >
                    {n}
                  </button>
                </div>
              )}
              <span
                className={`h-3 w-3 rounded-full ${
                  active
                    ? 'bg-[#fbf4e6] ring-[3px] ring-[#e3b65c]'
                    : ahead
                      ? 'bg-[#e3b65c] ring-[3px] ring-[#e3b65c]/35'
                      : done
                        ? 'bg-[#e3b65c]'
                        : 'border-2 border-white/30 bg-[#5f1340]'
                }`}
              />
              <span
                className={`mt-2.5 hidden text-center text-xs leading-tight sm:block ${
                  active || ahead ? 'font-semibold text-[#fbf4e6]' : done ? 'text-[#fbf4e6]/75' : 'text-[#fbf4e6]/40'
                }`}
              >
                {st.label}
              </span>
              {/* Desktop: muncul saat angka di-hover (klik = tetap terbuka) */}
              {mixed && n > 0 && (
                <div className={openIdx === i ? 'block' : 'hidden group-hover/step:block'}>
                  <StepItemsPopover step={st} items={groups[i]} align={align} />
                </div>
              )}
            </div>
          );
        })}
      </div>
    </div>
  );
}

function Fact({ label, value, sub, compact = false }) {
  return (
    <div className="min-w-0 px-2 text-center">
      <dt className="text-xs text-[#8a6f5a]">{label}</dt>
      <dd className={`mt-0.5 truncate font-extrabold tabular-nums text-[#5f1340] sm:text-xl ${compact ? 'text-base' : 'text-lg'}`}>{value}</dd>
      {sub ? <dd className="text-xs tabular-nums text-[#8a6f5a]">{sub}</dd> : null}
    </div>
  );
}

/** Thumbnail foto item; foto yang gagal dimuat diganti kotak abu-abu. */
function PhotoThumb({ src, label, onClick }) {
  const [failed, setFailed] = useState(false);
  return (
    <button
      type="button"
      onClick={onClick}
      aria-label={label}
      className="relative h-16 w-16 shrink-0 overflow-hidden rounded-lg bg-[#efe6dd] ring-1 ring-[#ebe1d8] transition hover:ring-2 hover:ring-[#5f1340]/40"
    >
      {failed ? (
        <span className="grid h-full w-full place-items-center text-[#b3a8a1]">
          <ImageOff className="h-5 w-5" />
        </span>
      ) : (
        <img src={src} alt="" loading="lazy" onError={() => setFailed(true)} className="h-full w-full object-cover" />
      )}
    </button>
  );
}

/** Foto ukuran penuh: geser antar-foto, tutup dengan ✕ / Esc / ketuk latar. */
function Lightbox({ photos, index, onClose, onIndex }) {
  const count = photos.length;
  useEffect(() => {
    const onKey = (e) => {
      if (e.key === 'Escape') onClose();
      if (e.key === 'ArrowRight' && count > 1) onIndex((index + 1) % count);
      if (e.key === 'ArrowLeft' && count > 1) onIndex((index - 1 + count) % count);
    };
    document.addEventListener('keydown', onKey);
    const prev = document.body.style.overflow;
    document.body.style.overflow = 'hidden';
    return () => {
      document.removeEventListener('keydown', onKey);
      document.body.style.overflow = prev;
    };
  }, [index, count, onClose, onIndex]);

  const nav = (delta) => (e) => {
    e.stopPropagation();
    onIndex((index + delta + count) % count);
  };

  return (
    <div role="dialog" aria-modal="true" aria-label="Foto item" onClick={onClose} className="fixed inset-0 z-[100] flex flex-col bg-[#1a0f14]/95">
      <div className="flex items-center justify-between px-4 pb-2 pt-[max(0.75rem,env(safe-area-inset-top))] text-[#fbf4e6]">
        <span className="text-sm tabular-nums text-[#fbf4e6]/70">{count > 1 ? `${index + 1} / ${count}` : 'Foto item'}</span>
        <button type="button" onClick={onClose} aria-label="Tutup" className="grid h-10 w-10 place-items-center rounded-full hover:bg-white/10">
          <X className="h-5 w-5" />
        </button>
      </div>
      <div className="relative flex min-h-0 flex-1 items-center justify-center px-4 pb-[max(1.5rem,env(safe-area-inset-bottom))]">
        <img
          src={photos[index]}
          alt={`Foto item ${index + 1}`}
          onClick={(e) => e.stopPropagation()}
          className="max-h-full max-w-full rounded-lg object-contain"
        />
        {count > 1 && (
          <>
            <button type="button" onClick={nav(-1)} aria-label="Foto sebelumnya" className="absolute left-2 top-1/2 grid h-11 w-11 -translate-y-1/2 place-items-center rounded-full bg-black/40 text-white hover:bg-black/60 sm:left-6">
              <ChevronLeft className="h-6 w-6" />
            </button>
            <button type="button" onClick={nav(1)} aria-label="Foto berikutnya" className="absolute right-2 top-1/2 grid h-11 w-11 -translate-y-1/2 place-items-center rounded-full bg-black/40 text-white hover:bg-black/60 sm:right-6">
              <ChevronRight className="h-6 w-6" />
            </button>
          </>
        )}
      </div>
    </div>
  );
}

/** Kartu satu item: garis status di kiri, progres bersegmen, foto & label catatan, tahap bisa dibuka. */
/** Rincian jenis pakaian item kiloan: daftar ala struk timbang + total pcs. */
function KgBreakdown({ item }) {
  const rows = Array.isArray(item.kg_details) ? item.kg_details : [];
  const totalPcs = rows.reduce((sum, r) => sum + (Number(r.qty) || 0), 0);
  return (
    <div className="px-4 pb-4 sm:pl-[2.6rem] sm:pr-5">
      <div className="rounded-xl bg-gradient-to-br from-[#fdf6e9] to-[#fbefd9] px-4 py-3.5 ring-1 ring-[#f0dcb4]">
        <div className="flex items-center justify-between gap-3">
          <p className="inline-flex items-center gap-2 text-sm font-bold text-[#5f1340]">
            <span className="grid h-7 w-7 place-items-center rounded-full bg-[#5f1340] text-[#fbf4e6]">
              <Shirt className="h-3.5 w-3.5" />
            </span>
            Rincian pakaian
          </p>
          <p className="inline-flex items-center gap-1 rounded-full bg-white/80 px-2.5 py-1 text-xs font-semibold tabular-nums text-[#94641a] ring-1 ring-[#f0dcb4]">
            <Scale className="h-3.5 w-3.5" /> {formatQty(item.qty, item.unit)}
            {totalPcs > 0 && <> · {totalPcs} pcs</>}
          </p>
        </div>
        {rows.length ? (
          <ul className="mt-2 grid grid-cols-1 gap-x-6 gap-y-1 text-sm sm:grid-cols-2">
            {rows.map((r) => (
              <li key={r.name} className="flex items-baseline gap-2">
                <span className="min-w-0 truncate text-[#4a3a40]">{r.name}</span>
                <span className="flex-1 -translate-y-[3px] border-b border-dotted border-[#e2c999]" />
                <span className="font-semibold tabular-nums text-[#2a1d23]">{r.qty}</span>
              </li>
            ))}
          </ul>
        ) : (
          <p className="mt-2 text-[13px] leading-relaxed text-[#7a5a2e]">
            Rincian jenis pakaian akan tampil setelah dihitung oleh tim kami.
          </p>
        )}
      </div>
    </div>
  );
}

/** Blok PERHATIAN seperti di nota cetak POS (huruf mono, nomor rapat). */
function NotaPerhatian() {
  return (
    <div className="font-mono text-[11.5px] leading-[1.55] text-[#3b2f33]">
      <p className="font-bold tracking-wide">PERHATIAN :</p>
      <ol className="mt-1 space-y-0.5">
        {PERHATIAN_ITEMS.map((t, i) => (
          <li key={i} className="flex gap-1.5">
            <span className="shrink-0 tabular-nums">{i + 1}.</span>
            <span>{t}</span>
          </li>
        ))}
      </ol>
      <p className="mt-4 text-center tracking-[0.2em] text-[#8a7d75]">*** TERIMA KASIH ***</p>
    </div>
  );
}

function ItemCard({ item, steps, open, onToggle, onOpenPhoto }) {
  const status = normalizeStatus(item.item_work_status);
  const tone = toneOf(status);
  const cancelled = status === 'Dibatalkan';
  const finished = status === 'Selesai';
  const timeline = useMemo(() => buildItemTimeline(item, steps), [item, steps]);
  const currentIdx = timeline.findIndex((st) => st.state === 'current');
  const stageNo = finished ? timeline.length : currentIdx >= 0 ? currentIdx + 1 : 0;
  const attributes = Array.isArray(item.attributes) ? item.attributes : [];
  const photos = Array.isArray(item.photos) ? item.photos : [];
  const MAX_THUMBS = 4;

  return (
    <li className="overflow-hidden rounded-2xl bg-white shadow-[0_10px_30px_-18px_rgba(95,19,64,0.35)] ring-1 ring-[#ebe1d8]">
      <button
        type="button"
        onClick={onToggle}
        aria-expanded={open}
        className="flex w-full gap-3.5 p-4 text-left sm:gap-4 sm:p-5"
      >
        <span className={`w-1.5 shrink-0 self-stretch rounded-full ${tone.rail}`} />
        <div className="min-w-0 flex-1">
          <div className="flex items-start justify-between gap-3">
            <div className="min-w-0">
              <p className="break-words text-base font-bold leading-snug text-[#2a1d23]">
                {item.service_name}
                {Number(item.is_cleanox) === 1 && <span className="ml-1.5 inline-flex translate-y-[-1px] items-center rounded-full border border-cyan-200 bg-cyan-50 px-2 py-0.5 align-middle text-[10px] font-bold text-cyan-800" title="Item ini dikerjakan oleh Cleanox">Dikerjakan Cleanox</span>}
              </p>
              <p className="mt-0.5 text-sm text-[#7d6f75]">
                {formatQty(item.qty, item.unit)} · {item.is_delivery_item ? 'Diantar' : 'Ambil di outlet'}
              </p>
            </div>
            <span className={`shrink-0 rounded-full px-3 py-1 text-xs font-bold ${tone.pill}`}>
              {customerLabel(status)}
            </span>
          </div>

          <div className="mt-3 flex items-center justify-between gap-3 text-xs">
            <span className="text-[#7d6f75]">
              {cancelled ? 'Item dibatalkan' : finished ? 'Semua tahap selesai' : `Tahap ${stageNo} dari ${timeline.length}`}
            </span>
            <span className="inline-flex items-center gap-1 font-semibold text-[#5f1340]">
              {open ? 'Tutup' : item.is_kiloan && !cancelled ? 'Lihat rincian' : 'Lihat tahap'}
              <ChevronDown className={`h-3.5 w-3.5 transition-transform duration-200 ${open ? 'rotate-180' : ''}`} />
            </span>
          </div>
        </div>
      </button>

      {/* Foto kondisi item dari frontliner saat nota dibuat — selalu terlihat, ketuk untuk memperbesar */}
      {photos.length > 0 && (
        <div className="px-4 pb-4 sm:pl-[2.6rem] sm:pr-5">
          <p className="mb-2 text-xs font-semibold text-[#7d6f75]">Foto saat diterima</p>
          <div className="flex flex-wrap gap-2">
            {photos.slice(0, MAX_THUMBS).map((src, i) => {
              const extra = i === MAX_THUMBS - 1 ? photos.length - MAX_THUMBS : 0;
              return (
                <div key={src} className="relative flex">
                  <PhotoThumb src={src} label={`Lihat foto ${i + 1}`} onClick={() => onOpenPhoto(photos, i)} />
                  {extra > 0 && (
                    <button
                      type="button"
                      onClick={() => onOpenPhoto(photos, i)}
                      className="absolute inset-0 grid place-items-center rounded-lg bg-[#2a1d23]/55 text-sm font-bold text-white"
                    >
                      +{extra}
                    </button>
                  )}
                </div>
              );
            })}
          </div>
        </div>
      )}

      {/* Catatan dari frontliner saat nota dibuat — gaya label cucian, selalu terlihat */}
      {(item.note || attributes.length > 0) && (
        <div className="px-4 pb-4 sm:pl-[2.6rem] sm:pr-5">
          {item.note && (
            <div className="relative rounded-lg border border-dashed border-[#e2c999] bg-[#fdf7ea] py-3 pl-9 pr-4">
              <span className="absolute left-3.5 top-[15px] h-2.5 w-2.5 rounded-full border-2 border-[#d6a24a] bg-white" />
              <p className="text-xs font-semibold text-[#94641a]">Catatan</p>
              <p className="mt-0.5 whitespace-pre-line break-words text-sm leading-relaxed text-[#4a3a2e]">{item.note}</p>
            </div>
          )}
          {attributes.length > 0 && (
            <p className={`text-xs text-[#7d6f75] ${item.note ? 'mt-2' : ''}`}>
              {attributes.map((a, i) => (
                <span key={a.label}>
                  {i > 0 ? ' · ' : ''}
                  {a.label} <span className="font-semibold text-[#2a1d23]">{a.value}</span>
                </span>
              ))}
            </p>
          )}
        </div>
      )}

      {/* Rincian jenis pakaian (item kiloan) — dihitung Frontliner/Tim Cuci; tampil saat item dibuka */}
      {open && item.is_kiloan && !cancelled && <KgBreakdown item={item} />}

      {open && (
        <div className="px-4 pb-4 sm:pl-[2.6rem] sm:pr-5">
          {cancelled ? (
            <p className="rounded-xl bg-[#faf6f1] px-4 py-3 text-sm text-[#9e3434]">
              Item ini dibatalkan. Hubungi outlet jika ada pertanyaan.
            </p>
          ) : (
            <ol className="rounded-xl bg-[#faf6f1] px-4 py-3.5 ring-1 ring-[#efe5db]">
              {timeline.map((st, i) => {
                const done = st.state === 'done' || (st.state === 'current' && finished);
                const current = st.state === 'current' && !finished;
                const last = i === timeline.length - 1;
                return (
                  <li key={st.name} className="flex gap-3">
                    <div className="flex flex-col items-center">
                      {done ? (
                        <span className="grid h-5 w-5 shrink-0 place-items-center rounded-full bg-[#5f1340] text-white">
                          <Check className="h-3 w-3" strokeWidth={3} />
                        </span>
                      ) : current ? (
                        <span className="relative grid h-5 w-5 shrink-0 place-items-center">
                          <span className="absolute inset-0 animate-ping rounded-full bg-[#b0477f]/40" />
                          <span className="relative h-5 w-5 rounded-full border-[5px] border-[#5f1340] bg-white" />
                        </span>
                      ) : (
                        <span className="mx-[5px] mt-[5px] h-2.5 w-2.5 shrink-0 rounded-full border-2 border-[#cfc2b7] bg-white" />
                      )}
                      {!last && <span className={`my-1 w-0.5 flex-1 rounded-full ${done ? 'bg-[#5f1340]/50' : 'bg-[#e3d8cd]'}`} />}
                    </div>
                    <div className={`flex min-w-0 flex-1 items-start justify-between gap-3 pt-px text-sm ${last ? '' : 'pb-3.5'}`}>
                      <span className={current ? 'font-bold text-[#5f1340]' : done ? 'font-medium text-[#2a1d23]' : 'text-[#a3968f]'}>
                        {st.label}
                        {current && <span className="ml-2 rounded-full bg-[#5f1340] px-2 py-0.5 align-middle text-[10px] font-bold uppercase tracking-wide text-white">sekarang</span>}
                      </span>
                      <span className="whitespace-nowrap text-xs tabular-nums text-[#8a7d75]">
                        {st.at ? formatShort(st.at) : ''}
                      </span>
                    </div>
                  </li>
                );
              })}
            </ol>
          )}
        </div>
      )}
    </li>
  );
}

function AccessCodeBoxes({ value, onChange, disabled }) {
  const digits = String(value || '').padEnd(4, ' ').slice(0, 4).split('');
  const refs = useRef([]);

  const commit = (next) => onChange(String(next).replace(/\D/g, '').slice(0, 4));

  const handleChange = (idx, raw) => {
    const only = raw.replace(/\D/g, '');
    const arr = digits.map((d) => (d === ' ' ? '' : d));
    if (!only) {
      arr[idx] = '';
      commit(arr.join(''));
      return;
    }
    const chars = only.slice(0, 4 - idx).split('');
    chars.forEach((ch, i) => {
      arr[idx + i] = ch;
    });
    commit(arr.join(''));
    refs.current[Math.min(idx + chars.length, 3)]?.focus();
  };

  const handleKeyDown = (idx, e) => {
    if (e.key === 'Backspace' && !digits[idx]?.trim() && idx > 0) {
      e.preventDefault();
      const arr = digits.map((d) => (d === ' ' ? '' : d));
      arr[idx - 1] = '';
      commit(arr.join(''));
      refs.current[idx - 1]?.focus();
    }
  };

  const handlePaste = (e) => {
    e.preventDefault();
    const pasted = (e.clipboardData.getData('text') || '').replace(/\D/g, '').slice(0, 4);
    if (!pasted) return;
    commit(pasted);
    refs.current[Math.min(pasted.length, 3)]?.focus();
  };

  return (
    <div className="flex gap-2.5" onPaste={handlePaste}>
      {[0, 1, 2, 3].map((idx) => {
        const filled = Boolean(digits[idx]?.trim());
        return (
          <input
            key={idx}
            ref={(el) => {
              refs.current[idx] = el;
            }}
            type="text"
            inputMode="numeric"
            autoComplete={idx === 0 ? 'one-time-code' : 'off'}
            maxLength={1}
            disabled={disabled}
            value={digits[idx]?.trim() || ''}
            onChange={(e) => handleChange(idx, e.target.value)}
            onKeyDown={(e) => handleKeyDown(idx, e)}
            aria-label={`Digit kode akses ${idx + 1}`}
            className={`h-12 w-12 rounded-xl border-2 text-center font-mono text-lg font-bold tabular-nums text-[#5f1340] outline-none transition-colors focus:border-[#5f1340] disabled:opacity-50 ${
              filled ? 'border-[#5f1340] bg-[#fbf4e6]' : 'border-[#e3d8cd] bg-white'
            }`}
          />
        );
      })}
    </div>
  );
}

/* ───────────────────────────── halaman ───────────────────────────── */

export default function CustomerTrackingPage() {
  const navigate = useNavigate();
  const [searchParams, setSearchParams] = useSearchParams();

  const [notaNumber, setNotaNumber] = useState('');
  const [accessCode, setAccessCode] = useState('');
  const [trackedOrder, setTrackedOrder] = useState(null);
  const pricing = useMemo(() => getOrderPricing(trackedOrder), [trackedOrder]);
  const [isLoading, setIsLoading] = useState(false);
  const [isScannerOpen, setIsScannerOpen] = useState(false);
  const [masterSteps, setMasterSteps] = useState([]);
  const [toast, setToast] = useState({ isOpen: false, title: '', message: '', type: 'success' });
  // Foto item yang sedang dibuka ukuran penuh: { photos: string[], index }
  const [lightbox, setLightbox] = useState(null);
  const closeLightbox = useCallback(() => setLightbox(null), []);

  const showToast = (title, message, type = 'success') => setToast({ isOpen: true, title, message, type });

  useEffect(() => {
    document.title = 'Lacak Cucian | Waschen';
    axios
      .get('/api/tracking/work-statuses')
      .then((res) => {
        const rows = res.data?.data;
        if (res.data?.success && Array.isArray(rows) && rows.length) setMasterSteps(rows);
      })
      .catch(() => {});
  }, []);

  const fetchOrder = useCallback(
    async (rawKey, rawCode) => {
      const key = extractOrderNo(rawKey);
      const code = String(rawCode ?? '').replace(/\D/g, '').slice(0, 4);
      if (!key) {
        showToast('Nomor nota kosong', 'Masukkan nomor nota terlebih dahulu.', 'error');
        return;
      }
      if (code.length !== 4) {
        showToast('Kode akses', 'Masukkan kode akses 4 digit dari pesan WhatsApp nota digital.', 'error');
        return;
      }

      setIsLoading(true);
      try {
        const res = await axios.get(`/api/tracking/${encodeURIComponent(key)}`, { params: { code } });
        if (res.data?.success && res.data.data) {
          setTrackedOrder(res.data.data);
          setNotaNumber(res.data.data.order_no || key);
          setSearchParams({ trackingNo: res.data.data.order_no || key }, { replace: true });
          try {
            sessionStorage.setItem(`waschen_track_${res.data.data.order_no || key}`, code);
          } catch { /* ignore */ }
        } else {
          setTrackedOrder(null);
          showToast('Tidak ditemukan', `Nota "${key}" tidak terdaftar.`, 'error');
        }
      } catch (err) {
        setTrackedOrder(null);
        showToast(
          err.response?.status === 403 ? 'Kode salah' : 'Tidak ditemukan',
          err.response?.data?.message || `Nota "${key}" tidak dapat dimuat.`,
          'error'
        );
      } finally {
        setIsLoading(false);
      }
    },
    [setSearchParams]
  );

  useEffect(() => {
    const initial = searchParams.get('trackingNo');
    if (!initial) return;
    setNotaNumber(initial);
    // Nomor dari link hanya mengisi form; detail dimuat otomatis hanya bila kode akses tersimpan di sesi ini
    try {
      const saved = sessionStorage.getItem(`waschen_track_${initial}`);
      if (saved && /^\d{4}$/.test(saved)) {
        setAccessCode(saved);
        fetchOrder(initial, saved);
      }
    } catch { /* ignore */ }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  const handleTrack = (e) => {
    if (e) e.preventDefault();
    fetchOrder(notaNumber, accessCode);
  };

  // Setelah nota dimuat (atau kembali ke form), mulai dari paling atas. Refresh status tidak mengubah
  // nomor nota, jadi tidak ikut menggulung halaman.
  useEffect(() => {
    window.scrollTo({ top: 0, behavior: 'smooth' });
  }, [trackedOrder?.order_no]);

  // Rincian item: awalnya semua tertutup, pelanggan yang membuka
  const [openItems, setOpenItems] = useState(() => new Set());
  const items = trackedOrder?.items || [];
  // Phase 20: parfum dipilih per item → baris "Parfum" per nota disembunyikan
  const hasItemParfume = items.some((it) => it.parfume_name);
  useEffect(() => {
    setOpenItems(new Set());
  }, [trackedOrder?.order_no]);
  const toggleItem = (id) =>
    setOpenItems((prev) => {
      const next = new Set(prev);
      if (next.has(id)) next.delete(id);
      else next.add(id);
      return next;
    });
  const allOpen = items.length > 0 && openItems.size === items.length;
  const toggleAll = () => setOpenItems(allOpen ? new Set() : new Set(items.map((it) => it.id)));

  const pickupSteps = useMemo(() => buildJourneySteps('pickup', masterSteps), [masterSteps]);
  const deliverySteps = useMemo(() => buildJourneySteps('delivery', masterSteps), [masterSteps]);

  const handleScanDetected = useCallback((code) => {
    setIsScannerOpen(false);
    setNotaNumber(code);
    showToast('Nota terbaca', 'Masukkan kode akses 4 digit, lalu tekan Lacak.', 'success');
  }, []);

  const isDelivery = Number(trackedOrder?.is_delivery) === 1 || trackedOrder?.journey === 'delivery';
  const journeySteps = isDelivery ? deliverySteps : pickupSteps;

  const overallStatus = useMemo(() => {
    if (!items.length) return 'Antrean';
    let minIdx = Infinity;
    let fallback = normalizeStatus(items[0].item_work_status);
    items.forEach((it) => {
      if (it.item_work_status === 'Dibatalkan') return;
      const idx = getStepIndex(journeySteps, it.item_work_status);
      const name = normalizeStatus(it.item_work_status);
      if (idx >= 0 && idx < minIdx) {
        minIdx = idx;
        fallback = name;
      } else if (idx < 0 && statusPercent(name) < statusPercent(fallback)) {
        fallback = name;
      }
    });
    return fallback;
  }, [items, journeySteps]);

  // Item yang sedang di tiap langkah perjalanan (item batal tidak dihitung)
  const stepGroups = useMemo(() => {
    const groups = journeySteps.map(() => []);
    items.forEach((it) => {
      if (normalizeStatus(it.item_work_status) === 'Dibatalkan') return;
      const idx = getStepIndex(journeySteps, it.item_work_status);
      if (idx >= 0) groups[idx].push(it);
    });
    return groups;
  }, [items, journeySteps]);

  const percent = Math.round(Number(trackedOrder?.work_status) || statusPercent(overallStatus));
  const finishedCount = items.filter((it) => normalizeStatus(it.item_work_status) === 'Selesai').length;
  const paymentLabel = trackedOrder?.payment_status === 'Lunas'
    ? 'Lunas'
    : trackedOrder?.payment_status === 'DP' ? 'DP' : 'Belum lunas';
  // Maskot bersorak saat cucian siap / selesai; selain itu mengedip
  const celebrate = ['Siap Diambil', 'Siap Diantar', 'Sedang Diantar', 'Selesai'].includes(overallStatus);

  return (
    <div className="flex min-h-dvh flex-col font-sans text-[#2a1d23] antialiased" style={{ background: PAGE_BG }}>
      <Toast
        isOpen={toast.isOpen}
        onClose={() => setToast((prev) => ({ ...prev, isOpen: false }))}
        title={toast.title}
        message={toast.message}
        type={toast.type}
      />
      <NotaScanner isOpen={isScannerOpen} onClose={() => setIsScannerOpen(false)} onDetected={handleScanDetected} />
      {lightbox && (
        <Lightbox
          photos={lightbox.photos}
          index={lightbox.index}
          onClose={closeLightbox}
          onIndex={(index) => setLightbox((prev) => (prev ? { ...prev, index } : prev))}
        />
      )}

      <header className="sticky top-0 z-30 bg-[#5f1340] pt-[env(safe-area-inset-top)]">
        <div className="flex h-14 items-center justify-between px-4 sm:px-6 lg:px-10">
          <img src={waschenLogoWhite} alt="Waschen" className="h-10 w-auto object-contain" />
          <button
            type="button"
            onClick={() => navigate(localStorage.getItem('token') ? '/dashboard' : '/login')}
            className="inline-flex items-center gap-1.5 rounded-lg px-2.5 py-1.5 text-sm font-medium text-[#fbf4e6]/80 transition-colors hover:bg-white/10 hover:text-white"
          >
            <ArrowLeft className="h-4 w-4" />
            Kembali
          </button>
        </div>
      </header>

      <main className="w-full flex-1 px-4 py-6 pb-[max(2rem,env(safe-area-inset-bottom))] sm:px-6 sm:py-8 lg:px-10">
        {!trackedOrder ? (
          /* ── Form lacak: tiket kosong yang siap diisi ── */
          <div className="mx-auto w-full max-w-md sm:pt-4">
            <div className="overflow-hidden rounded-2xl shadow-[0_18px_40px_-24px_rgba(95,19,64,0.55)]">
              <div className="relative bg-[#5f1340] px-6 pb-9 pt-6 text-[#fbf4e6]">
                <img
                  src={mascotHappy}
                  alt=""
                  className="pointer-events-none absolute -bottom-6 -right-3 z-20 w-32 select-none sm:w-36"
                />
                <h1 className="pr-28 text-[26px] font-extrabold leading-tight tracking-tight">Lacak cucian</h1>
                <p className="mt-1.5 pr-28 text-sm leading-relaxed text-[#fbf4e6]/75">
                  Nomor nota dan kode akses ada di pesan WhatsApp dari Waschen.
                </p>
              </div>

              <form onSubmit={handleTrack} className="relative bg-white px-6 pb-6 pt-1">
                {/* -mx-6: lekukan perforasi harus menempel di tepi kartu, bukan di dalam padding form */}
                <div className="-mx-6">
                  <Perforation lineClass="border-[#e3d8cd]" />
                </div>
                <div className="space-y-5 pt-7">
                  <div>
                    <label htmlFor="nota" className="mb-1.5 block text-sm font-semibold">
                      Nomor nota
                    </label>
                    <div className="flex gap-2">
                      <input
                        id="nota"
                        type="text"
                        autoCapitalize="characters"
                        autoCorrect="off"
                        value={notaNumber}
                        onChange={(e) => setNotaNumber(e.target.value)}
                        placeholder="WLCG202609150001"
                        className="h-12 min-w-0 flex-1 rounded-xl border-2 border-[#e3d8cd] px-3.5 font-mono text-base uppercase sm:text-sm outline-none transition-colors placeholder:normal-case placeholder:text-[#bcb0a8] focus:border-[#5f1340]"
                      />
                      <button
                        type="button"
                        onClick={() => setIsScannerOpen(true)}
                        className="inline-flex h-12 shrink-0 items-center gap-1.5 rounded-xl border-2 border-[#e3d8cd] px-3.5 text-sm font-semibold text-[#5f1340] transition-colors hover:border-[#5f1340]"
                      >
                        <Camera className="h-4 w-4" />
                        Scan
                      </button>
                    </div>
                  </div>

                  <div>
                    <span className="mb-1.5 block text-sm font-semibold">Kode akses</span>
                    <AccessCodeBoxes value={accessCode} onChange={setAccessCode} disabled={isLoading} />
                  </div>

                  <button
                    type="submit"
                    disabled={isLoading || accessCode.length !== 4 || !notaNumber.trim()}
                    className="inline-flex h-12 w-full items-center justify-center gap-2 rounded-xl bg-[#5f1340] text-[15px] font-bold text-white transition-colors hover:bg-[#4a0e32] disabled:cursor-not-allowed disabled:bg-[#d9cdc3]"
                  >
                    {isLoading ? <Loader2 className="h-4 w-4 animate-spin" /> : null}
                    {isLoading ? 'Mencari…' : 'Lacak cucian'}
                  </button>
                </div>
              </form>
            </div>
            <p className="mt-4 text-center text-xs text-[#8a7d75]">
              Kode akses hilang? Minta kasir mengirim ulang nota digital.
            </p>
          </div>
        ) : (
          /* ── Hasil ── */
          <div className="grid grid-cols-1 items-start gap-6 lg:grid-cols-[minmax(0,1fr)_360px] xl:grid-cols-[minmax(0,1fr)_380px]">
            <div className="flex min-w-0 flex-col gap-6">
              {/* Tiket status */}
              <div className="rounded-2xl shadow-[0_18px_40px_-26px_rgba(95,19,64,0.6)]">
                <div className="relative rounded-t-2xl bg-[#5f1340] px-5 pb-6 pt-5 text-[#fbf4e6] sm:px-7 sm:pb-7 sm:pt-6">
                  <img
                    src={celebrate ? mascotHappy : mascotWink}
                    alt=""
                    className="pointer-events-none absolute bottom-2 right-3 z-20 w-[68px] select-none sm:right-6 sm:-bottom-5 sm:w-36"
                  />
                  <div className="pr-20 sm:pr-44">
                    <p className="text-sm font-medium text-[#e3b65c]">
                      {isDelivery ? 'Diantar ke alamat' : 'Ambil di outlet'}
                    </p>
                    <p className="mt-1 whitespace-nowrap font-mono text-[clamp(15px,5.2vw,26px)] font-extrabold leading-tight tracking-tight sm:text-[36px]">
                      {trackedOrder.order_no}
                    </p>
                  </div>

                  {/* Garis tahap hanya di layar ≥ sm; di HP tidak ditampilkan */}
                  <div className="mt-7 hidden sm:block sm:pr-44">
                    <Stepper steps={journeySteps} overallStatus={overallStatus} groups={stepGroups} />
                  </div>
                </div>

                <div className="relative rounded-b-2xl bg-[#fbf4e6]">
                  <Perforation />
                  <dl className="grid grid-cols-3 divide-x divide-[#eadcc6] px-1 py-4 sm:py-5">
                    <Fact label="Progres" value={`${percent}%`} />
                    <Fact label="Item selesai" value={`${finishedCount}/${items.length}`} />
                    <Fact
                      label="Estimasi"
                      value={
                        <>
                          {/* HP: tanggal saja agar tetap satu baris; ≥ sm: lengkap dengan nama hari */}
                          {formatWeekday(trackedOrder.estimated_finished_at) && (
                            <span className="hidden sm:inline">{formatWeekday(trackedOrder.estimated_finished_at)}, </span>
                          )}
                          {formatDay(trackedOrder.estimated_finished_at)}
                        </>
                      }
                      compact
                    />
                  </dl>
                </div>
              </div>

              {/* Item */}
              <section>
                <div className="mb-3 flex items-end justify-between gap-3 px-1">
                  <h2 className="text-lg font-bold">
                    Item cucian <span className="ml-1 text-sm font-medium text-[#8a7d75]">{items.length} item</span>
                  </h2>
                  {items.length > 3 && (
                    <button type="button" onClick={toggleAll} className="text-sm font-semibold text-[#5f1340] hover:underline">
                      {allOpen ? 'Tutup semua' : 'Buka semua'}
                    </button>
                  )}
                </div>
                {items.length ? (
                  <ul className="space-y-3">
                    {items.map((item) => (
                      <ItemCard
                        key={item.id}
                        item={item}
                        steps={item.is_delivery_item ? deliverySteps : pickupSteps}
                        open={openItems.has(item.id)}
                        onToggle={() => toggleItem(item.id)}
                        onOpenPhoto={(photos, index) => setLightbox({ photos, index })}
                      />
                    ))}
                  </ul>
                ) : (
                  <p className="rounded-2xl bg-white px-5 py-6 text-sm text-[#8a7d75] ring-1 ring-[#ebe1d8]">
                    Belum ada item di nota ini.
                  </p>
                )}
              </section>
            </div>

            {/* Struk */}
            <aside className="min-w-0 lg:sticky lg:top-[80px]" style={{ filter: 'drop-shadow(0 1px 2px rgba(42,29,35,0.10))' }}>
              <div className="rounded-t-2xl bg-white px-5 pb-4 pt-5">
                <div className="flex items-start justify-between gap-3">
                  <div className="min-w-0">
                    <p className="text-xs text-[#8a7d75]">Rincian nota</p>
                    <p className="mt-0.5 truncate font-mono text-sm font-semibold">{trackedOrder.order_no}</p>
                  </div>
                  <Stamp label={paymentLabel} />
                </div>

                <div className="my-4 border-t-2 border-dashed border-[#ebe1d8]" />

                <dl className="space-y-2.5 text-sm">
                  {[
                    ['Pelanggan', trackedOrder.customer_name || '—'],
                    ['Outlet', trackedOrder.outlet_name || '—'],
                    ['Masuk', formatDate(trackedOrder.order_date)],
                    ['Estimasi selesai', formatDate(trackedOrder.estimated_finished_at)],
                    ...(trackedOrder.picked_up_at ? [['Diambil', formatDate(trackedOrder.picked_up_at)]] : []),
                    ['Tipe', pricing?.isExpress ? 'Express' : trackedOrder.speed_name || 'Reguler'],
                    // Nota dengan parfum per item → parfum tampil di tiap item, bukan per nota
                    ...(hasItemParfume ? [] : [['Parfum', trackedOrder.parfume_name || '—']]),
                  ].map(([k, v]) => (
                    <div key={k} className="flex items-baseline justify-between gap-4">
                      <dt className="shrink-0 text-[#8a7d75]">{k}</dt>
                      <dd className="min-w-0 break-words text-right font-medium">{v}</dd>
                    </div>
                  ))}
                </dl>

                <div className="my-4 border-t-2 border-dashed border-[#ebe1d8]" />

                {/* Layanan per item — seperti baris item di nota cetak */}
                <p className="mb-2 text-xs font-semibold uppercase tracking-wider text-[#8a7d75]">Layanan</p>
                <ul className="space-y-2.5 text-sm">
                  {items.map((it) => {
                    const cancelledItem = normalizeStatus(it.item_work_status) === 'Dibatalkan';
                    return (
                      <li key={it.id} className={cancelledItem ? 'opacity-50' : ''}>
                        <div className="flex items-baseline justify-between gap-3">
                          <span className={`min-w-0 break-words font-medium ${cancelledItem ? 'line-through' : ''}`}>
                            {it.service_name}
                            {Number(it.is_cleanox) === 1 && <span className="ml-1.5 inline-flex translate-y-[-1px] items-center rounded-full border border-cyan-200 bg-cyan-50 px-2 py-0.5 align-middle text-[10px] font-bold text-cyan-800" title="Item ini dikerjakan oleh Cleanox">Dikerjakan Cleanox</span>}
                          </span>
                          <span className="shrink-0 tabular-nums">{formatRp(it.subtotal)}</span>
                        </div>
                        <p className="text-xs tabular-nums text-[#8a7d75]">
                          {formatQty(it.qty, it.unit)} × {formatRp(it.unit_price)}
                          {cancelledItem ? ' · dibatalkan' : ''}
                        </p>
                        {it.parfume_name && (
                          <p className="text-xs text-[#8a7d75]">
                            Parfum {it.parfume_name}
                            {Number(it.parfume_price) > 0 && (
                              <span className="tabular-nums"> · +{formatRp(it.parfume_price)}</span>
                            )}
                          </p>
                        )}
                        {Number(it.is_go_green) === 1 && (
                          <span className="mt-1 inline-flex items-center gap-1 rounded-full bg-[#eaf5ee] px-2 py-0.5 text-[11px] font-semibold text-[#2c6e45]">
                            Kemasan Go-Green
                            {Number(it.go_green_discount) > 0 && (
                              <span className="tabular-nums">−{formatRp(it.go_green_discount)}</span>
                            )}
                          </span>
                        )}
                      </li>
                    );
                  })}
                </ul>

                <div className="my-4 border-t-2 border-dashed border-[#ebe1d8]" />

                {/* Promo: label + persen hemat */}
                {pricing?.discount > 0 && (
                  <div className="mb-4 flex items-center gap-3 rounded-xl bg-gradient-to-r from-[#fdf3dc] to-[#fbe9c4] px-3.5 py-3 ring-1 ring-[#efd59a]">
                    <span className="grid h-9 w-9 shrink-0 place-items-center rounded-full bg-[#c0841f] text-white">
                      <Tag className="h-4 w-4" />
                    </span>
                    <div className="min-w-0 flex-1">
                      <p className="text-[11px] font-bold uppercase tracking-wider text-[#94641a]">Promo dipakai</p>
                      <p className="truncate text-sm font-bold text-[#5c3d0d]">
                        {[pricing.promoName, pricing.memberPromoLabel].filter(Boolean).join(' + ')}
                      </p>
                    </div>
                    {pricing.savePct > 0 && (
                      <span className="shrink-0 -rotate-3 rounded-lg bg-[#5f1340] px-2 py-1 text-xs font-extrabold text-white">
                        −{pricing.savePct}%
                      </span>
                    )}
                  </div>
                )}

                <dl className="space-y-2.5 text-sm">
                  {pricing?.showBreakdown && (
                    <>
                      <div className="flex justify-between gap-4">
                        <dt className="text-[#8a7d75]">Subtotal</dt>
                        <dd className="tabular-nums">{formatRp(pricing.subtotal)}</dd>
                      </div>
                      {pricing.surcharge > 0 && (
                        <div className="flex justify-between gap-4">
                          <dt className="text-[#8a7d75]">Biaya express</dt>
                          <dd className="tabular-nums">+{formatRp(pricing.surcharge)}</dd>
                        </div>
                      )}
                      {pricing.parfumeTotal > 0 && (
                        <div className="flex justify-between gap-4">
                          <dt className="text-[#8a7d75]">Parfum</dt>
                          <dd className="tabular-nums">+{formatRp(pricing.parfumeTotal)}</dd>
                        </div>
                      )}
                      {pricing.goGreenTotal > 0 && (
                        <div className="flex justify-between gap-4">
                          <dt className="text-[#8a7d75]">Kemasan Go-Green</dt>
                          <dd className="font-semibold tabular-nums text-[#2c6e45]">−{formatRp(pricing.goGreenTotal)}</dd>
                        </div>
                      )}
                      {pricing.discount > 0 && (
                        <>
                          <div className="flex justify-between gap-4">
                            <dt className="text-[#8a7d75]">Harga normal</dt>
                            <dd className="tabular-nums text-[#8a7d75] line-through decoration-[#c0841f]/70">{formatRp(pricing.original)}</dd>
                          </div>
                          {pricing.manualDiscount > 0 && (
                            <div className="flex justify-between gap-4">
                              <dt className="min-w-0 break-words text-[#8a7d75]">
                                {pricing.memberDiscount > 0 ? `Promo ${pricing.promoName}` : 'Potongan promo'}
                              </dt>
                              <dd className="shrink-0 font-semibold tabular-nums text-[#2c6e45]">−{formatRp(pricing.manualDiscount)}</dd>
                            </div>
                          )}
                          {pricing.memberDiscount > 0 && (
                            <div className="flex justify-between gap-4">
                              <dt className="min-w-0 break-words text-[#8a7d75]">{pricing.memberPromoLabel}</dt>
                              <dd className="shrink-0 font-semibold tabular-nums text-[#2c6e45]">−{formatRp(pricing.memberDiscount)}</dd>
                            </div>
                          )}
                        </>
                      )}
                    </>
                  )}
                  <div className="flex items-baseline justify-between gap-4 pt-1">
                    <dt className="font-semibold">Total</dt>
                    <dd className="text-xl font-extrabold tabular-nums text-[#5f1340]">{formatRp(trackedOrder.grand_total)}</dd>
                  </div>
                </dl>
                {pricing?.saved > 0 && (
                  <p className="mt-3 rounded-lg bg-[#eaf5ee] py-2 text-center text-sm font-semibold text-[#2c6e45]">
                    Anda hemat {formatRp(pricing.saved)}
                  </p>
                )}

                <div className="my-4 border-t-2 border-dashed border-[#ebe1d8]" />
                <NotaPerhatian />
              </div>
              <ReceiptEdge />
            </aside>
          </div>
        )}
      </main>
    </div>
  );
}
