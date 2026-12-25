import crypto from 'node:crypto';
import { db, save } from '../db/db.js';
import { TWILIO } from '../config/config.js';
import { publish } from './realtime.js';

/**
 * Send an SMS to a customer.
 * - With TWILIO_* env vars set, a real text message is sent.
 * - Otherwise it runs in demo mode: the message is logged, stored in the outbox
 *   (visible in the staff "Messages" tab) and pushed to the customer's open order page.
 */
export async function sendSms(phone, body, orderId) {
  const record = {
    id: crypto.randomBytes(5).toString('hex'),
    to: phone,
    body,
    orderId,
    at: new Date().toISOString(),
    provider: TWILIO.enabled ? 'twilio' : 'demo',
    status: 'queued',
  };

  if (TWILIO.enabled) {
    try {
      const res = await fetch(`https://api.twilio.com/2010-04-01/Accounts/${TWILIO.sid}/Messages.json`, {
        method: 'POST',
        headers: {
          Authorization: 'Basic ' + Buffer.from(`${TWILIO.sid}:${TWILIO.token}`).toString('base64'),
          'Content-Type': 'application/x-www-form-urlencoded',
        },
        body: new URLSearchParams({ To: /^9[78]\d{8}$/.test(phone) ? `+977${phone}` : phone, From: TWILIO.from, Body: body }),
      });
      record.status = res.ok ? 'sent' : `failed (${res.status})`;
    } catch (err) {
      record.status = 'failed (network)';
    }
  } else {
    record.status = 'demo';
    console.log(`📱 [SMS demo] to ${phone}: ${body}`);
  }

  db.outbox.unshift(record);
  db.outbox.length = Math.min(db.outbox.length, 200);
  save();
  if (orderId) publish(`order:${orderId}`, 'sms', { body, at: record.at });
  return record;
}
