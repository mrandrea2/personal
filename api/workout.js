// Allenamento per l'Apple Watch. POST (con codice) { nome, blocchi } → { url }; GET ?id=… → file .workout da aprire sull'iPhone.
// L'indirizzo contiene solo un codice casuale valido 24 ore: nessun dato personale nel link.
import { randomUUID } from 'node:crypto';
import { authorized, redisConf, redis } from './_lib.js';
import { workoutFile, pulisci } from './_watchfile.js';

export default async function handler(req, res) {
  res.setHeader('Cache-Control', 'no-store');
  const conf = redisConf(); if (!conf) return res.status(500).json({ error: 'Archivio non collegato' });
  try {
    if (req.method === 'POST') {
      if (!authorized(req)) return res.status(401).json({ error: 'Codice mancante o errato' });
      let b = req.body; if (typeof b === 'string') { try { b = JSON.parse(b); } catch { b = null; } }
      const blocchi = pulisci(b && b.blocchi); if (!blocchi.length) return res.status(400).json({ error: 'Seduta senza passi' });
      const nome = String((b && b.nome) || 'Corsa').replace(/[\r\n]+/g, ' ').slice(0, 40), id = randomUUID();
      await redis(conf, [['SET', 'watch:' + id, JSON.stringify({ nome, file: workoutFile(nome, blocchi).toString('base64') }), 'EX', '86400']]);
      return res.status(200).json({ url: '/api/workout?id=' + id });
    }
    if (req.method === 'GET') {
      const id = String((req.query && req.query.id) || ''); if (!/^[0-9a-f-]{36}$/.test(id)) return res.status(400).json({ error: 'Link non valido' });
      const [r] = await redis(conf, [['GET', 'watch:' + id]]); if (!r.result) return res.status(404).json({ error: 'Link scaduto: prepara di nuovo la seduta dall\'app' });
      const w = JSON.parse(r.result), fn = w.nome.normalize('NFD').replace(/[^\w -]/g, '').trim() || 'Corsa';
      res.setHeader('Content-Type', 'application/octet-stream');
      res.setHeader('Content-Disposition', `attachment; filename="${fn}.workout"`);
      return res.status(200).send(Buffer.from(w.file, 'base64'));
    }
    res.setHeader('Allow', 'GET, POST'); return res.status(405).json({ error: 'Metodo non consentito' });
  } catch (e) { return res.status(502).json({ error: 'Archivio non raggiungibile, riprova' }); }
}
