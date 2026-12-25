import crypto from 'node:crypto';
import { db, save } from '../db/db.js';
import { FEEDBACK_TAGS } from '../db/data.js';
import {
  CAFE,
  publicUrl,
  BOOKING_WINDOW_MIN,
  DINE_IN_TURNOVER_MIN,
  MIN_LEAD_MIN,
  MAX_LEAD_MIN,
  COOK_BUFFER_MIN,
} from '../config/config.js';
import { publish } from '../services/realtime.js';
import { sendSms } from '../services/notify.js';

export class HttpError extends Error {
  constructor(status, message) {
    super(message);
    this.status = status;
  }
}
const bad = (msg) => new HttpError(400, msg);

const MIN = 60_000;
const HOUR = 60 * MIN;
const money = (n) => Math.round(n * 100) / 100;
export const findItem = (id) => db.menu.find((i) => i.id === id);

export const getTable = (id) => db.tables.find((t) => t.id === Number(id));
export const getOrder = (id) => db.orders[id];

const timeStr = (iso) =>
  new Date(iso).toLocaleTimeString('en-GB', { hour: '2-digit', minute: '2-digit' });
const firstName = (o) => o.customer.name.split(/\s+/)[0];

/* ---------------------------------------------------------------- tables */

export const isLive = (o) => !o.released && o.status !== 'rejected' && o.status !== 'cancelled';

/** available | occupied | reserved — for a given moment (ms). */
export function tableStatus(table, atMs = Date.now()) {
  const now = Date.now();
  let occupied = false;
  let reserved = false;
  for (const o of Object.values(db.orders)) {
    if (o.tableId !== table.id || !isLive(o)) continue;
    if (o.type === 'dine-in') {
      if (now - Date.parse(o.createdAt) > 4 * HOUR) continue;
      if (atMs < now + DINE_IN_TURNOVER_MIN * MIN) occupied = true;
    } else {
      const arrival = Date.parse(o.arrivalAt);
      if (now - arrival > 4 * HOUR) continue;
      if (Math.abs(arrival - atMs) < BOOKING_WINDOW_MIN * MIN) reserved = true;
      if (o.arrived && atMs < now + DINE_IN_TURNOVER_MIN * MIN) occupied = true;
    }
  }
  return occupied ? 'occupied' : reserved ? 'reserved' : 'available';
}

export function listTables(atMs = Date.now()) {
  return db.tables.map((t) => ({ ...t, status: tableStatus(t, atMs) }));
}

export function freeTable(tableId) {
  let n = 0;
  for (const o of Object.values(db.orders)) {
    if (o.tableId === Number(tableId) && isLive(o) && (o.type === 'dine-in' || o.arrived)) {
      o.released = true;
      n++;
      publish(`order:${o.id}`, 'order', customerOrder(o));
    }
  }
  save();
  publish('tables', 'changed', {});
  publish('staff', 'tables', {});
  return n;
}

/* ---------------------------------------------------------------- helpers */

function normalizePhone(raw) {
  // Nepali mobile number: exactly 10 digits, starting with 97 or 98
  const s = String(raw || '').replace(/[\s-]/g, '');
  if (!/^9[78][0-9]{8}$/.test(s)) throw bad('Enter a valid 10-digit mobile number starting with 97 or 98.');
  return s;
}

function normalizeItems(raw) {
  if (!Array.isArray(raw) || raw.length === 0) throw bad('Your cart is empty.');
  if (raw.length > 30) throw bad('Too many different items in one order.');
  const merged = new Map();
  for (const line of raw) {
    const item = findItem(line?.itemId);
    if (!item || !item.available || !item.image) throw bad(`"${line?.itemId}" is not available.`);
    const qty = Number(line.qty);
    if (!Number.isInteger(qty) || qty < 1 || qty > 20) throw bad('Quantity must be between 1 and 20.');
    const note = String(line.note || '').trim().slice(0, 140);
    const key = item.id + '|' + note;
    const prev = merged.get(key);
    if (prev) prev.qty = Math.min(20, prev.qty + qty);
    else merged.set(key, { itemId: item.id, name: item.name, price: item.price, qty, note, icon: item.icon });
  }
  return [...merged.values()];
}

