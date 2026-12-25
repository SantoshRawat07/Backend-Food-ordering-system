import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import express from 'express';
import cors from 'cors';
import helmet from 'helmet';
import { rateLimit } from 'express-rate-limit';
import QRCode from 'qrcode';

import { PORT, PUBLIC_URL, publicUrl, CAFE, TWILIO, MIN_LEAD_MIN, IS_PROD, CORS_ORIGINS, STAFF_PIN, ADMIN_PASSWORD } from './config/config.js';
import { CATEGORIES, FEEDBACK_TAGS } from './db/data.js';
import { db, save, flushSync, UPLOAD_DIR } from './db/db.js';
import { subscribe } from './services/realtime.js';
import { login, logout, changePassword, issueTicket, requireStaff, requireAdmin as requireAdminOnly, publicUser, currentUser } from './modules/auth.js';
import { admin } from './modules/admin.js';
import { saveImage, removeUpload } from './services/uploads.js';
import './config/settings.js';
import {
  HttpError,
  getOrder,
  getTable,
  listTables,
  createOrder,
  setStatus,
  cancelOrder,
  payOrder,
  addItems,
  editItem,
  markPickedUp,
  reviewAdditions,
  verifyPayment,
  salesReport,
  submitFeedback,
  publicOrder,
  customerOrder,
  recentOrders,
  feedbackList,
  stats,
  freeTable,
  tick,
} from './modules/orders.js';

const app = express();
app.disable('x-powered-by');
// Behind a hosting proxy (Render, Railway, Fly…) the real client IP is in X-Forwarded-For; needed for per-visitor rate limits.
if (IS_PROD || process.env.TRUST_PROXY) app.set('trust proxy', Number(process.env.TRUST_PROXY || 1));
app.use(helmet({ crossOriginResourcePolicy: { policy: 'cross-origin' } }));
app.use(helmet.contentSecurityPolicy({ directives: { defaultSrc: ["'none'"], frameAncestors: ["'none'"] } }));

// Only the café's own website may call the API from a browser. In development, localhost and
// private LAN addresses (phones on the café Wi-Fi) are allowed too.
const PRIVATE_HOST = /^(localhost|127\.0\.0\.1|10\.\d+\.\d+\.\d+|192\.168\.\d+\.\d+|172\.(1[6-9]|2\d|3[01])\.\d+\.\d+)$/;
const allowedOrigins = new Set([PUBLIC_URL, ...CORS_ORIGINS]);
app.use(cors({
  origin(origin, cb) {
    if (!origin || allowedOrigins.has(origin)) return cb(null, true);
    try { if (!IS_PROD && PRIVATE_HOST.test(new URL(origin).hostname)) return cb(null, true); } catch {}
    cb(null, false);
  },
  methods: ['GET', 'POST', 'PUT', 'DELETE'],
  maxAge: 600,
}));
app.use('/api', (_req, res, next) => { res.setHeader('Cache-Control', 'no-store'); next(); }); // never cache API answers

// Access log: method, path (no query string, no body, no tokens), status, time. Only writes and failures, to keep logs small.
app.use('/api', (req, res, next) => {
  const t0 = Date.now();
  res.on('finish', () => {
    if (req.method !== 'GET' || res.statusCode >= 400) console.log(`${new Date().toISOString()} ${req.ip} ${req.method} ${req.baseUrl}${req.path} ${res.statusCode} ${Date.now() - t0}ms`);
  });
  next();
});
// Baseline flood protection for everything under /api (the café shares one Wi-Fi address, so it is generous).
app.use('/api', rateLimit({ windowMs: 5 * 60_000, limit: 3000, standardHeaders: true, legacyHeaders: false, message: { error: 'Too many requests. Please slow down.' } }));
app.use(express.json({ limit: '50kb' }));

const orderLimiter = rateLimit({ windowMs: 10 * 60_000, limit: 40, standardHeaders: true, legacyHeaders: false, message: { error: 'Too many requests. Please wait a few minutes.' } });
// Everyone in the cafe shares one Wi-Fi IP, so day-to-day order actions get a roomier limit than creating orders.
const actionLimiter = rateLimit({ windowMs: 10 * 60_000, limit: 300, standardHeaders: true, legacyHeaders: false, message: { error: 'Too many requests. Please wait a few minutes.' } });
const verifyLimiter = rateLimit({ windowMs: 10 * 60_000, limit: 60, standardHeaders: true, legacyHeaders: false, message: { error: 'Too many attempts. Please wait a few minutes.' } });
const loginLimiter = rateLimit({ windowMs: 15 * 60_000, limit: 15, standardHeaders: true, legacyHeaders: false, message: { error: 'Too many attempts. Try again later.' } });

