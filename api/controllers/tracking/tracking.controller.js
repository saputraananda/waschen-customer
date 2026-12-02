import { myWaschenPool } from '../../db/pool.js';
import { accessCodesMatch, normalizeAccessCode } from '../../utils/accessCode.js';

/**
 * Pelacakan nota untuk PELANGGAN (publik, tanpa login).
 * Detail nota HANYA dikirim jika kode akses 4 digit cocok.
 */

const MAX_KEY_LENGTH = 60;

/** Ambil nomor nota dari hasil scan QR/barcode (QR nota POS berisi URL ?trackingNo=). */
const extractOrderNo = (raw) => {
  const text = String(raw || '').trim();
  if (!text) return '';

  const qsMatch = text.match(
    /[?&#](?:trackingNo|tracking_no|orderNo|order_no|nota|barcode)=([^&#\s]+)/i
  );
  if (qsMatch?.[1]) {
    try {
      return decodeURIComponent(qsMatch[1]).trim();
    } catch {
      return qsMatch[1].trim();
    }
  }

  const wlMatch = text.match(/\bWL[A-Z]{0,4}\d{8,}\b/i);
  if (wlMatch) return wlMatch[0].toUpperCase();

  const wsMatch = text.match(/WS-\d+/i);
  if (wsMatch) return wsMatch[0].toUpperCase();

  return text;
};

/**
 * Teks isian frontliner (catatan item, merek, warna, …): rapikan baris baru dan buang placeholder "-".
 * Baris baru dipertahankan karena catatan sering berupa daftar pakaian.
 */
const cleanText = (value, max = 1000) => {
  const s = String(value ?? '').replace(/\r\n/g, '\n').replace(/[ \t]+\n/g, '\n').trim();
  if (!s || /^[-–—.\s]+$/.test(s)) return null;
  return s.slice(0, max);
};

const ITEM_ATTRIBUTES = [
  ['brand', 'Merek'],
  ['color', 'Warna'],
  ['material', 'Bahan'],
  ['size', 'Ukuran'],
];

/**
 * Waktu selesai tiap tahap per item (tr_item_progress berstatus done; 'skipped'/Dilewati ikut
 * dianggap selesai biasa — pelanggan tidak melihat label Dilewati, keputusan user 2026-11-26).
 * Hasil: Map<itemId, { frontliner, washing, ironing, packing, delivery, handover }> — ISO waktu terakhir.
 * Hanya waktu yang dikirim ke pelanggan; nama petugas / hasil QC internal tidak ikut.
 */
const loadStageTimes = async (transactionId) => {
  try {
    const [rows] = await myWaschenPool.query(
      `SELECT transaction_detail_id, stage, MAX(COALESCE(completed_at, created_at)) AS done_at
       FROM tr_item_progress
       WHERE transaction_id = ? AND status IN ('done', 'skipped')
       GROUP BY transaction_detail_id, stage`,
      [transactionId]
    );
    const map = new Map();
    for (const r of rows) {
      const key = Number(r.transaction_detail_id);
      if (!map.has(key)) map.set(key, {});
      map.get(key)[r.stage] = r.done_at;
    }
    return map;
  } catch (err) {
    if (err?.code === 'ER_NO_SUCH_TABLE') return new Map();
    throw err;
  }
};

/**
 * Foto kondisi item yang diambil frontliner saat membuat nota (tr_transaction_detail_photo, bisa >1).
 * File disimpan & dilayani server POS → path /uploads/... diubah jadi URL absolut POS.
 * Env WASCHEN_POS_PUBLIC_URL (sama dengan Waschen Mobile); default POS produksi.
 * Item lama tanpa tabel foto → fallback tr_transaction_detail.photo_url.
 */
const posBase = () =>
  String(process.env.WASCHEN_POS_PUBLIC_URL || 'https://pos.mywaschen.com').replace(/\/+$/, '');
const posUrl = (u) => {
  const s = String(u || '').trim();
  if (!s) return null;
  if (/^https?:\/\//i.test(s)) return s;
  return `${posBase()}${s.startsWith('/') ? '' : '/'}${s}`;
};

const loadItemPhotos = async (items) => {
  const byItem = new Map();
  const ids = (items || []).map((it) => Number(it.id)).filter(Boolean);
  if (ids.length) {
    try {
      const [rows] = await myWaschenPool.query(
        `SELECT transaction_detail_id, photo_url
         FROM tr_transaction_detail_photo
         WHERE transaction_detail_id IN (?)
         ORDER BY transaction_detail_id ASC, id ASC`,
        [ids]
      );
      for (const r of rows) {
        const url = posUrl(r.photo_url);
        if (!url) continue;
        const key = Number(r.transaction_detail_id);
        if (!byItem.has(key)) byItem.set(key, []);
        if (!byItem.get(key).includes(url)) byItem.get(key).push(url);
      }
    } catch (err) {
      if (err?.code !== 'ER_NO_SUCH_TABLE') throw err;
    }
  }
  for (const it of items || []) {
    const key = Number(it.id);
    if (!byItem.get(key)?.length && it.photo_url) byItem.set(key, [posUrl(it.photo_url)]);
  }
  return byItem;
};

/** Item kiloan = satuan kg (rincian jenis pakaian & ketentuan kiloan hanya untuk ini). */
const isKgUnit = (unit) => /^\s*(kg|kilo)/i.test(String(unit || ''));

/**
 * Rincian jenis pakaian kiloan (tr_item_kg_detail, diisi Frontliner/Tim Cuci di Waschen Mobile).
 * Sama dengan Waschen Mobile: pakai versi terbaru (progress_id terbesar) per item, digabung lintas plastik.
 * Hasil: Map<itemId, [{ name, qty }]>
 */
const loadKgDetails = async (itemIds) => {
  const map = new Map();
  if (!itemIds.length) return map;
  try {
    const [rows] = await myWaschenPool.query(
      `SELECT d.transaction_detail_id, d.item_kg_id, COALESCE(k.name, d.item_name) AS name, d.qty_pcs
       FROM tr_item_kg_detail d
       JOIN (SELECT transaction_detail_id, MAX(progress_id) AS pid
             FROM tr_item_kg_detail WHERE transaction_detail_id IN (?)
             GROUP BY transaction_detail_id) last
         ON last.transaction_detail_id = d.transaction_detail_id AND last.pid = d.progress_id
       LEFT JOIN mst_item_kg k ON k.id = d.item_kg_id
       ORDER BY d.transaction_detail_id ASC, COALESCE(k.sort_order, 9999) ASC, d.bag_no ASC, d.id ASC`,
      [itemIds]
    );
    for (const r of rows) {
      const itemId = Number(r.transaction_detail_id);
      const name = String(r.name || '').trim();
      if (!name) continue;
      if (!map.has(itemId)) map.set(itemId, []);
      const list = map.get(itemId);
      const row = list.find((x) => x.name.toLowerCase() === name.toLowerCase());
      if (row) row.qty += Number(r.qty_pcs) || 0;
      else list.push({ name, qty: Number(r.qty_pcs) || 0 });
    }
  } catch (err) {
    if (err?.code !== 'ER_NO_SUCH_TABLE' && err?.code !== 'ER_BAD_FIELD_ERROR') throw err;
  }
  return map;
};

/**
 * Phase 20 — parfum per item (berbayar) & Kemasan Go-Green per baris item (tr_transaction_detail),
 * plus bagian promo member otomatis (tr_transaction.member_discount_amount).
 * Total dihitung dari SEMUA baris detail nota (sama dengan rumus grand_total POS).
 * Skema lama (kolom belum ada) → kosong, nota tampil seperti sebelumnya.
 */
const loadOrderExtras = async (transactionId) => {
  const byItem = new Map();
  let parfumeTotal = 0;
  let goGreenTotal = 0;
  let memberDiscountAmount = 0;
  let memberPromoId = null;
  try {
    const [rows] = await myWaschenPool.query(
      `SELECT id, parfume_name, parfume_price, is_go_green, go_green_discount
       FROM tr_transaction_detail
       WHERE transaction_id = ?`,
      [transactionId]
    );
    for (const r of rows) {
      const parfumePrice = Math.max(0, Number(r.parfume_price) || 0);
      const isGoGreen = Number(r.is_go_green) === 1;
      const goGreenDiscount = isGoGreen ? Math.max(0, Number(r.go_green_discount) || 0) : 0;
      parfumeTotal += parfumePrice;
      goGreenTotal += goGreenDiscount;
      byItem.set(Number(r.id), {
        parfume_name: cleanText(r.parfume_name, 80),
        parfume_price: parfumePrice,
        is_go_green: isGoGreen ? 1 : 0,
        go_green_discount: goGreenDiscount,
      });
    }
  } catch (err) {
    if (err?.code !== 'ER_BAD_FIELD_ERROR') throw err;
  }
  try {
    const [[row]] = await myWaschenPool.query(
      'SELECT member_promo_id, member_discount_amount FROM tr_transaction WHERE id = ?',
      [transactionId]
    );
    memberPromoId = row?.member_promo_id ?? null;
    memberDiscountAmount = Math.max(0, Number(row?.member_discount_amount) || 0);
  } catch (err) {
    if (err?.code !== 'ER_BAD_FIELD_ERROR') throw err;
  }
  return { byItem, parfumeTotal, goGreenTotal, memberDiscountAmount, memberPromoId };
};

const loadTrackingPayload = async (trx) => {
  const [items] = await myWaschenPool.query(
    `SELECT id, service_name, qty, unit, unit_price, subtotal, item_work_status, item_completed_at, fulfillment_type,
            requires_ironing, created_at, condition_notes, brand, color, material, size, photo_url, is_cleanox
     FROM tr_transaction_detail
     WHERE transaction_id = ? AND is_production = 1
     ORDER BY id ASC`,
    [trx.id]
  );

  const stageTimes = await loadStageTimes(trx.id);
  const itemPhotos = await loadItemPhotos(items);
  const kgItems = (items || []).filter((it) => isKgUnit(it.unit));
  const kgDetails = await loadKgDetails(kgItems.map((it) => Number(it.id)));
  const extras = await loadOrderExtras(trx.id);

  const hasDeliveryItem = (items || []).some(
    (it) => it.fulfillment_type === 'Delivery_Kurir' && it.item_work_status !== 'Dibatalkan'
  );
  const isDelivery = Number(trx.is_delivery) === 1 || hasDeliveryItem;

  const { id, access_code, ...safeTrx } = trx;

  return {
    ...safeTrx,
    work_status: Number(trx.work_status) || 0,
    is_delivery: isDelivery ? 1 : 0,
    journey: isDelivery ? 'delivery' : 'pickup',
    // Phase 20: total parfum per item (+) & Kemasan Go-Green (−); bagian promo member dari discount_amount
    parfume_total: extras.parfumeTotal,
    go_green_total: extras.goGreenTotal,
    member_promo_id: extras.memberPromoId,
    member_discount_amount: extras.memberDiscountAmount,
    items: (items || []).map((it) => ({
      id: it.id,
      service_name: it.service_name,
      qty: it.qty,
      unit: it.unit,
      unit_price: Number(it.unit_price) || 0,
      subtotal: Number(it.subtotal) || 0,
      // Phase 20: parfum per item (kosong = nota lama, parfum per nota) & Kemasan Go-Green
      parfume_name: extras.byItem.get(Number(it.id))?.parfume_name || null,
      parfume_price: extras.byItem.get(Number(it.id))?.parfume_price || 0,
      is_go_green: extras.byItem.get(Number(it.id))?.is_go_green || 0,
      go_green_discount: extras.byItem.get(Number(it.id))?.go_green_discount || 0,
      // Kiloan: rincian jenis pakaian (kosong = belum dihitung tim)
      is_kiloan: isKgUnit(it.unit),
      kg_details: isKgUnit(it.unit) ? kgDetails.get(Number(it.id)) || [] : [],
      item_work_status: it.item_work_status,
      item_completed_at: it.item_completed_at,
      created_at: it.created_at,
      // Item yang dikerjakan oleh Cleanox (partner) — ditandai di halaman tracking
      is_cleanox: Number(it.is_cleanox) === 1 ? 1 : 0,
      // Item tanpa setrika melewati tahap Penyetrikaan
      requires_ironing: Number(it.requires_ironing) === 0 ? 0 : 1,
      // Catatan yang diisi frontliner saat membuat nota + detail item (merek, warna, …)
      note: cleanText(it.condition_notes),
      attributes: ITEM_ATTRIBUTES
        .map(([col, label]) => ({ label, value: cleanText(it[col], 60) }))
        .filter((a) => a.value),
      stage_times: stageTimes.get(Number(it.id)) || {},
      // Foto kondisi item dari frontliner saat nota dibuat (URL absolut ke server POS)
      photos: itemPhotos.get(Number(it.id)) || [],
      fulfillment_type: it.fulfillment_type || (isDelivery ? 'Delivery_Kurir' : 'Ambil_Di_Outlet'),
      is_delivery_item: it.fulfillment_type === 'Delivery_Kurir' || (!it.fulfillment_type && isDelivery),
    })),
  };
};

const findTransaction = async (key) => {
  try {
    const [rows] = await myWaschenPool.query(
      `SELECT
          t.id,
          t.order_no,
          t.order_category,
          t.total_weight_kg,
          t.total_pcs,
          t.speed_id,
          COALESCE(sp.name, t.speed_name) AS speed_name,
          t.parfume_name,
          t.subtotal,
          t.speed_surcharge,
          t.discount_amount,
          t.discount_notes,
          t.grand_total,
          t.payment_status,
          t.work_status,
          t.is_delivery,
          t.order_date,
          t.estimated_finished_at,
          t.picked_up_at,
          t.access_code,
          c.name          AS customer_name,
          o.full_name     AS outlet_name
       FROM tr_transaction t
       LEFT JOIN mst_customer c ON c.id = t.customer_id
       LEFT JOIN mst_outlet   o ON o.id = t.outlet_id
       LEFT JOIN mst_service_speed sp ON sp.id = t.speed_id
       WHERE t.order_no = ? OR t.barcode = ?
       ORDER BY CASE WHEN t.order_no = ? THEN 0 ELSE 1 END
       LIMIT 1`,
      [key, key, key]
    );
    return rows[0] || null;
  } catch (err) {
    if (!/Unknown column.*access_code/i.test(err.message || '')) throw err;
    const [rows] = await myWaschenPool.query(
      `SELECT
          t.id,
          t.order_no,
          t.order_category,
          t.total_weight_kg,
          t.total_pcs,
          t.speed_id,
          COALESCE(sp.name, t.speed_name) AS speed_name,
          t.parfume_name,
          t.subtotal,
          t.speed_surcharge,
          t.discount_amount,
          t.discount_notes,
          t.grand_total,
          t.payment_status,
          t.work_status,
          t.is_delivery,
          t.order_date,
          t.estimated_finished_at,
          t.picked_up_at,
          c.name          AS customer_name,
          o.full_name     AS outlet_name
       FROM tr_transaction t
       LEFT JOIN mst_customer c ON c.id = t.customer_id
       LEFT JOIN mst_outlet   o ON o.id = t.outlet_id
       LEFT JOIN mst_service_speed sp ON sp.id = t.speed_id
       WHERE t.order_no = ? OR t.barcode = ?
       ORDER BY CASE WHEN t.order_no = ? THEN 0 ELSE 1 END
       LIMIT 1`,
      [key, key, key]
    );
    return rows[0] ? { ...rows[0], access_code: null } : null;
  }
};

/**
 * GET /api/tracking/:orderNo
 * Wajib ?code=XXXX — tanpa kode, detail tidak dikirim.
 */
export const trackOrder = async (req, res) => {
  const key = extractOrderNo(req.params.orderNo);
  const code = normalizeAccessCode(req.query.code || req.headers['x-access-code']);

  if (!key || key.length > MAX_KEY_LENGTH) {
    return res.status(400).json({ success: false, message: 'Nomor nota tidak valid.' });
  }

  if (!code) {
    return res.status(401).json({
      success: false,
      needsAccessCode: true,
      message: 'Masukkan kode akses 4 digit dari nota digital WhatsApp Anda.',
    });
  }

  try {
    const trx = await findTransaction(key);
    if (!trx) {
      return res.status(404).json({ success: false, message: `Nota "${key}" tidak ditemukan.` });
    }

    if (!trx.access_code) {
      return res.status(503).json({
        success: false,
        message: 'Nota ini belum memiliki kode akses. Minta kasir kirim ulang nota digital.',
      });
    }

    if (!accessCodesMatch(trx.access_code, code)) {
      return res.status(403).json({
        success: false,
        message: 'Kode akses salah. Cek kembali pesan WhatsApp nota digital Anda.',
      });
    }

    const data = await loadTrackingPayload(trx);
    return res.json({ success: true, data });
  } catch (err) {
    console.error('[tracking] trackOrder error:', err);
    if (err?.code === 'ER_BAD_FIELD_ERROR') {
      return res.status(500).json({
        success: false,
        message: 'Skema database belum lengkap. Hubungi outlet Waschen.',
      });
    }
    return res.status(500).json({ success: false, message: 'Gagal memuat data nota.' });
  }
};

/** Daftar tahapan pengerjaan untuk stepper di UI. */
export const getWorkStatuses = async (_req, res) => {
  try {
    const [rows] = await myWaschenPool.query(
      `SELECT name, label, description, percentage
       FROM mst_work_status
       WHERE is_active = 1
         AND name IN (
           'Antrean','Pencucian','Penyetrikaan','Pengemasan',
           'Siap Diambil','Siap Diantar','Sedang Diantar','Selesai'
         )
       ORDER BY percentage ASC, id ASC`
    );
    return res.json({ success: true, data: rows });
  } catch (err) {
    console.error('[tracking] getWorkStatuses error:', err);
    return res.status(500).json({ success: false, message: 'Gagal memuat tahapan pengerjaan.' });
  }
};