function kitchenLoad() {
  return Object.values(db.orders).filter((o) => o.status === 'preparing' || (o.status === 'approved' && o.type === 'dine-in')).length;
}

/** Minutes the kitchen needs for an order, including the current queue. */
export function estimatePrep(items, queue = 0) {
  const longest = Math.max(...items.map((l) => findItem(l.itemId)?.prep ?? 5));
  const qty = items.reduce((s, l) => s + l.qty, 0);
  const extra = Math.min((qty - 1) * 0.6, 8);
  return Math.max(3, Math.ceil(longest + extra + Math.min(queue, 8)));
}

function ordersAhead(o) {
  if (o.status !== 'approved' && o.status !== 'preparing') return 0;
  return Object.values(db.orders).filter(
    (x) => x.id !== o.id && (x.status === 'approved' || x.status === 'preparing') && x.createdAt < o.createdAt && (x.type === 'dine-in' || x.status === 'preparing'),
  ).length;
}

function pickupCode() {
  const alphabet = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789';
  const taken = new Set(Object.values(db.orders).filter((o) => o.status !== 'completed' && o.status !== 'rejected' && o.status !== 'cancelled').map((o) => o.code));
  for (;;) {
    let code = '';
    for (let i = 0; i < 4; i++) code += alphabet[crypto.randomInt(alphabet.length)];
    if (!taken.has(code)) return code;
  }
}

/** Money counts as income only after staff verified it (demo/sample data is pre-verified). */
export const isSettled = (o) => o.payment.status === 'paid' && Boolean(o.payment.verified);
const pendingAdditions = (o) => o.items.filter((l) => l.addStatus === 'pending').length;

/** Recompute the bill from every line the café has not declined. */
function recalc(o) {
  o.subtotal = money(o.items.filter((l) => l.addStatus !== 'rejected').reduce((s, l) => s + l.price * l.qty, 0));
  o.tax = money(o.subtotal * CAFE.taxRate);
  o.total = money(o.subtotal + o.tax);
  o.payment.tip = 0;
  o.payment.amount = o.total;
}

export function publicOrder(o) {
  const t = getTable(o.tableId);
  return {
    ...o,
    table: t ? { id: t.id, label: t.label, zone: t.zone } : null,
    ahead: ordersAhead(o),
    additionsPending: pendingAdditions(o),
  };
}

/**
 * What a customer may see of their own order. Internal staff data (who verified the payment, the payment
 * and addition logs, staff user ids, sample-data flags) never leaves the server on the public API.
 */
export function customerOrder(o) {
  const v = publicOrder(o);
  delete v.paymentLog; delete v.additionLog; delete v.demo; delete v.itemEdits; delete v.extraOrders; delete v.alertSeq; delete v.pickedUpBy;
  v.payment = { ...v.payment, verified: v.payment.verified ? { at: v.payment.verified.at } : null };
  v.items = v.items.map(({ reviewedBy, ...l }) => l); // eslint-disable-line no-unused-vars
  return v;
}

function broadcast(o) {
  save();
  publish(`order:${o.id}`, 'order', customerOrder(o));
  publish('staff', 'order', publicOrder(o));
  publish('tables', 'changed', {});
}

/* ---------------------------------------------------------------- create */

