import crypto from 'node:crypto';
import express from 'express';
import { CATEGORIES } from '../db/data.js';
import { db, save } from '../db/db.js';
import { CAFE } from '../config/config.js';
import { HttpError, isSettled, isLive, findItem, getTable, feedbackList, publicOrder } from './orders.js';
import { publish } from '../services/realtime.js';
import { makeCredentials, publicUser, endSessionsOf, isWeak } from './auth.js';
import { saveImage, removeUpload } from '../services/uploads.js';
import { getSettings, updateSettings } from '../config/settings.js';

/** Everything under /api/admin — the router is mounted behind requireAdmin. */
export const admin = express.Router();

const bad = (m) => new HttpError(400, m);
const money = (n) => Math.round(n * 100) / 100;
const str = (v, max) => String(v ?? '').trim().slice(0, max);
const DAY = 86_400_000;

/* ================================================================ analytics */

const dayKey = (d) => `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
const counted = (o) => o.status !== 'rejected' && o.status !== 'cancelled';

admin.get('/analytics', (req, res) => {
  const days = Math.min(90, Math.max(7, Number(req.query.days) || 14));
  const start = new Date(); start.setHours(0, 0, 0, 0); start.setTime(start.getTime() - (days - 1) * DAY);
  const prevStart = new Date(start.getTime() - days * DAY);

  const series = [];
  const idx = new Map();
  for (let i = 0; i < days; i++) {
    const d = new Date(start.getTime() + i * DAY);
    idx.set(dayKey(d), series.length);
    series.push({ date: dayKey(d), orders: 0, sales: 0, paid: 0 });
  }

  const status = {};
  const items = new Map();
  const cats = new Map();
  const hours = Array.from({ length: 24 }, () => 0);
  const pay = {};
  const types = { 'dine-in': 0, preorder: 0 };
  let prevSales = 0;
  let todaySales = 0, todayOrders = 0;
  const todayKey = dayKey(new Date());

  for (const o of Object.values(db.orders)) {
    const t = new Date(o.createdAt);
    if (t < prevStart) continue;
    if (t < start) { if (counted(o)) prevSales += o.total; continue; }
    status[o.status] = (status[o.status] || 0) + 1;
    if (!counted(o)) continue;
    const i = idx.get(dayKey(t));
    if (i === undefined) continue;
    series[i].orders++; series[i].sales += o.total;
    if (isSettled(o)) { series[i].paid += o.payment.amount; pay[o.payment.method || 'counter'] = (pay[o.payment.method || 'counter'] || 0) + 1; }
    hours[t.getHours()]++;
    types[o.type]++;
    if (dayKey(t) === todayKey) { todaySales += o.total; todayOrders++; }
    for (const l of o.items) {
      if (l.addStatus === 'rejected') continue;
      const row = items.get(l.itemId) || { name: l.name, qty: 0, revenue: 0 };
      row.qty += l.qty; row.revenue += l.price * l.qty; items.set(l.itemId, row);
      const cid = findItem(l.itemId)?.category || 'other';
      cats.set(cid, (cats.get(cid) || 0) + l.price * l.qty);
    }
  }
  for (const d of series) { d.sales = money(d.sales); d.paid = money(d.paid); }

  const sales = money(series.reduce((s, d) => s + d.sales, 0));
  const orders = series.reduce((s, d) => s + d.orders, 0);
  const catName = new Map(CATEGORIES.map((c) => [c.id, c.name]));
  const fb = feedbackList();

  res.json({
    days, series,
    totals: {
      sales, orders, avgOrder: orders ? money(sales / orders) : 0,
      todaySales: money(todaySales), todayOrders,
      salesChange: prevSales ? Math.round(((sales - prevSales) / prevSales) * 100) : null,
      rating: fb.average, reviews: fb.count,
    },
    status,
    types,
    payment: pay,
    hours,
    topItems: [...items.values()].sort((a, b) => b.qty - a.qty).slice(0, 8).map((r) => ({ ...r, revenue: money(r.revenue) })),
    categories: [...cats].map(([id, revenue]) => ({ id, name: catName.get(id) || 'Other', revenue: money(revenue) })).sort((a, b) => b.revenue - a.revenue),
    demoOrders: Object.values(db.orders).filter((o) => o.demo).length,
  });
});

/* ---- demo data: so the charts can be explored on a brand-new café. Marked `demo` and removable. ---- */

const NAMES = ['Asha', 'Bikash', 'Sita', 'Ramesh', 'Anita', 'Prakash', 'Sunita', 'Nabin', 'Pooja', 'Sanjay', 'Mina', 'Dipesh', 'Kabita', 'Rohan'];

admin.post('/demo-data', (_req, res) => {
  // Fake orders would pollute real sales reports, so they are off on a live site unless explicitly allowed.
  if (process.env.NODE_ENV === 'production' && process.env.ALLOW_DEMO_DATA !== '1') throw new HttpError(403, 'Sample data is disabled on the live site.');
  const menu = db.menu.filter((i) => i.available && i.image);
  if (!menu.length || !db.tables.length) throw bad('Add menu items and tables first.');
  const pick = (a) => a[Math.floor(Math.random() * a.length)];
  const code = () => Array.from({ length: 4 }, () => 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789'[crypto.randomInt(32)]).join('');
  let made = 0;
  for (let d = 13; d >= 0; d--) {
    const weekend = [0, 6].includes(new Date(Date.now() - d * DAY).getDay());
    const n = (weekend ? 16 : 9) + Math.floor(Math.random() * 9);
    for (let k = 0; k < n; k++) {
      const at = new Date(Date.now() - d * DAY);
      // lunch and evening peaks
      const hour = pick([8, 9, 10, 11, 12, 12, 13, 13, 14, 15, 16, 17, 18, 18, 19, 19, 20]);
      at.setHours(hour, Math.floor(Math.random() * 60), 0, 0);
      if (at.getTime() > Date.now()) continue;
      const lines = Array.from({ length: 1 + Math.floor(Math.random() * 4) }, () => {
        const it = pick(menu);
        return { itemId: it.id, name: it.name, price: it.price, qty: 1 + Math.floor(Math.random() * 2), note: '', icon: it.icon };
      });
      const subtotal = money(lines.reduce((s, l) => s + l.price * l.qty, 0));
      const tax = money(subtotal * CAFE.taxRate);
      const total = money(subtotal + tax);
      const iso = at.toISOString();
      const table = pick(db.tables);
      const id = crypto.randomBytes(9).toString('base64url');
      const method = pick(['card', 'wallet', 'counter', 'card']);
      const rating = Math.random() < 0.35 ? pick([3, 4, 4, 5, 5, 5]) : null;
      db.orders[id] = {
        id, code: code(), type: Math.random() < 0.8 ? 'dine-in' : 'preorder', tableId: table.id,
        customer: { name: pick(NAMES), phone: '9800000000' }, items: lines, note: '', subtotal, tax, total,
        status: 'completed', demo: true,
        payment: { status: 'paid', method, tip: 0, amount: total, paidAt: iso, ref: 'DEMO-' + crypto.randomBytes(3).toString('hex').toUpperCase(), verified: { by: 'Sample data', at: iso, amount: total, note: '' } },
        createdAt: iso, arrivalAt: null, startCookingAt: null, prepMinutes: 8, etaAt: null,
        approvedAt: iso, preparingAt: iso, readyAt: iso, completedAt: iso, arrived: false, released: true, rejectReason: null,
        feedback: rating ? { rating, comment: '', tags: [], at: iso } : null,
        history: [{ status: 'pending', at: iso }, { status: 'completed', at: iso }],
      };
      made++;
    }
  }
  save();
  res.json({ created: made });
});

admin.delete('/demo-data', (_req, res) => {
  let n = 0;
  for (const [id, o] of Object.entries(db.orders)) if (o.demo) { delete db.orders[id]; n++; }
  save();
  publish('staff', 'refresh', {});
  res.json({ removed: n });
});

/* ================================================================ orders */

admin.delete('/orders/:id', (req, res) => {
  const o = db.orders[req.params.id];
  if (!o) throw new HttpError(404, 'Order not found.');
  if (['pending', 'approved', 'preparing', 'ready'].includes(o.status)) throw new HttpError(409, 'Finish or decline this order first.');
  delete db.orders[o.id];
  save();
  res.json({ ok: true });
});

admin.get('/orders', (_req, res) => {
  const rows = Object.values(db.orders).sort((a, b) => (a.createdAt < b.createdAt ? 1 : -1)).slice(0, 300).map(publicOrder);
  res.json({ orders: rows, total: Object.keys(db.orders).length });
});

/* ================================================================ menu */

const slug = (s) => s.toLowerCase().normalize('NFKD').replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '').slice(0, 40) || 'item';
const ICONS = ['coffee', 'cup', 'leaf', 'milk', 'citrus', 'cherry', 'egg', 'wheat', 'cookie', 'croissant', 'utensils', 'pizza', 'salad', 'soup', 'sandwich', 'cake', 'icecream', 'glass'];

function readItem(body, prev = {}) {
  const name = str(body.name ?? prev.name, 60);
  if (!name) throw bad('Give the item a name.');
  const category = body.category ?? prev.category;
  if (!CATEGORIES.some((c) => c.id === category)) throw bad('Pick a category.');
  const price = Number(body.price ?? prev.price);
  if (!Number.isFinite(price) || price < 0 || price > 100000) throw bad('Enter a valid price.');
  const prep = Number(body.prep ?? prev.prep ?? 5);
  if (!Number.isInteger(prep) || prep < 1 || prep > 90) throw bad('Prep time must be 1–90 minutes.');
  const icon = ICONS.includes(body.icon ?? prev.icon) ? (body.icon ?? prev.icon) : 'utensils';
  return {
    name, category, price: money(price), prep, icon,
    desc: str(body.desc ?? prev.desc, 140),
    veg: Boolean(body.veg ?? prev.veg),
    popular: Boolean(body.popular ?? prev.popular),
    available: Boolean(body.available ?? prev.available ?? true),
  };
}

admin.get('/menu', (_req, res) => res.json({ categories: CATEGORIES, icons: ICONS, items: db.menu }));

admin.post('/menu', (req, res) => {
  const fields = readItem(req.body || {});
  let id = slug(fields.name); let n = 2;
  while (findItem(id)) id = `${slug(fields.name)}-${n++}`;
  const item = { id, image: null, ...fields };
  db.menu.push(item);
  save();
  res.status(201).json(item);
});

admin.put('/menu/:id', (req, res) => {
  const item = findItem(req.params.id);
  if (!item) throw new HttpError(404, 'Item not found.');
  Object.assign(item, readItem(req.body || {}, item));
  save();
  res.json(item);
});

admin.delete('/menu/:id', (req, res) => {
  const i = db.menu.findIndex((m) => m.id === req.params.id);
  if (i < 0) throw new HttpError(404, 'Item not found.');
  const [gone] = db.menu.splice(i, 1);
  if (gone.image?.startsWith('/uploads/')) removeUpload(gone.image);
  save();
  res.json({ ok: true });
});

admin.post('/menu/:id/image', express.raw({ type: () => true, limit: '8mb' }), (req, res) => {
  const item = findItem(req.params.id);
  if (!item) throw new HttpError(404, 'Item not found.');
  const file = saveImage(req.body);
  if (item.image?.startsWith('/uploads/')) removeUpload(item.image);
  item.image = `/uploads/${file}`;
  save();
  res.json(item);
});

/* ================================================================ tables */

function readTable(body, prev = {}) {
  const label = str(body.label ?? prev.label, 6).toUpperCase();
  if (!label) throw bad('Give the table a short label, e.g. W4.');
  if (db.tables.some((t) => t.label === label && t.id !== prev.id)) throw bad(`Table ${label} already exists.`);
  const seats = Number(body.seats ?? prev.seats);
  if (!Number.isInteger(seats) || seats < 1 || seats > 12) throw bad('Seats must be 1–12.');
  const shape = body.shape ?? prev.shape ?? 'round';
  if (!['round', 'square', 'long'].includes(shape)) throw bad('Invalid table shape.');
  const x = Number(body.x ?? prev.x ?? 0), z = Number(body.z ?? prev.z ?? 0);
  if (!Number.isFinite(x) || !Number.isFinite(z) || Math.abs(x) > 6.4 || z < -3.6 || z > 4.8) throw bad('Place the table inside the café floor.');
  const facing = Number(body.facing ?? prev.facing ?? 0);
  if (!Number.isFinite(facing)) throw bad('Invalid direction.');
  const features = (Array.isArray(body.features) ? body.features : prev.features ?? []).map((f) => str(f, 30)).filter(Boolean).slice(0, 6);
  return { label, zone: str(body.zone ?? prev.zone, 30) || 'Café', seats, shape, x: Math.round(x * 10) / 10, z: Math.round(z * 10) / 10, facing: Math.round(facing), features, blurb: str(body.blurb ?? prev.blurb, 140) };
}

admin.get('/tables', (_req, res) => res.json({ tables: db.tables }));

admin.post('/tables', (req, res) => {
  const id = db.tables.reduce((m, t) => Math.max(m, t.id), 0) + 1;
  const table = { id, ...readTable(req.body || {}, { id }) };
  db.tables.push(table);
  db.tableKeys[id] = crypto.randomBytes(6).toString('base64url');
  save();
  publish('tables', 'changed', {});
  res.status(201).json(table);
});

admin.put('/tables/:id', (req, res) => {
  const t = getTable(req.params.id);
  if (!t) throw new HttpError(404, 'Table not found.');
  Object.assign(t, readTable(req.body || {}, t));
  save();
  publish('tables', 'changed', {});
  res.json(t);
});

admin.delete('/tables/:id', (req, res) => {
  const t = getTable(req.params.id);
  if (!t) throw new HttpError(404, 'Table not found.');
  if (Object.values(db.orders).some((o) => o.tableId === t.id && isLive(o))) throw new HttpError(409, 'This table has active orders. Free it first.');
  db.tables = db.tables.filter((x) => x.id !== t.id);
  delete db.tableKeys[t.id];
  save();
  publish('tables', 'changed', {});
  res.json({ ok: true });
});

/* ================================================================ staff accounts */

const USERNAME = /^[a-z0-9._-]{3,24}$/;

admin.get('/users', (_req, res) => res.json({ users: db.users.map(publicUser) }));

admin.post('/users', (req, res) => {
  const username = str(req.body?.username, 24).toLowerCase();
  if (!USERNAME.test(username)) throw bad('Username: 3–24 letters, numbers, dot, dash or underscore.');
  if (db.users.some((u) => u.username === username)) throw bad('That username is taken.');
  const password = String(req.body?.password ?? '');
  if (isWeak(password)) throw bad('Password must be at least 8 characters and not a common one.');
  const role = req.body?.role === 'admin' ? 'admin' : 'staff';
  const user = { id: crypto.randomBytes(5).toString('hex'), username, name: str(req.body?.name, 40) || username, role, active: true, createdAt: new Date().toISOString(), ...makeCredentials(password), mustChange: true };
  db.users.push(user);
  save();
  res.status(201).json(publicUser(user));
});

admin.put('/users/:id', (req, res) => {
  const u = db.users.find((x) => x.id === req.params.id);
  if (!u) throw new HttpError(404, 'Account not found.');
  const role = req.body?.role === 'admin' ? 'admin' : req.body?.role === 'staff' ? 'staff' : u.role;
  const active = req.body?.active === undefined ? u.active : Boolean(req.body.active);
  const losesAdmin = u.role === 'admin' && u.active && (role !== 'admin' || !active);
  if (losesAdmin && db.users.filter((x) => x.role === 'admin' && x.active).length <= 1) throw new HttpError(409, 'There must be at least one active admin.');
  if (u.id === req.user.id && !active) throw new HttpError(409, 'You cannot deactivate your own account.');
  u.name = str(req.body?.name ?? u.name, 40) || u.username;
  u.role = role; u.active = active;
  if (req.body?.password) {
    if (isWeak(req.body.password)) throw bad('Password must be at least 8 characters and not a common one.');
    Object.assign(u, makeCredentials(String(req.body.password)));
    u.mustChange = u.id !== req.user.id; // an admin-set password is temporary: the person picks their own at next sign-in
    endSessionsOf(u.id);
  }
  if (!active || losesAdmin) endSessionsOf(u.id);
  save();
  res.json(publicUser(u));
});

admin.delete('/users/:id', (req, res) => {
  const u = db.users.find((x) => x.id === req.params.id);
  if (!u) throw new HttpError(404, 'Account not found.');
  if (u.id === req.user.id) throw new HttpError(409, 'You cannot delete your own account.');
  if (u.role === 'admin' && db.users.filter((x) => x.role === 'admin' && x.active).length <= 1) throw new HttpError(409, 'There must be at least one active admin.');
  db.users = db.users.filter((x) => x.id !== u.id);
  endSessionsOf(u.id);
  save();
  res.json({ ok: true });
});

/* ================================================================ settings */

admin.get('/settings', (_req, res) => res.json(getSettings()));

admin.put('/settings', (req, res) => {
  const b = req.body || {};
  const name = str(b.name, 50);
  if (!name) throw bad('The café needs a name.');
  const taxRate = Number(b.taxRate);
  if (!Number.isFinite(taxRate) || taxRate < 0 || taxRate > 0.5) throw bad('Tax must be between 0% and 50%.');
  const currency = str(b.currency, 6);
  if (!currency) throw bad('Enter a currency label, e.g. NRs.');
  const security = ['WPA', 'WEP', 'nopass'].includes(b.wifi?.security) ? b.wifi.security : 'WPA';
  const c = b.contact || {};
  const mapUrl = str(c.mapUrl, 500);
  if (mapUrl && !/^https?:\/\//i.test(mapUrl)) throw bad('The map link must start with http:// or https://');
  const email = str(c.email, 80);
  if (email && !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) throw bad('Enter a valid email address.');
  const contact = { phone: str(c.phone, 30), email, address: str(c.address, 160), mapUrl, hours: str(c.hours, 80) };
  const banner = { on: Boolean(b.banner?.on), text: str(b.banner?.text, 140) };
  res.json(updateSettings({ name, currency, taxRate, contact, banner, wifi: { ssid: str(b.wifi?.ssid, 32), password: str(b.wifi?.password, 63), security } }));
});
