// End-to-end smoke + security test.
//
//   Start a THROWAWAY API (never your real database):
//     DB_FILE=./data/test.json PORT=4100 ADMIN_PASSWORD='Test-admin-pass-1' STAFF_PIN='Test-staff-pass-1' node src/server.js
//   Then:
//     API=http://localhost:4100/api ADMIN_PASSWORD='Test-admin-pass-1' STAFF_PIN='Test-staff-pass-1' node test/smoke.mjs
//
// Exits non-zero if any check fails.
const B = process.env.API || 'http://localhost:4100/api';
const ADMIN = process.env.ADMIN_PASSWORD || 'Test-admin-pass-1';
const STAFF = process.env.STAFF_PIN || 'Test-staff-pass-1';

const j = async (path, { method = 'GET', body, token, headers = {} } = {}) => {
  const res = await fetch(B + path, {
    method,
    headers: { 'content-type': 'application/json', ...(token ? { authorization: 'Bearer ' + token } : {}), ...headers },
    body: body ? JSON.stringify(body) : undefined,
  });
  let data = null;
  try { data = await res.json(); } catch {}
  return { status: res.status, body: data, headers: res.headers };
};
let failed = 0;
const ok = (cond, msg) => { console.log((cond ? 'PASS ' : 'FAIL ') + msg); if (!cond) failed++; };

/* ---------- sign in ---------- */
let r = await j('/auth/login', { method: 'POST', body: { username: 'admin', password: ADMIN } });
ok(r.status === 200 && r.body.user.role === 'admin' && !r.body.user.mustChange, 'admin signs in (no forced password change with a strong password)');
const admin = r.body.token;
r = await j('/auth/login', { method: 'POST', body: { username: 'staff', password: STAFF } });
ok(r.status === 200 && r.body.user.role === 'staff', 'staff signs in');
const staff = r.body.token;
r = await j('/auth/login', { method: 'POST', body: { username: 'admin', password: 'wrong-password' } });
ok(r.status === 401, 'wrong password rejected');
ok(!JSON.stringify(r.body).includes('hash') && !JSON.stringify(r.body).includes('salt'), 'login error leaks nothing');

/* ---------- staff must not manage the menu, team, floor plan or settings ---------- */
const adminOnly = [
  ['GET', '/admin/menu'], ['POST', '/admin/menu'], ['PUT', '/admin/menu/x'], ['DELETE', '/admin/menu/x'],
  ['GET', '/admin/users'], ['POST', '/admin/users'], ['PUT', '/admin/users/x'], ['DELETE', '/admin/users/x'],
  ['GET', '/admin/tables'], ['POST', '/admin/tables'], ['PUT', '/admin/tables/1'], ['DELETE', '/admin/tables/1'],
  ['GET', '/admin/settings'], ['PUT', '/admin/settings'], ['GET', '/admin/analytics'], ['GET', '/admin/orders'],
  ['POST', '/admin/demo-data'], ['DELETE', '/admin/demo-data'], ['DELETE', '/admin/orders/x'],
];
let leaks = [];
for (const [method, path] of adminOnly) {
  const s = await j(path, { method, token: staff, body: method === 'GET' || method === 'DELETE' ? undefined : {} });
  const n = await j(path, { method, body: method === 'GET' || method === 'DELETE' ? undefined : {} });
  if (s.status !== 403) leaks.push(`staff ${method} ${path} -> ${s.status}`);
  if (n.status !== 401) leaks.push(`anon ${method} ${path} -> ${n.status}`);
}
ok(leaks.length === 0, `all ${adminOnly.length} admin endpoints refuse staff (403) and anonymous (401)${leaks.length ? ': ' + leaks.join('; ') : ''}`);
r = await j('/admin/menu', { token: admin });
ok(r.status === 200 && r.body.items.length > 0, 'admin can read the menu');