export function createOrder(body) {
  const type = body?.type;
  if (type !== 'dine-in' && type !== 'preorder') throw bad('Invalid order type.');
  const table = getTable(body.tableId);
  if (!table) throw bad('Unknown table.');

  const name = String(body.customer?.name || '').trim().slice(0, 60);
  if (!name) throw bad('Please tell us your name.');
  const phone = normalizePhone(body.customer?.phone);
  // Each order can trigger SMS texts, so cap how many open orders one phone number may have (anti-spam).
  const open = Object.values(db.orders).filter((o) => o.customer.phone === phone && ['pending', 'approved', 'preparing', 'ready'].includes(o.status)).length;
  if (open >= 4) throw new HttpError(429, 'You already have several open orders. Please wait for them to finish.');
  const items = normalizeItems(body.items);
  const note = String(body.note || '').trim().slice(0, 300);

  let arrivalAt = null;
  let inCafe = false;
  if (type === 'dine-in') {
    if (!body.tableKey || body.tableKey !== db.tableKeys[table.id]) {
      throw new HttpError(403, 'This table QR code is not valid. Please scan the code on your table again.');
    }
  } else {
    // customer is already in the café: the table is wanted right now, no arrival time needed
    const atCafe = body.atCafe === true;
    inCafe = atCafe;
    const arrival = atCafe ? Date.now() : Date.parse(body.arrivalAt);
    if (Number.isNaN(arrival)) throw bad('Please choose when you will arrive.');
    const lead = (arrival - Date.now()) / MIN;
    if (!atCafe && lead < MIN_LEAD_MIN) throw bad(`Please pick an arrival time at least ${MIN_LEAD_MIN} minutes from now.`);
    if (lead > MAX_LEAD_MIN) throw bad('We can only take orders up to 24 hours ahead.');
    if (tableStatus(table, arrival) !== 'available') {
      throw new HttpError(409, `Table ${table.label} is no longer free at that time. Please pick another table.`);
    }
    arrivalAt = new Date(arrival).toISOString();
  }

  const subtotal = money(items.reduce((s, l) => s + l.price * l.qty, 0));
  const tax = money(subtotal * CAFE.taxRate);
  const total = money(subtotal + tax);
  const now = new Date().toISOString();

  const order = {
    id: crypto.randomBytes(9).toString('base64url'),
    code: pickupCode(),
    type,
    tableId: table.id,
    customer: { name, phone },
    items,
    note,
    subtotal,
    tax,
    total,
    status: 'pending',
    payment: { status: 'unpaid', method: null, tip: 0, amount: total, paidAt: null, ref: null },
    createdAt: now,
    arrivalAt,
    startCookingAt: null,
    prepMinutes: estimatePrep(items, kitchenLoad()),
    etaAt: null,
    approvedAt: null,
    preparingAt: null,
    readyAt: null,
    completedAt: null,
    atCafe: inCafe, // already in the café when ordering — there is no "I'm here" check-in step
    arrived: inCafe,
    arrivedAt: inCafe ? now : null,
    released: false,
    rejectReason: null,
    feedback: null,
    history: [{ status: 'pending', at: now }],
  };
  // Pay now (card / wallet) or pay later (at the counter, or from the phone once approved).
  // Payment always happens at the end, once the food is ready (see payOrder).
  order.payment.intent = 'later';
  db.orders[order.id] = order;
  broadcast(order);

  if (type === 'preorder') {
    sendSms(
      phone,
      `${CAFE.name}: Hi ${firstName(order)}, we got your order ${order.code} for ${timeStr(arrivalAt)} (table ${table.label}). We'll confirm shortly. Track it: ${publicUrl()}/order/${order.id}`,
      order.id,
    );
  }
  return order;
}

/* ---------------------------------------------------------------- lifecycle */

const FLOW = {
  pending: ['approved', 'rejected'],
  approved: ['preparing', 'rejected'],
  preparing: ['ready'],
  ready: ['completed'],
};

