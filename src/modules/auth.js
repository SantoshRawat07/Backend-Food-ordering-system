import crypto from 'node:crypto';
import { db, save } from '../db/db.js';
import { STAFF_PIN, ADMIN_PASSWORD } from '../config/config.js';
import { HttpError } from './orders.js';

/* Accounts live in the database (db.users). Passwords are salted scrypt hashes, never stored in clear. */

function hash(password, salt) {
  return crypto.scryptSync(String(password), salt, 64).toString('hex');
}

export function makeCredentials(password) {
  const salt = crypto.randomBytes(16).toString('hex');
  return { salt, hash: hash(password, salt) };
}

function checkPassword(user, password) {
  const a = Buffer.from(hash(password, user.salt), 'hex');
  const b = Buffer.from(user.hash, 'hex');
  return a.length === b.length && crypto.timingSafeEqual(a, b);
}

export const publicUser = (u) => ({ id: u.id, username: u.username, name: u.name, role: u.role, active: u.active, createdAt: u.createdAt, mustChange: Boolean(u.mustChange) });

/** First run: create one admin and one staff account so there is always a way in. */
export function ensureUsers() {
  if (db.users?.length) return;
  const now = new Date().toISOString();
  db.users = [
    { id: crypto.randomBytes(5).toString('hex'), username: 'admin', name: 'Café admin', role: 'admin', active: true, createdAt: now, ...makeCredentials(ADMIN_PASSWORD) },
    { id: crypto.randomBytes(5).toString('hex'), username: 'staff', name: 'Café staff', role: 'staff', active: true, createdAt: now, ...makeCredentials(STAFF_PIN) },
  ];
  save();
}
ensureUsers();

/** Accounts still using a well-known default password must pick a new one at next sign-in. */
const WEAK = ['admin123', '1234', 'admin', 'staff', 'password', '123456', '12345678'];
export const isWeak = (pw) => WEAK.includes(String(pw).toLowerCase()) || String(pw).length < 8 || String(pw).length > 128;
for (const u of db.users) {
  if (!u.mustChange && WEAK.some((w) => checkPassword(u, w))) { u.mustChange = true; save(); }
}

/* ------------------------------------------------------------ sessions */

const sessions = new Map(); // token -> { userId, exp }
const tickets = new Map();  // short-lived stream ticket -> { userId, exp }   (keeps real tokens out of URLs)
const TTL = 12 * 60 * 60_000;
const MAX_SESSIONS_PER_USER = 8;
const DUMMY = makeCredentials('x'); // so unknown usernames cost the same time as wrong passwords

// Per-account lockout on top of the per-IP rate limit: 5 wrong passwords → 15 minute pause.
const failures = new Map(); // username -> { n, until }
const MAX_FAILS = 5;
const MAX_FAILS_ACCOUNT = 40;
const LOCK_MS = 15 * 60_000;

function sweep() {
  const now = Date.now();
  for (const [t, s] of sessions) if (s.exp < now) sessions.delete(t);
  for (const [t, s] of tickets) if (s.exp < now) tickets.delete(t);
  for (const [u, f] of failures) if (f.until ? f.until < now : now - f.at > LOCK_MS) failures.delete(u);
}
setInterval(sweep, 60_000).unref();

function startSession(user) {
  const mine = [...sessions.entries()].filter(([, s]) => s.userId === user.id);
  if (mine.length >= MAX_SESSIONS_PER_USER) sessions.delete(mine[0][0]); // oldest out
  const token = crypto.randomBytes(32).toString('base64url');
  sessions.set(token, { userId: user.id, exp: Date.now() + TTL });
  return token;
}

export function login(username, password, ip = '?') {
  const name = String(username || '').trim().toLowerCase().slice(0, 40);
  // Lock per (account + client address) so a stranger cannot lock the real admin out by typing wrong passwords,
  // plus a much higher account-wide ceiling against attacks spread over many addresses.
  const key = `${name}|${ip}`;
  const f = failures.get(key);
  const wide = failures.get(name);
  if (wide?.until && wide.until > Date.now()) throw new HttpError(429, `Too many wrong attempts. Try again in ${Math.ceil((wide.until - Date.now()) / 60000)} min.`);
  if (f?.until && f.until > Date.now()) {
    throw new HttpError(429, `Too many wrong attempts. Try again in ${Math.ceil((f.until - Date.now()) / 60000)} min.`);
  }
  const user = db.users.find((u) => u.username === name);
  const ok = checkPassword(user ?? { ...DUMMY }, String(password ?? '').slice(0, 200)) && user && user.active;
  if (!ok) {
    const n = (failures.get(key)?.n ?? 0) + 1;
    failures.set(key, { n, at: Date.now(), until: n >= MAX_FAILS ? Date.now() + LOCK_MS : 0 });
    const w = (failures.get(name)?.n ?? 0) + 1;
    failures.set(name, { n: w, at: Date.now(), until: w >= MAX_FAILS_ACCOUNT ? Date.now() + LOCK_MS : 0 });
    throw new HttpError(401, 'Wrong username or password.');
  }
  failures.delete(key); failures.delete(name);
  return { token: startSession(user), user: publicUser(user) };
}

export function changePassword(user, current, next) {
  if (!checkPassword(user, String(current ?? ''))) throw new HttpError(403, 'Your current password is not correct.');
  if (isWeak(next)) throw new HttpError(400, 'Choose a stronger password: at least 8 characters and not a common one.');
  if (String(next) === String(current)) throw new HttpError(400, 'The new password must be different.');
  Object.assign(user, makeCredentials(String(next)));
  delete user.mustChange;
  save();
  endSessionsOf(user.id);              // sign out everywhere else
  return { token: startSession(user), user: publicUser(user) };
}

export function issueTicket(user) {
  const t = crypto.randomBytes(24).toString('base64url');
  tickets.set(t, { userId: user.id, exp: Date.now() + 60_000 });
  return t;
}

export const logout = (token) => sessions.delete(token);
export const endSessionsOf = (userId) => { for (const [t, s] of sessions) if (s.userId === userId) sessions.delete(t); };

const tokenOf = (req) => {
  const h = req.headers.authorization || '';
  return h.startsWith('Bearer ') ? h.slice(7) : '';
};

/** The signed-in, still-active user for this request — or null. Tokens are only accepted in the Authorization header. */
export function currentUser(req) {
  const s = sessions.get(tokenOf(req));
  if (!s || s.exp < Date.now()) return null;
  const user = db.users.find((u) => u.id === s.userId);
  return user?.active ? user : null;
}

/** For EventSource (can't send headers): a 60-second single-purpose ticket in the query string. */
export function ticketUser(req) {
  const key = String(req.query.ticket || '');
  const s = tickets.get(key);
  tickets.delete(key); // one use only: a ticket copied from a log or the address bar is already worthless
  if (!s || s.exp < Date.now()) return null;
  const user = db.users.find((u) => u.id === s.userId);
  return user?.active ? user : null;
}

export function requireRole(...roles) {
  return (req, _res, next) => {
    const user = currentUser(req) || (req.path === '/stream' ? ticketUser(req) : null);
    if (!user) throw new HttpError(401, 'Please sign in.');
    if (!roles.includes(user.role)) throw new HttpError(403, 'You do not have access to this.');
    req.user = user;
    req.token = tokenOf(req);
    next();
  };
}
export const requireStaff = requireRole('staff', 'admin');
export const requireAdmin = requireRole('admin');