/* ------------------------------------------------------------ QR helpers */

const qr = (text, width = 420) =>
  QRCode.toDataURL(text, { margin: 1, width, errorCorrectionLevel: 'M', color: { dark: '#4d2f1b', light: '#ffffff' } });
const wifiEscape = (s) => String(s).replace(/([\\;,:"])/g, '\\$1');
const wifiString = () =>
  `WIFI:T:${CAFE.wifi.security};S:${wifiEscape(CAFE.wifi.ssid)};${CAFE.wifi.security === 'nopass' ? '' : `P:${wifiEscape(CAFE.wifi.password)};`};`;
const tableUrl = (t) => `${publicUrl()}/t/${t.id}?k=${db.tableKeys[t.id]}`;

/* ------------------------------------------------------------ public API */

app.get('/api/health', (_req, res) => res.json({ ok: true }));

app.get('/api/config', (_req, res) => {
  res.json({
    name: CAFE.name,
    currency: CAFE.currency,
    taxRate: CAFE.taxRate,
    wifiSsid: CAFE.wifi.ssid,
    contact: CAFE.contact,
    banner: CAFE.banner.on && CAFE.banner.text ? CAFE.banner.text : null,
    minLeadMinutes: MIN_LEAD_MIN,
    feedbackTags: FEEDBACK_TAGS,
    smsMode: TWILIO.enabled ? 'live' : 'demo',
  });
});

// guests only see items that are on offer AND have a photo
// `sold` = portions ordered so far (declined/cancelled orders and declined extras don't count) - drives "best sellers".
app.get('/api/menu', (_req, res) => {
  const sold = new Map();
  for (const o of Object.values(db.orders)) {
    if (o.status === 'rejected' || o.status === 'cancelled') continue;
    for (const l of o.items) if (l.addStatus !== 'rejected') sold.set(l.itemId, (sold.get(l.itemId) || 0) + l.qty);
  }
  res.json({ categories: CATEGORIES, items: db.menu.filter((i) => i.available && i.image).map((i) => ({ ...i, sold: sold.get(i.id) || 0 })) });
});

app.get('/api/tables', (req, res) => {
  const at = req.query.at ? Date.parse(String(req.query.at)) : Date.now();
  if (Number.isNaN(at)) throw new HttpError(400, 'Invalid time.');
  res.json({ tables: listTables(at), at: new Date(at).toISOString() });
});

app.get('/api/tables/stream', (req, res) => subscribe('tables', req, res, { event: 'changed', data: {} }));

// The QR code on a table carries a secret key — verify it and tell the page which table this is.
app.get('/api/tables/:id/verify', verifyLimiter, (req, res) => {
  const table = getTable(req.params.id);
  if (!table) throw new HttpError(404, 'Table not found.');
  const key = String(req.query.k || '');
  const ok = key.length > 0 && key === db.tableKeys[table.id];
  res.json({ ok, table: ok ? table : null });
});

// The café's public "order ahead & book a table" QR — can be shared online / on socials.
app.get('/api/qr/booking', async (_req, res) => {
  const url = `${publicUrl()}/order-ahead`;
  res.json({ url, dataUrl: await qr(url) });
});

/* ------------------------------------------------------------ café photo gallery
   Staff upload photos of the real café. "photo" images hang as framed pictures in the 3D café,
   "panorama" images (360°/wide photos) become walk-in 360° views on the Explore page. */

fs.mkdirSync(UPLOAD_DIR, { recursive: true });
app.use('/uploads', express.static(UPLOAD_DIR, { index: false, maxAge: '7d', immutable: true, setHeaders: (res) => res.setHeader('X-Content-Type-Options', 'nosniff') }));

export const VIEWS = { outer: 'Outside the café', counter: 'Counter', inside: 'Inside seating', down: 'Ground-floor seating', top: 'Top-floor seating', garden: 'Garden seating' };
const galleryView = (g) => ({ id: g.id, kind: g.kind, view: g.view || null, title: g.title, url: `/uploads/${g.file}`, at: g.at });
const VIEW_ORDER = Object.keys(VIEWS);
app.get('/api/gallery', (_req, res) => res.json({
  items: [...db.gallery].sort((a, b) => ((a.view ? VIEW_ORDER.indexOf(a.view) : 99) - (b.view ? VIEW_ORDER.indexOf(b.view) : 99)) || String(a.at).localeCompare(String(b.at))).map(galleryView),
}));

app.post('/api/orders', orderLimiter, (req, res) => {
  const order = createOrder(req.body);
  res.status(201).json(customerOrder(order));
});

app.get('/api/orders/:id', (req, res) => {
  const o = getOrder(req.params.id);
  if (!o) throw new HttpError(404, 'Order not found.');
  res.json(customerOrder(o));
});

app.get('/api/orders/:id/stream', (req, res) => {
  const o = getOrder(req.params.id);
  if (!o) throw new HttpError(404, 'Order not found.');
  subscribe(`order:${o.id}`, req, res, { event: 'order', data: customerOrder(o) });
});

app.post('/api/orders/:id/cancel', actionLimiter, (req, res) => res.json(customerOrder(cancelOrder(req.params.id))));
app.post('/api/orders/:id/add-items', actionLimiter, (req, res) => res.json(customerOrder(addItems(req.params.id, req.body?.items))));
app.post('/api/orders/:id/edit-item', actionLimiter, (req, res) => res.json(customerOrder(editItem(req.params.id, req.body || {}))));
app.post('/api/orders/:id/picked-up', actionLimiter, (req, res) => res.json(customerOrder(markPickedUp(req.params.id))));
app.post('/api/orders/:id/pay', actionLimiter, (req, res) => res.json(customerOrder(payOrder(req.params.id, req.body || {}))));
app.post('/api/orders/:id/feedback', actionLimiter, (req, res) => res.json(customerOrder(submitFeedback(req.params.id, req.body))));

/* ------------------------------------------------------------ staff API */

app.post('/api/auth/login', loginLimiter, (req, res) => {
  const { token, user } = login(req.body?.username, req.body?.password, req.ip);
  res.json({ token, user });
});
app.post('/api/auth/password', loginLimiter, requireStaff, (req, res) => {
  res.json(changePassword(req.user, req.body?.current, req.body?.next));
});
app.post('/api/auth/stream-ticket', requireStaff, (req, res) => res.json({ ticket: issueTicket(req.user) }));
app.get('/api/auth/me', (req, res) => {
  const user = currentUser(req);
  if (!user) throw new HttpError(401, 'Please sign in.');
  res.json({ user: publicUser(user) });
});
app.post('/api/auth/logout', requireStaff, (req, res) => { logout(req.token); res.json({ ok: true }); });

const staff = express.Router();
staff.use(requireStaff);

staff.get('/stream', (req, res) => subscribe('staff', req, res, { event: 'hello', data: {} }));
staff.get('/orders', (_req, res) => res.json({ orders: recentOrders(), stats: stats() }));
staff.post('/orders/:id/status', (req, res) => {
  const { status, reason } = req.body || {};
  res.json(publicOrder(setStatus(req.params.id, status, { reason })));
});
staff.post('/orders/:id/review-additions', (req, res) => res.json(publicOrder(reviewAdditions(req.params.id, req.body || {}, req.user))));
staff.post('/orders/:id/verify-payment', (req, res) => res.json(publicOrder(verifyPayment(req.params.id, req.body || {}, req.user))));
staff.get('/history', (req, res) => res.json(salesReport({ days: [0, 1, 7, 30].includes(Number(req.query.days)) ? Number(req.query.days) : 7, q: req.query.q })));
staff.get('/tables', (_req, res) => res.json({ tables: listTables() }));
staff.post('/tables/:id/free', (req, res) => {
  if (!getTable(req.params.id)) throw new HttpError(404, 'Table not found.');
  res.json({ released: freeTable(req.params.id) });
});
const MAX_PER_VIEW = 3;
staff.post('/gallery', express.raw({ type: () => true, limit: '15mb' }), (req, res) => {
  const view = req.query.view ? String(req.query.view) : null;
  if (view && !VIEWS[view]) throw new HttpError(400, 'Unknown view.');
  if (view && db.gallery.filter((g) => g.view === view).length >= MAX_PER_VIEW) throw new HttpError(409, `Up to ${MAX_PER_VIEW} photos per place. Delete one first.`);
  if (db.gallery.length >= 40 + Object.keys(VIEWS).length * MAX_PER_VIEW) throw new HttpError(409, 'The gallery is full. Delete one first.');
  const file = saveImage(req.body);
  const kind = view || req.query.kind === 'panorama' ? 'panorama' : 'photo';
  const item = { id: file.split('.')[0], kind, view, title: '', file, at: new Date().toISOString() };
  db.gallery.push(item);
  save();
  res.status(201).json(galleryView(item));
});
staff.delete('/gallery/:id', (req, res) => {
  const i = db.gallery.findIndex((g) => g.id === req.params.id);
  if (i < 0) throw new HttpError(404, 'Image not found.');
  const [g] = db.gallery.splice(i, 1);
  removeUpload(g.file);
  save();
  res.json({ ok: true });
});
staff.get('/feedback', (_req, res) => res.json(feedbackList()));
staff.get('/messages', (_req, res) => res.json({ messages: db.outbox.slice(0, 60), mode: TWILIO.enabled ? 'live' : 'demo' }));
staff.get('/qr', async (_req, res) => {
  const tables = await Promise.all(
    db.tables.map(async (t) => ({ id: t.id, label: t.label, zone: t.zone, seats: t.seats, url: tableUrl(t), dataUrl: await qr(tableUrl(t)) })),
  );
  res.json({
    tables,
    wifi: { ssid: CAFE.wifi.ssid, password: CAFE.wifi.security === 'nopass' ? null : CAFE.wifi.password, dataUrl: await qr(wifiString()) },
    booking: { url: `${publicUrl()}/order-ahead`, dataUrl: await qr(`${publicUrl()}/order-ahead`) },
    cafe: CAFE.name,
  });
});
app.use('/api/staff', staff);
app.use('/api/admin', requireAdminOnly, admin);

/* ------------------------------------------------------------ errors */

app.use('/api', (_req, _res, next) => next(new HttpError(404, 'Not found.')));
app.use((err, _req, res, _next) => {
  if (err instanceof HttpError) return res.status(err.status).json({ error: err.message });
  if (err?.type === 'entity.too.large') return res.status(413).json({ error: 'That image is too large (max 15 MB).' });
  if (err?.type === 'entity.parse.failed') return res.status(400).json({ error: 'Invalid JSON.' });
  console.error(err);
  res.status(500).json({ error: 'Something went wrong on our side.' });
});

if (IS_PROD && (ADMIN_PASSWORD === 'admin123' || STAFF_PIN === '1234') && db.users.some((u) => u.mustChange && ['admin', 'staff'].includes(u.username))) {
  console.error('Refusing to start in production with the default admin/staff passwords. Set ADMIN_PASSWORD and STAFF_PIN in backend/.env.');
  process.exit(1);
}

/* ------------------------------------------------------------ production safety checks */
if (IS_PROD) {
  const problems = [];
  if (!process.env.PUBLIC_URL || !/^https:\/\//i.test(process.env.PUBLIC_URL)) problems.push('PUBLIC_URL must be set to your https:// website address.');
  if (!process.env.DB_FILE) console.warn('⚠️  DB_FILE is not set - the database lives inside the app folder. On Render/Railway/Fly use a persistent disk (e.g. DB_FILE=/var/data/db.json) or data is lost on every deploy.');
  if (!process.env.TRUST_PROXY) console.warn('⚠️  TRUST_PROXY is not set - assuming one proxy in front (correct for Render/Railway/Fly/Heroku).');
  if (problems.length) { console.error('Refusing to start in production:\n - ' + problems.join('\n - ')); process.exit(1); }
}

const server = app.listen(PORT, '0.0.0.0', () => {
  console.log(`\n🌿 ${CAFE.name} API listening on http://localhost:${PORT}`);
  console.log(`   QR codes point to ${publicUrl()}  (set PUBLIC_URL to change; re-read on every QR)`);
  console.log(`   Sign in at /login — seeded accounts: admin (ADMIN_PASSWORD) · staff (STAFF_PIN). Default passwords must be changed at first sign-in.`);
  console.log(`   SMS: ${TWILIO.enabled ? 'Twilio' : 'demo mode'}\n`);
});

// behind a load balancer: keep sockets open longer than the proxy does, and cut off slow / stuck clients
server.keepAliveTimeout = 65_000;
server.headersTimeout = 66_000;
server.requestTimeout = 60_000;

const ticker = setInterval(tick, 10_000);
function shutdown() {
  clearInterval(ticker);
  flushSync();
  server.close(() => process.exit(0));
  setTimeout(() => process.exit(0), 1000).unref();
}
process.on('SIGINT', shutdown);
process.on('SIGTERM', shutdown);
// Never lose orders on a crash: log it, save the database. (Unhandled rejections are logged; real crashes exit so the host restarts us.)
process.on('unhandledRejection', (err) => console.error('Unhandled rejection:', err));
process.on('uncaughtException', (err) => { console.error('Uncaught exception:', err); flushSync(); process.exit(1); }); // save, then let the host restart a clean process