export function setStatus(id, to, { reason = '' } = {}) {
  const o = getOrder(id);
  if (!o) throw new HttpError(404, 'Order not found.');
  if (!FLOW[o.status]?.includes(to)) throw new HttpError(409, `Cannot move an order from "${o.status}" to "${to}".`);
  if ((to === 'ready' || to === 'completed') && pendingAdditions(o)) throw new HttpError(409, 'The customer added new food — approve or decline it first.');
  const now = new Date();
  const iso = now.toISOString();
  o.status = to;
  o.history.push({ status: to, at: iso });

  if (to === 'approved') {
    o.approvedAt = iso;
    o.prepMinutes = estimatePrep(o.items, kitchenLoad());
    if (o.type === 'preorder') {
      // start cooking so the food comes out just as the customer walks in
      const arrival = Date.parse(o.arrivalAt);
      const start = Math.max(now.getTime(), arrival - (o.prepMinutes + COOK_BUFFER_MIN) * MIN);
      o.startCookingAt = new Date(start).toISOString();
      o.etaAt = new Date(Math.max(arrival - COOK_BUFFER_MIN * MIN, start + o.prepMinutes * MIN)).toISOString();
      sendSms(
        o.customer.phone,
        `${CAFE.name}: Hi ${firstName(o)}, order ${o.code} is confirmed for ${timeStr(o.arrivalAt)}. We'll start cooking at ${timeStr(o.startCookingAt)} so it's fresh when you arrive. Table ${getTable(o.tableId).label} is yours.`,
        o.id,
      );
    } else {
      o.etaAt = new Date(now.getTime() + o.prepMinutes * MIN).toISOString();
      sendSms(o.customer.phone, `${CAFE.name}: Hi ${firstName(o)}, order ${o.code} is confirmed and sent to the kitchen. Ready in about ${o.prepMinutes} min.`, o.id);
    }
  }
  if (to === 'preparing') {
    o.preparingAt = iso;
    o.etaAt = new Date(now.getTime() + o.prepMinutes * MIN).toISOString();
  }
  if (to === 'ready') {
    o.readyAt = iso;
    o.etaAt = null;
    const where = o.type === 'preorder' ? `It's waiting for you at table ${getTable(o.tableId).label}.` : `Please pick it up at the counter (table ${getTable(o.tableId).label}).`;
    sendSms(o.customer.phone, `${CAFE.name}: Hi ${firstName(o)}, your order ${o.code} is ready! ${where} Enjoy!`, o.id);
  }
  if (to === 'completed') {
    o.completedAt = iso;
    releaseIfSettled(o);
  }
  if (to === 'rejected') {
    if (o.payment.status === 'paid') o.payment.status = 'refunded';
    o.rejectReason = String(reason || 'The kitchen cannot make this order right now.').slice(0, 200);
    o.etaAt = null;
    sendSms(o.customer.phone, `${CAFE.name}: Sorry ${firstName(o)}, we can't take order ${o.code}. ${o.rejectReason}`, o.id);
  }
  broadcast(o);
  return o;
}

export function cancelOrder(id) {
  const o = getOrder(id);
  if (!o) throw new HttpError(404, 'Order not found.');
  if (o.status !== 'pending') throw new HttpError(409, 'This order has already been accepted. Please ask the staff to cancel it.');
  o.status = 'cancelled';
  if (o.payment.status === 'paid') o.payment.status = 'refunded';
  o.history.push({ status: 'cancelled', at: new Date().toISOString() });
  broadcast(o);
  return o;
}

/**
 * Add more food to an order that is still open — no new table, no new payment. The bill simply grows
 * and the customer pays once, at the end. Items are flagged `added` so the kitchen sees what is new.
 */
/**
 * Change the quantity of (or remove, with qty 0) food the customer added that the café has not reviewed yet.
 * Once staff approve or decline an addition it is locked and the customer can no longer change it.
 */
export function editItem(id, { index, itemId, qty } = {}) {
  const o = getOrder(id);
  if (!o) throw new HttpError(404, 'Order not found.');
  if (!['pending', 'approved', 'preparing', 'ready'].includes(o.status)) throw new HttpError(409, 'This order is finished.');
  if (o.payment.status === 'paid') throw new HttpError(409, 'This order is already paid.');
  const i = Number(index);
  const line = Number.isInteger(i) ? o.items[i] : null;
  if (!line || line.itemId !== itemId) throw bad('That item is no longer in your order.');
  if (o.status !== 'pending' && line.addStatus !== 'pending') throw new HttpError(409, 'The café has already answered this item, so it can no longer be changed. Ask the staff.');
  const q = Number(qty);
  if (!Number.isInteger(q) || q < 0 || q > 20) throw bad('Quantity must be between 0 and 20.');
  if (q === 0) {
    if (o.items.filter((l) => l.addStatus !== 'rejected').length === 1) throw bad('An order needs at least one item — cancel the order instead.');
    o.items.splice(i, 1);
  } else {
    line.qty = q;
  }
  line.edited = true;
  recalc(o);
  o.itemEdits = (o.itemEdits || 0) + 1;
  o.alertSeq = (o.alertSeq || 0) + 1; // nudges the staff dashboard
  o.additionLog = [...(o.additionLog || []), { at: new Date().toISOString(), text: q === 0 ? `Customer removed ${line.name}` : `Customer changed ${line.name} to ×${q}` }].slice(-30);
  broadcast(o);
  return o;
}