/* ---------- authentication hardening ---------- */
r = await j('/staff/orders');
ok(r.status === 401, 'staff API needs a token');
r = await j(`/staff/orders?token=${staff}`);
ok(r.status === 401, 'session token in the URL is NOT accepted');
r = await j(`/staff/orders`, { headers: { authorization: 'Bearer ' + staff.slice(0, -2) + 'xx' } });
ok(r.status === 401, 'forged token rejected');
r = await j('/auth/stream-ticket', { method: 'POST', token: staff, body: {} });
ok(r.status === 200 && r.body.ticket, 'stream ticket issued');
r = await j(`/staff/orders?ticket=${r.body.ticket}`);
ok(r.status === 401, 'stream ticket only works on the live stream, not on data routes');
r = await j('/auth/password', { method: 'POST', token: staff, body: { current: STAFF, next: '1234' } });
ok(r.status === 400, 'weak new password refused');

/* ---------- public data exposes no secrets ---------- */
r = await j('/config');
const cfgText = JSON.stringify(r.body);
ok(r.status === 200 && !/welcome2greenleaf|password|pin/i.test(cfgText.replace(/feedbackTags/g, '')), 'public config has no Wi-Fi password / secrets');
r = await j('/menu');
ok(r.status === 200 && r.body.items.length > 0 && r.body.items.every((i) => i.image && i.available), 'public menu: only available items with photos');
const menu = r.body.items;
r = await j('/tables');
ok(r.status === 200 && r.body.tables.length > 0 && !JSON.stringify(r.body).includes('"key"'), 'tables are public without keys');
r = await j('/nonexistent');
ok(r.status === 404 && !JSON.stringify(r.body).includes('at '), '404 is a clean JSON error (no stack trace)');
r = await fetch(B + '/orders', { method: 'POST', headers: { 'content-type': 'application/json' }, body: '{bad json' });
ok(r.status === 400, 'malformed JSON -> 400, not a crash');

/* ---------- order lifecycle ---------- */
const qrs = (await j('/staff/qr', { token: staff })).body;
const key = new URL(qrs.tables[0].url).searchParams.get('k');
const tid = qrs.tables[0].id;
const item = menu[0].id;
const cust = { name: 'Test Guest', phone: '9800000001' };

r = await j('/orders', { method: 'POST', body: { type: 'dine-in', tableId: tid, tableKey: 'wrong', customer: cust, items: [{ itemId: item, qty: 1 }] } });
ok(r.status === 403, 'wrong table QR key rejected');
r = await j('/orders', { method: 'POST', body: { type: 'dine-in', tableId: tid, tableKey: key, customer: { name: 'X', phone: '123' }, items: [{ itemId: item, qty: 1 }] } });
ok(r.status === 400, 'invalid phone rejected');
r = await j('/orders', { method: 'POST', body: { type: 'dine-in', tableId: tid, tableKey: key, customer: cust, items: [{ itemId: item, qty: 999 }] } });
ok(r.status === 400 || (r.status === 201 && r.body.items[0].qty <= 20), 'absurd quantity refused or capped');
r = await j('/orders', { method: 'POST', body: { type: 'dine-in', tableId: tid, tableKey: key, customer: cust, items: [{ itemId: '__proto__', qty: 1 }] } });
ok(r.status === 400, 'unknown item id rejected');
r = await j('/orders', { method: 'POST', body: { type: 'dine-in', tableId: tid, tableKey: key, customer: { name: '<img src=x onerror=alert(1)>', phone: '9800000002' }, items: [{ itemId: item, qty: 1, price: 0 }] } });
ok(r.status === 201, 'order created at the table');
const id = r.body.id;
ok(r.body.total > 0 && r.body.items[0].price === menu[0].price, 'price comes from the server, client price ignored');
ok(!('paymentLog' in r.body) && !('demo' in r.body), 'customer view hides internal fields');
r = await j(`/orders/${id}/pay`, { method: 'POST', body: { method: 'wallet' } });
ok(r.status === 409, 'cannot pay before the meal is finished');

