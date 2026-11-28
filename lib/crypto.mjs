// เข้ารหัสความลับด้วย AES-256-GCM (เก็บเฉพาะ ciphertext ในฐานข้อมูล)
import crypto from 'node:crypto';

function key(master) {
  if (!master || master.length < 16) throw new Error('MASTER_KEY สั้นเกินไป (ต้องยาว ≥16)');
  return crypto.createHash('sha256').update(master, 'utf8').digest();   // 32 bytes
}

export function encrypt(plain, master) {
  if (!plain) return null;
  const iv = crypto.randomBytes(12);
  const c = crypto.createCipheriv('aes-256-gcm', key(master), iv);
  const enc = Buffer.concat([c.update(String(plain), 'utf8'), c.final()]);
  const tag = c.getAuthTag();
  return Buffer.concat([iv, tag, enc]).toString('base64');
}

export function decrypt(payload, master) {
  if (!payload) return null;
  const buf = Buffer.from(payload, 'base64');
  const iv = buf.subarray(0, 12), tag = buf.subarray(12, 28), enc = buf.subarray(28);
  const d = crypto.createDecipheriv('aes-256-gcm', key(master), iv);
  d.setAuthTag(tag);
  return Buffer.concat([d.update(enc), d.final()]).toString('utf8');
}

export function tail(s, n = 4) {
  const t = String(s || '');
  return t.length <= n ? t : t.slice(-n);
}