export function addItems(id, rawItems) {
  const o = getOrder(id);
  if (!o) throw new HttpError(404, 'Order not found.');
  if (!['pending', 'approved', 'preparing', 'ready'].includes(o.status)) throw new HttpError(409, 'This order is finished — please start a new order.');
  if (o.payment.status === 'paid') throw new HttpError(409, 'This order is already paid. Please place a new order for the extra food.');
  const fresh = normalizeItems(rawItems);
  if (o.items.length + fresh.length > 40) throw bad('Too many different items in one order.');
  const now = new Date().toISOString();
  for (const line of fresh) {
    // while the whole order is still waiting for approval, extra food just joins it
    const same = o.status === 'pending' && o.items.find((l) => l.itemId === line.itemId && (l.note || '') === line.note);
    if (same) same.qty = Math.min(20, same.qty + line.qty);
    else if (o.status === 'pending') o.items.push({ ...line });
    else o.items.push({ ...line, added: true, addedAt: now, addStatus: 'pending' });
  }
  recalc(o);
  o.extraOrders = (o.extraOrders || 0) + 1;
  o.alertSeq = (o.alertSeq || 0) + 1; // the staff dashboard beeps for this
  o.additionLog = [...(o.additionLog || []), { at: now, text: `Customer added ${fresh.map((l) => `${l.qty}× ${l.name}`).join(', ')}` }].slice(-30);
  broadcast(o);
  return o;
}

/**
 * Staff answer the food a customer added: approve it (the kitchen cooks it) or decline it
 * ("not on the menu today"). Either way the customer is told, and the lines become locked.
 */
export function reviewAdditions(id, { decision, index, reason } = {}, user) {
  const o = getOrder(id);
  if (!o) throw new HttpError(404, 'Order not found.');
  if (!['approve', 'reject'].includes(decision)) throw bad('Choose approve or decline.');
  const targets = o.items.map((l, i) => [l, i]).filter(([l, i]) => l.addStatus === 'pending' && (index === undefined || index === null || Number(index) === i));
  if (!targets.length) throw new HttpError(409, 'There is nothing waiting for approval on this order.');
  const now = new Date().toISOString();
  const why = String(reason || '').trim().slice(0, 140) || 'Not available on the menu today';
  for (const [l] of targets) {
    l.addStatus = decision === 'approve' ? 'approved' : 'rejected';
    l.reviewedAt = now; l.reviewedBy = user?.name || 'Staff';
    if (decision === 'reject') l.rejectReason = why;
  }
  recalc(o);
  const names = targets.map(([l]) => `${l.qty}× ${l.name}`).join(', ');
  if (decision === 'approve') {
    const extraPrep = estimatePrep(targets.map(([l]) => l), kitchenLoad());
    if (o.status === 'ready') { // back to the kitchen for the extra food
      o.status = 'preparing'; o.history.push({ status: 'preparing', at: now }); o.readyAt = null;
    }
    if (o.status === 'preparing') o.etaAt = new Date(Date.now() + extraPrep * MIN).toISOString();
    o.prepMinutes = Math.max(o.prepMinutes || 0, extraPrep);
    sendSms(o.customer.phone, `${CAFE.name}: Hi ${firstName(o)}, your extra food was approved and is being made: ${names}.`, o.id);
  } else {
    sendSms(o.customer.phone, `${CAFE.name}: Sorry ${firstName(o)}, we can't make ${names} for order ${o.code}. ${why}.`, o.id);
  }
  o.additionLog = [...(o.additionLog || []), { at: now, text: `${user?.name || 'Staff'} ${decision === 'approve' ? 'approved' : 'declined'} ${names}${decision === 'reject' ? ` (${why})` : ''}` }].slice(-30);
  broadcast(o);
  return o;
}

/** The customer confirms they have their food — accepted automatically, no staff approval needed. */
export function markPickedUp(id) {
  const o = getOrder(id);
  if (!o) throw new HttpError(404, 'Order not found.');
  if (o.status === 'completed') return o;
  if (o.status !== 'ready') throw new HttpError(409, 'Your food is not ready yet.');
  o.pickedUpBy = 'customer';
  return setStatus(id, 'completed');
}