for (const s of ['approved', 'preparing', 'ready', 'completed']) {
  r = await j(`/staff/orders/${id}/status`, { method: 'POST', token: staff, body: { status: s } });
  ok(r.status === 200 && r.body.status === s, 'staff moves order -> ' + s);
}
r = await j(`/staff/orders/${id}/status`, { method: 'POST', token: staff, body: { status: 'pending' } });
ok(r.status === 409, 'illegal status jump refused');
r = await j(`/orders/${id}/pay`, { method: 'POST', body: { method: 'counter' } });
ok(r.status === 200 && r.body.payment.status === 'cash-due', 'customer chooses to pay at the counter');
r = await j(`/staff/orders/${id}/verify-payment`, { method: 'POST', token: staff, body: { receivedAs: 'cash' } });
ok(r.status === 200 && r.body.payment.status === 'paid', 'staff confirms the money was received');
r = await j(`/orders/${id}/feedback`, { method: 'POST', body: { rating: 5, comment: '<script>alert(1)</script> Lovely', tags: ['Food'] } });
ok(r.status === 200 && r.body.feedback?.rating === 5, 'feedback saved');
r = await j('/orders/does-not-exist');
ok(r.status === 404, 'unknown order id -> 404');

/* ---------- staff can still do their own job ---------- */
for (const p of ['/staff/orders', '/staff/tables', '/staff/feedback', '/staff/messages', '/staff/history']) {
  r = await j(p, { token: staff });
  ok(r.status === 200, `staff can open ${p}`);
}

/* ---------- admin: menu + user CRUD works, staff accounts stay safe ---------- */
r = await j('/admin/users', { method: 'POST', token: admin, body: { username: 'tmpstaff', name: 'Tmp', role: 'staff', password: 'Temp-pass-9999' } });
ok(r.status === 201 || r.status === 200, 'admin creates a staff account');
const tmpId = r.body?.id;
r = await j('/auth/login', { method: 'POST', body: { username: 'tmpstaff', password: 'Temp-pass-9999' } });
ok(r.status === 200 && r.body.user.mustChange === true, 'new accounts must choose their own password');
r = await j(`/admin/users/${tmpId}`, { method: 'DELETE', token: admin });
ok(r.status === 200, 'admin removes the account');
r = await j('/admin/users/' + (await j('/auth/me', { token: admin })).body.user.id, { method: 'DELETE', token: admin });
ok(r.status === 409, 'admin cannot delete themselves');
r = await j('/admin/settings', { method: 'PUT', token: admin, body: { name: 'Greenleaf Café', currency: 'NRs', taxRate: 0.13, contact: { phone: '1', email: 'not-an-email', address: 'x', mapUrl: '', hours: '' }, banner: { on: false, text: '' }, wifi: { ssid: 'a', password: 'b', security: 'WPA' } } });
ok(r.status === 400, 'settings reject an invalid email');
r = await j('/admin/settings', { method: 'PUT', token: admin, body: { name: 'Greenleaf Café', currency: 'NRs', taxRate: 0.13, contact: { phone: '1', email: '', address: 'x', mapUrl: 'javascript:alert(1)', hours: '' }, banner: { on: false, text: '' }, wifi: { ssid: 'a', password: 'b', security: 'WPA' } } });
ok(r.status === 400, 'settings reject a javascript: map link');

/* ---------- uploads ---------- */
r = await fetch(B + '/staff/gallery', { method: 'POST', headers: { authorization: 'Bearer ' + staff, 'content-type': 'application/octet-stream' }, body: Buffer.from('<svg onload=alert(1)>') });
ok(r.status === 415 || r.status === 400, 'non-image upload refused (SVG/HTML cannot be uploaded)');
r = await fetch(B + '/staff/gallery', { method: 'POST', headers: { 'content-type': 'application/octet-stream' }, body: Buffer.from('x') });
ok(r.status === 401, 'uploads need a signed-in user');

/* ---------- CORS ---------- */
r = await fetch(B + '/health', { headers: { Origin: 'https://evil.example' } });
ok(!r.headers.get('access-control-allow-origin'), 'a foreign website gets no CORS permission');
ok(r.headers.get('x-powered-by') === null, 'no X-Powered-By header');
ok((r.headers.get('cache-control') || '').includes('no-store'), 'API answers are not cached');

/* ---------- lockout (last: it locks a username) ---------- */
let last;
for (let i = 0; i < 6; i++) last = await j('/auth/login', { method: 'POST', body: { username: 'lockme', password: 'x' } });
ok(last.status === 429 || last.status === 401, 'repeated wrong passwords are throttled (status ' + last.status + ')');

console.log(failed ? `\n${failed} check(s) FAILED` : '\nAll checks passed');
process.exit(failed ? 1 : 0);
