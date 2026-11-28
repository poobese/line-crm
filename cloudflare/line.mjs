// shared: ตรวจลายเซ็น LINE + แปลง event (ใช้ทั้ง Worker และ API)
import crypto from 'node:crypto';

export function verifySignature(rawBody, channelSecret, signature) {
  if (!rawBody || !channelSecret || !signature) return false;
  const expected = crypto.createHmac('sha256', channelSecret).update(rawBody, 'utf8').digest('base64');
  const a = Buffer.from(expected), b = Buffer.from(String(signature));
  if (a.length !== b.length) return false;
  return crypto.timingSafeEqual(a, b);
}

export function parseEvent(ev) {
  if (!ev || !ev.type) return null;
  const uid = ev.source?.userId || null;
  const at = ev.timestamp ? new Date(ev.timestamp) : new Date();
  switch (ev.type) {
    case 'follow':   return { kind: 'follow', lineUserId: uid, at };
    case 'unfollow': return { kind: 'unfollow', lineUserId: uid, at };
    case 'message':  return { kind: 'message', lineUserId: uid, at, messageType: ev.message?.type || 'text',
                              text: ev.message?.type === 'text' ? (ev.message.text || '') : `[${ev.message?.type}]` };
    case 'postback': return { kind: 'postback', lineUserId: uid, at, text: ev.postback?.data };
    default:         return { kind: 'other', lineUserId: uid, at };
  }
}