function releaseIfSettled(o) {
  // the table is only given back once staff have verified the money — a customer's own "I've paid" is not enough
  if (o.status === 'completed' && o.payment.status === 'paid' && o.payment.verified) o.released = true;
}

/** Move scheduled order-ahead orders into the kitchen when it is time to cook. */
export function tick() {
  const now = Date.now();
  for (const o of Object.values(db.orders)) {
    if (o.status === 'approved' && o.type === 'preorder' && o.startCookingAt && Date.parse(o.startCookingAt) <= now) {
      try {
        setStatus(o.id, 'preparing');
      } catch {}
    }
    // "I'm already in the cafe" orders cannot be verified remotely, so one that staff have not
    // confirmed within 10 minutes is dropped — a fake one cannot hold a table for long.
    if (o.status === 'pending' && o.atCafe && now - Date.parse(o.createdAt) > 10 * MIN) {
      try {
        setStatus(o.id, 'rejected', { reason: 'Not confirmed by staff in time — please order again or ask at the counter.' });
      } catch {}
    }
  }
}

/* ---------------------------------------------------------------- payment, arrival, feedback */

const PAY_METHODS = ['wallet', 'counter'];

export function payOrder(id, { method, tip } = {}) {
  const o = getOrder(id);
  if (!o) throw new HttpError(404, 'Order not found.');
  if (pendingAdditions(o)) throw new HttpError(409, 'Waiting for the café to approve the food you added — then you can pay.');
  if (o.status !== 'completed') throw new HttpError(409, 'You pay at the end — after you have picked up and enjoyed your meal.');
  if (o.payment.status === 'paid') throw new HttpError(409, 'This order is already paid.');
  if (!PAY_METHODS.includes(method)) throw bad('Choose a payment method: digital wallet or visit the counter.');
  const tipAmount = money(Number(tip) || 0);
  if (tipAmount < 0 || tipAmount > o.subtotal) throw bad('Invalid tip amount.');

  o.payment.method = method;
  o.payment.tip = tipAmount;
  o.payment.amount = money(o.total + tipAmount);
  if (method === 'counter') {
    o.payment.status = 'cash-due';
  } else {
    // ─── Payment gateway hook ───────────────────────────────────────────────
    // Demo mode: the payment succeeds instantly. To go live, create a Stripe /
    // Razorpay / eSewa / Khalti payment intent here and only mark the order paid
    // from the provider's webhook.
    o.payment.status = 'paid';
    o.payment.paidAt = new Date().toISOString();
    o.payment.ref = 'PAY-' + crypto.randomBytes(4).toString('hex').toUpperCase();
    o.paymentLog ||= [];
    o.paymentLog.push({ at: o.payment.paidAt, by: 'Customer', event: `Paid ${money(o.payment.amount)} by digital wallet` });
  }
  releaseIfSettled(o);
  broadcast(o);
  return o;
}

export function markPaidAtCounter(id) {
  const o = getOrder(id);
  if (!o) throw new HttpError(404, 'Order not found.');
  if (o.payment.status === 'paid') return o;
  o.payment.method = o.payment.method || 'counter';
  o.payment.status = 'paid';
  o.payment.amount = money(o.total + (o.payment.tip || 0));
  o.payment.paidAt = new Date().toISOString();
  o.payment.ref = 'CNT-' + crypto.randomBytes(4).toString('hex').toUpperCase();
  releaseIfSettled(o);
  broadcast(o);
  return o;
}

const RECEIVED_AS = ['cash', 'card', 'wallet', 'qr'];

/**
 * Staff check the customer's payment (amount + reference) before the customer leaves.
 * - Already paid online: staff confirm the reference/amount they see.
 * - Not paid yet: staff record how the money was received (cash / card machine / wallet / QR) and verify in one step.
 */
