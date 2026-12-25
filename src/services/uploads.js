import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';
import { UPLOAD_DIR } from '../db/db.js';
import { HttpError } from '../modules/orders.js';

fs.mkdirSync(UPLOAD_DIR, { recursive: true });

/** Identify an image by its magic bytes — never trust the client's content-type. */
export function sniffImage(buf) {
  if (buf.length > 12 && buf[0] === 0xff && buf[1] === 0xd8 && buf[2] === 0xff) return 'jpg';
  if (buf.length > 12 && buf.subarray(0, 8).equals(Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]))) return 'png';
  if (buf.length > 12 && buf.toString('ascii', 0, 4) === 'RIFF' && buf.toString('ascii', 8, 12) === 'WEBP') return 'webp';
  return null;
}

/** Validate and store an uploaded image; returns the stored file name. */
export function saveImage(buf) {
  if (!Buffer.isBuffer(buf) || !buf.length) throw new HttpError(400, 'No image received.');
  const ext = sniffImage(buf);
  if (!ext) throw new HttpError(415, 'Please upload a JPG, PNG or WebP image.');
  const file = `${crypto.randomBytes(6).toString('hex')}.${ext}`;
  fs.writeFileSync(path.join(UPLOAD_DIR, file), buf);
  return file;
}

export const removeUpload = (file) => fs.rm(path.join(UPLOAD_DIR, path.basename(file)), { force: true }, () => {});
