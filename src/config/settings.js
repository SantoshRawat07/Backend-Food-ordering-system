import { CAFE } from './config.js';
import { db, save } from '../db/db.js';

/** Café settings edited in the dashboard override the .env defaults. CAFE is mutated in place so every module sees it. */
export function applySettings() {
  const s = db.settings || {};
  if (s.name) CAFE.name = s.name;
  if (s.currency) CAFE.currency = s.currency;
  if (typeof s.taxRate === 'number') CAFE.taxRate = s.taxRate;
  if (s.wifi) Object.assign(CAFE.wifi, s.wifi);
  if (s.contact) Object.assign(CAFE.contact, s.contact);
  if (s.banner) Object.assign(CAFE.banner, s.banner);
}
applySettings();

export const getSettings = () => ({ name: CAFE.name, currency: CAFE.currency, taxRate: CAFE.taxRate, wifi: { ...CAFE.wifi }, contact: { ...CAFE.contact }, banner: { ...CAFE.banner } });

export function updateSettings(patch) {
  db.settings = { ...db.settings, ...patch, wifi: { ...db.settings.wifi, ...patch.wifi }, contact: { ...db.settings.contact, ...patch.contact }, banner: { ...db.settings.banner, ...patch.banner } };
  applySettings();
  save();
  return getSettings();
}
