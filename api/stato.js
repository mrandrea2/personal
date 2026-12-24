// Copia sul server delle scelte sul piano (vincoli, spostamenti), dei test e delle sedute registrate a mano.
// GET → { stato } · POST → salva. Serve alle notifiche e a non perdere i dati se cambi telefono.
import { authorized, redisConf, redis } from './_lib.js';
export const CHIAVE = 'coach:stato';
export default async function handler(req, res) {
  res.setHeader('Cache-Control', 'no-store');
  if (!authorized(req)) return res.status(401).json({ error: 'Codice mancante o errato' });
  const conf = redisConf(); if (!conf) return res.status(500).json({ error: 'Archivio non collegato' });
  try {
    if (req.method === 'GET') { const [r] = await redis(conf, [['GET', CHIAVE]]); return res.status(200).json({ stato: r.result ? JSON.parse(r.result) : null }); }
    if (req.method === 'POST') {
      let b = req.body; if (typeof b === 'string') { try { b = JSON.parse(b); } catch { b = null; } }
      if (!b || typeof b !== 'object') return res.status(400).json({ error: 'Dati non validi' });
      const ogg = x => (x && typeof x === 'object' && !Array.isArray(x) ? x : {});
      const s = { at: +b.at || 0, vincoli: ogg(b.vincoli), fissi: ogg(b.fissi), prima: ogg(b.prima), testi: ogg(b.testi), run: ogg(b.run), registro: ogg(b.registro), salvato: Date.now() };
      const t = JSON.stringify(s); if (t.length > 200000) return res.status(413).json({ error: 'Troppi dati' });
      // un telefono con dati più vecchi non cancella scelte più recenti
      const [old] = await redis(conf, [['GET', CHIAVE]]); let p = null; try { p = JSON.parse(old.result); } catch {}
      if (p && p.at > s.at) { s.vincoli = p.vincoli; s.fissi = p.fissi; s.at = p.at; }
      if (p) s.registro = { ...p.registro, ...s.registro };
      await redis(conf, [['SET', CHIAVE, JSON.stringify(s)]]);
      return res.status(200).json({ ok: true });
    }
    res.setHeader('Allow', 'GET, POST'); return res.status(405).json({ error: 'Metodo non consentito' });
  } catch (e) { return res.status(502).json({ error: 'Archivio non raggiungibile' }); }
}