export function verifyPayment(id, { receivedAs, note } = {}, user) {
  const o = getOrder(id);
  if (!o) throw new HttpError(404, 'Order not found.');
  if (['rejected', 'cancelled'].includes(o.status)) throw new HttpError(409, 'This order was not accepted, so there is no payment to verify.');
  if (o.status === 'pending') throw new HttpError(409, 'Approve the order first.');
  if (o.payment.verified) return o;
  const now = new Date().toISOString();
  o.paymentLog ||= [];
  if (o.payment.status !== 'paid') {
    if (!RECEIVED_AS.includes(receivedAs)) throw bad('Choose how the customer paid: cash, card, wallet or QR.');
    o.payment.method = receivedAs === 'cash' ? 'counter' : receivedAs === 'qr' ? 'wallet' : receivedAs;
    o.payment.receivedAs = receivedAs;
    o.payment.status = 'paid';
    o.payment.amount = money(o.total + (o.payment.tip || 0));
    o.payment.paidAt = now;
    o.payment.ref = o.payment.ref || 'CNT-' + crypto.randomBytes(4).toString('hex').toUpperCase();
    o.paymentLog.push({ at: now, by: user?.name || 'Staff', event: `Received ${money(o.payment.amount)} by ${receivedAs}` });
  }
  o.payment.verified = {
    by: user?.name || 'Staff', byId: user?.id || null, at: now, amount: o.payment.amount,
    note: String(note || '').trim().slice(0, 200),
  };
  o.paymentLog.push({ at: now, by: user?.name || 'Staff', event: `Verified payment ${o.payment.ref || ''} (${money(o.payment.amount)})${o.payment.verified.note ? ` — ${o.payment.verified.note}` : ''}` });
  releaseIfSettled(o);
  broadcast(o);
  return o;
}

export function markArrived(id) {
  const o = getOrder(id);
  if (!o) throw new HttpError(404, 'Order not found.');
  if (o.type !== 'preorder') throw bad('Only reservations can check in.');
  if (o.arrived) return o;
  if (!['approved', 'preparing', 'ready'].includes(o.status)) throw new HttpError(409, 'Your order is not active yet.');
  o.arrived = true;
  o.arrivedAt = new Date().toISOString();
  broadcast(o);
  return o;
}

export function submitFeedback(id, { rating, comment, tags } = {}) {
  const o = getOrder(id);
  if (!o) throw new HttpError(404, 'Order not found.');
  if (o.status !== 'completed' || !o.payment.verified) throw new HttpError(409, 'Feedback opens after the café has confirmed your payment.');
  if (o.feedback) throw new HttpError(409, 'Thanks — you already sent feedback for this order.');
  const r = Number(rating);
  if (!Number.isInteger(r) || r < 1 || r > 5) throw bad('Please choose a rating from 1 to 5.');
  o.feedback = {
    rating: r,
    comment: String(comment || '').trim().slice(0, 500),
    tags: (Array.isArray(tags) ? tags : []).filter((t) => FEEDBACK_TAGS.includes(t)).slice(0, 7),
    at: new Date().toISOString(),
  };
  broadcast(o);
  return o;
}

/* ---------------------------------------------------------------- staff views */

export function recentOrders() {
  const cutoff = Date.now() - 24 * HOUR;
  return Object.values(db.orders)
    .filter((o) => Date.parse(o.createdAt) > cutoff || isLive(o))
    .sort((a, b) => (a.createdAt < b.createdAt ? 1 : -1))
    .map(publicOrder);
}

export function feedbackList() {
  const rows = Object.values(db.orders)
    .filter((o) => o.feedback)
    .sort((a, b) => (a.feedback.at < b.feedback.at ? 1 : -1))
    .map((o) => ({ orderId: o.id, code: o.code, name: o.customer.name, table: getTable(o.tableId)?.label, ...o.feedback }));
  const avg = rows.length ? Math.round((rows.reduce((s, r) => s + r.rating, 0) / rows.length) * 10) / 10 : null;
  const breakdown = [1, 2, 3, 4, 5].map((n) => rows.filter((r) => r.rating === n).length);
  return { rows: rows.slice(0, 100), average: avg, count: rows.length, breakdown };
}

export function stats() {
  const start = new Date();
  start.setHours(0, 0, 0, 0);
  const today = Object.values(db.orders).filter((o) => Date.parse(o.createdAt) >= start.getTime());
  const paid = today.filter(isSettled);
  return {
    ordersToday: today.filter((o) => o.status !== 'rejected' && o.status !== 'cancelled').length,
    revenueToday: money(paid.reduce((s, o) => s + o.payment.amount, 0)),
    pending: Object.values(db.orders).filter((o) => o.status === 'pending').length,
    activeTables: listTables().filter((t) => t.status !== 'available').length,
    tables: db.tables.length,
    rating: feedbackList().average,
  };
}

