// Promemoria a orario fisso (Vercel Cron, ora UTC → controllo sull'ora di Roma).
import { authorized, redisConf, redis } from './_lib.js';
import { sendAll } from './push.js';
import { romeNow, shiftKey, analysis, sedutaOggi, carichi, morningMessage, hm } from './_logic.js';
import { CHIAVE } from './stato.js';

const KEY = 'health:days';
async function loadDays(conf, today) {
  const keys = []; for (let i = 0; i < 62; i++) keys.push(shiftKey(today, -i));
  const [v] = await redis(conf, [['HMGET', KEY, ...keys]]);
  const days = {}; (v.result || []).forEach((x, i) => { if (x) try { days[keys[i]] = JSON.parse(x); } catch {} });
  return days;
}
// che promemoria tocca a quest'ora (le cron su Vercel Hobby possono partire con qualche minuto di ritardo)
function slot(h) { if (h >= 8 && h < 10) return 'mattino'; if (h >= 10 && h < 12) return 'acqua'; if (h >= 13 && h < 15) return 'allenamento'; if (h >= 16 && h < 18) return 'spuntino'; if (h >= 21 && h < 23) return 'letto'; return null; }

export async function buildMessage(kind, days, now, testi) {
  const k = now.key, A = analysis(days, k), zone = A ? A.zone : null;
  if (kind === 'mattino') return morningMessage(days, k, testi) || { title: 'Buongiorno', body: 'I dati di stanotte non sono ancora arrivati: apri l\'app e tocca Aggiorna.' };
  if (kind === 'acqua') return { title: 'Acqua', body: 'A metà giornata dovresti essere a 1 litro: borraccia piena?' };
  if (kind === 'allenamento') {
    // se il Watch ha già registrato una seduta di oggi, niente promemoria
    if (((days[k] || {}).wlog || []).some(x => x.min >= 12)) return null;
    const s = sedutaOggi(testi, k, zone, carichi(days, k).giudizio.liv === 'rischio'); if (!s || !s.allena) return null;
    return { title: 'Allenamento di oggi', body: s.txt };
  }
  if (kind === 'spuntino') return now.wd === 1 || now.wd === 4 ? { title: 'Pallavolo stasera', body: 'Spuntino adesso: banana + yogurt greco, e bevi.' } : null;
  if (kind === 'letto') { const y = days[k] || {}; return y.sleep != null && y.sleep < 6 ? { title: 'A letto entro le 22:45', body: `Stanotte hai dormito ${hm(y.sleep)}: oggi il recupero vale doppio. Telefono fuori dalla camera.` } : { title: 'Tra mezz\'ora a letto', body: 'Luci basse, niente mail, 3 respiri lenti.' }; }
  return null;
}

export default async function handler(req, res) {
  res.setHeader('Cache-Control', 'no-store');
  const isCron = /vercel-cron/i.test(req.headers['user-agent'] || '');
  if (!isCron && !authorized(req)) return res.status(401).json({ error: 'Solo per le cron o con il codice' });
  const conf = redisConf(); if (!conf) return res.status(500).json({ error: 'Archivio non collegato' });
  const now = romeNow(), kind = (req.query && req.query.kind) || slot(now.hour);
  if (!kind) return res.status(200).json({ ok: true, nota: 'nessun promemoria a quest\'ora', ora: now.hour });
  // un solo invio per tipo al giorno
  const [done] = await redis(conf, [['SET', `push:sent:${now.key}:${kind}`, '1', 'NX', 'EX', '172800']]);
  if (done.result !== 'OK' && !(req.query && req.query.force)) return res.status(200).json({ ok: true, nota: 'già inviato oggi', kind });
  const days = await loadDays(conf, now.key);
  let testi = null; try { const [v] = await redis(conf, [['GET', CHIAVE]]); testi = v.result ? JSON.parse(v.result).testi : null; } catch {}
  const msg = await buildMessage(kind, days, now, testi);
  if (!msg) return res.status(200).json({ ok: true, nota: 'niente da inviare oggi', kind });
  const r = await sendAll(conf, { ...msg, url: '/', tag: kind });
  return res.status(200).json({ ok: true, kind, ...r });
}
