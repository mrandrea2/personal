// Notifiche push (Web Push): chiavi VAPID generate e conservate nell'archivio, iscrizione dell'iPhone, invio di prova.
import webpush from 'web-push';
import { authorized, redisConf, redis } from './_lib.js';

export async function vapid(conf) {
  const [k] = await redis(conf, [['GET', 'push:vapid']]);
  let keys = k.result ? JSON.parse(k.result) : null;
  if (!keys) { keys = webpush.generateVAPIDKeys(); await redis(conf, [['SET', 'push:vapid', JSON.stringify(keys)]]); }
  return keys;
}
export async function sendAll(conf, payload) {
  const keys = await vapid(conf);
  webpush.setVapidDetails('https://personal-weld-mu.vercel.app', keys.publicKey, keys.privateKey);
  const [s] = await redis(conf, [['HGETALL', 'push:subs']]);
  const arr = s.result || []; const subs = [];
  for (let i = 0; i < arr.length; i += 2) subs.push([arr[i], arr[i + 1]]);
  let ok = 0; const gone = [];
  await Promise.all(subs.map(async ([id, json]) => {
    try { await webpush.sendNotification(JSON.parse(json), JSON.stringify(payload), { TTL: 3 * 3600, urgency: 'normal' }); ok++; }
    catch (e) { if (e.statusCode === 404 || e.statusCode === 410) gone.push(id); }
  }));
  if (gone.length) await redis(conf, [['HDEL', 'push:subs', ...gone]]);
  return { inviati: ok, dispositivi: subs.length };
}

export default async function handler(req, res) {
  res.setHeader('Cache-Control', 'no-store');
  const conf = redisConf();
  if (!conf) return res.status(500).json({ error: 'Archivio non collegato' });
  try {
    if (req.method === 'GET' && req.query && req.query.key) { const k = await vapid(conf); return res.status(200).json({ publicKey: k.publicKey }); }
    if (!authorized(req)) return res.status(401).json({ error: 'Codice di sincronizzazione mancante o errato' });
    let body = req.body; if (typeof body === 'string') { try { body = JSON.parse(body); } catch { body = {}; } }
    if (req.method === 'POST' && body && body.subscription && body.subscription.endpoint) {
      const id = Buffer.from(body.subscription.endpoint).toString('base64').slice(-40);
      await redis(conf, [['HSET', 'push:subs', id, JSON.stringify(body.subscription)]]);
      return res.status(200).json({ ok: true });
    }
    if (req.method === 'POST' && body && body.test) {
      const r = await sendAll(conf, { title: 'Notifiche attive ✓', body: 'Da domani: readiness al mattino, allenamento alle 14, acqua, spuntino pre-pallavolo e ora di dormire.', url: '/' });
      return res.status(200).json({ ok: true, ...r });
    }
    return res.status(400).json({ error: 'Richiesta non valida' });
  } catch (e) { return res.status(502).json({ error: 'Errore notifiche: ' + e.message }); }
}