/* ---------------------------------------------------------------- staff: sales summary & customer history */

const counted = (o) => o.status !== 'rejected' && o.status !== 'cancelled';

/** days: 1 = today, 7, 30, 0 = all time. */
export function salesReport({ days = 7, q = '' } = {}) {
  const start = new Date(); start.setHours(0, 0, 0, 0);
  const from = days > 0 ? start.getTime() - (days - 1) * 24 * HOUR : 0;
  const needle = String(q || '').trim().toLowerCase();
  const all = Object.values(db.orders).filter((o) => Date.parse(o.createdAt) >= from);
  const inRange = all
    .filter((o) => !needle || `${o.code} ${o.customer.name} ${o.customer.phone} ${getTable(o.tableId)?.label || ''} ${o.items.map((l) => l.name).join(' ')}`.toLowerCase().includes(needle))
    .sort((a, b) => (a.createdAt < b.createdAt ? 1 : -1));

  const claimed = all.filter((o) => o.payment.status === 'paid');   // customer says paid
  const paid = claimed.filter(isSettled);                              // staff confirmed — only this counts as income
  const income = money(paid.reduce((s, o) => s + o.payment.amount, 0));
  const byMethod = {};
  for (const o of paid) { const m = o.payment.receivedAs || o.payment.method || 'counter'; byMethod[m] = money((byMethod[m] || 0) + o.payment.amount); }
  const goodOrders = all.filter(counted);
  const dueOrders = goodOrders.filter((o) => o.payment.status !== 'paid');

  const foods = new Map();
  for (const o of goodOrders) for (const l of o.items) {
    if (l.addStatus === 'rejected') continue;
    const r = foods.get(l.itemId) || { itemId: l.itemId, name: l.name, qty: 0, revenue: 0 };
    r.qty += l.qty; r.revenue += l.price * l.qty; foods.set(l.itemId, r);
  }

  const customers = new Map();
  for (const o of inRange.filter(counted)) {
    const key = o.customer.phone.replace(/\D/g, '') || o.customer.name.toLowerCase();
    const c = customers.get(key) || { name: o.customer.name, phone: o.customer.phone, orders: 0, spent: 0, lastAt: o.createdAt, foods: new Map(), orderIds: [] };
    c.orders++; c.orderIds.push(o.id);
    if (isSettled(o)) c.spent += o.payment.amount;
    if (o.createdAt > c.lastAt) { c.lastAt = o.createdAt; c.name = o.customer.name; }
    for (const l of o.items) if (l.addStatus !== 'rejected') c.foods.set(l.name, (c.foods.get(l.name) || 0) + l.qty);
    customers.set(key, c);
  }

  return {
    days,
    summary: {
      income,
      orders: goodOrders.length,
      avgOrder: goodOrders.length ? money(goodOrders.reduce((s, o) => s + o.total, 0) / goodOrders.length) : 0,
      verifiedCount: paid.length,
      awaitingVerification: claimed.filter((o) => !o.payment.verified).length,
      unpaidCount: dueOrders.length,
      unpaidAmount: money(dueOrders.reduce((s, o) => s + o.total, 0)),
      refunded: money(all.filter((o) => o.payment.status === 'refunded').reduce((s, o) => s + o.total, 0)),
      customers: customers.size,
    },
    byMethod,
    topFoods: [...foods.values()].sort((a, b) => b.qty - a.qty).slice(0, 10).map((r) => ({ ...r, revenue: money(r.revenue) })),
    customers: [...customers.values()]
      .sort((a, b) => (a.lastAt < b.lastAt ? 1 : -1)).slice(0, 100)
      .map((c) => ({ name: c.name, phone: c.phone, orders: c.orders, spent: money(c.spent), lastAt: c.lastAt, favourites: [...c.foods].sort((a, b) => b[1] - a[1]).slice(0, 3).map(([name, qty]) => ({ name, qty })), orderIds: c.orderIds })),
    orders: inRange.slice(0, 300).map(publicOrder),
    totalMatching: inRange.length,
  };
}
