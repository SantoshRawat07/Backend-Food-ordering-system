import os from 'node:os';

export const PORT = Number(process.env.PORT || 4000);
const FRONTEND_PORT = Number(process.env.FRONTEND_PORT || 3000);

/** Virtual / VPN adapters whose addresses a phone on the café Wi-Fi cannot reach. */
const VIRTUAL_NIC = /vethernet|virtualbox|vbox|vmware|hyper-v|wsl|docker|tailscale|zerotier|npcap|loopback|bluetooth|veth|br-|utun|tap|tun/i;

/** This computer's address on the local network, looked up fresh each time (Wi-Fi can change after start-up). */
export function lanIp() {
  const found = [];
  for (const [name, list] of Object.entries(os.networkInterfaces())) {
    for (const i of list || []) {
      if (i.family !== 'IPv4' || i.internal || i.address.startsWith('169.254.')) continue;
      const rank = (VIRTUAL_NIC.test(name) ? 10 : 0) + (i.address.startsWith('192.168.') ? 0 : i.address.startsWith('10.') ? 1 : i.address.startsWith('172.') ? 2 : 3);
      found.push({ ip: i.address, rank });
    }
  }
  found.sort((a, b) => a.rank - b.rank);
  return found[0]?.ip ?? 'localhost';
}

/**
 * The address customers' phones open when they scan a QR code.
 * Production: set PUBLIC_URL=https://order.yourcafe.com. Otherwise it is this machine's *current*
 * LAN address, re-read every time a QR is made, so it never goes stale (and never sticks on "localhost").
 */
export const publicUrl = () => (process.env.PUBLIC_URL || `http://${lanIp()}:${FRONTEND_PORT}`).replace(/\/$/, '');
export const PUBLIC_URL = publicUrl();   // value at start-up: used for CORS and the start-up log only

export const IS_PROD = process.env.NODE_ENV === 'production';
/** Extra website origins allowed to call the API, comma separated (e.g. https://order.yourcafe.com). */
export const CORS_ORIGINS = (process.env.CORS_ORIGINS || '').split(',').map((s) => s.trim().replace(/\/$/, '')).filter(Boolean);

export const STAFF_PIN = process.env.STAFF_PIN || '1234';
/** Password of the seeded `admin` account (first run only — change it from the dashboard afterwards). */
export const ADMIN_PASSWORD = process.env.ADMIN_PASSWORD || 'admin123';

export const CAFE = {
  name: process.env.CAFE_NAME || 'Greenleaf Café',
  currency: process.env.CURRENCY || 'NRs',
  taxRate: Number(process.env.TAX_RATE ?? 0.13),
  wifi: {
    ssid: process.env.WIFI_SSID || 'Greenleaf-Guest',
    password: process.env.WIFI_PASSWORD || '', // never in code: set it in .env or Dashboard → Settings
    security: process.env.WIFI_SECURITY || 'WPA', // WPA | WEP | nopass
  },
  // Shown on the About page, footer and header. Edit in Dashboard → Settings (the values below are placeholders).
  contact: {
    phone: process.env.CAFE_PHONE || '+977 9867936287',
    email: process.env.CAFE_EMAIL || 'hello@greenleafcafe.example',
    address: process.env.CAFE_ADDRESS || 'Your street name, City, Nepal',
    mapUrl: process.env.CAFE_MAP_URL || '',
    hours: process.env.CAFE_HOURS || 'Every day · 8:00 AM – 9:00 PM',
  },
  banner: { on: false, text: '' },
};

/** Optional real SMS via Twilio. Without these the SMS is logged + shown in-app (demo mode). */
export const TWILIO = {
  sid: process.env.TWILIO_ACCOUNT_SID,
  token: process.env.TWILIO_AUTH_TOKEN,
  from: process.env.TWILIO_FROM,
  enabled: Boolean(process.env.TWILIO_ACCOUNT_SID && process.env.TWILIO_AUTH_TOKEN && process.env.TWILIO_FROM),
};

// Business rules
export const BOOKING_WINDOW_MIN = 90; // a pre-booked table is held this long either side of arrival
export const DINE_IN_TURNOVER_MIN = 60; // how long a walk-in table is assumed busy for future bookings
export const MIN_LEAD_MIN = 10; // earliest arrival for order-ahead
export const MAX_LEAD_MIN = 24 * 60;
export const COOK_BUFFER_MIN = 2; // food is ready this many minutes before the customer arrives
