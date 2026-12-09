// /api/strava — collegamento a Strava
//   GET  (Bearer)               stato del collegamento
//   POST (Bearer) {action:"start"}       → { url } per autorizzare su Strava
//   POST (Bearer) {action:"sync"}        → importa subito le attività
//   POST (Bearer) {action:"disconnect"}  → scollega
//   GET  ?code=…&state=…        ritorno da Strava (redirect all'app)
import { randomBytes } from 'node:crypto';
import { authorized, redisConf, redis } from './_lib.js';
import { stravaConfigured, exchange, syncStrava, getToken, TOK, LAST } from './_strava.js';

const origin = req => 'https://' + (req.headers['x-forwarded-host'] || req.headers.host);
const back = (res, q) => { res.setHeader('Location', '/?strava=' + q); return res.status(302).end(); };

export default async function handler(req, res) {
  res.setHeader('Cache-Control', 'no-store');
  const conf = redisConf();
  if (!conf) return res.status(500).json({ error: 'Archivio non collegato' });

  // ritorno dall'autorizzazione di Strava
  if (req.method === 'GET' && (req.query.code || req.query.error)) {
    if (req.query.error) return back(res, 'annullato');
    const st = String(req.query.state || '');
    const [s] = st ? await redis(conf, [['GET', 'strava:state:' + st], ['DEL', 'strava:state:' + st]]).catch(() => [{}]) : [{}];
    if (!st || !s || s.result !== '1') return back(res, 'scaduto');
    if (!/activity:read/.test(String(req.query.scope || ''))) return back(res, 'permessi');
    try {
      const d = await exchange({ grant_type: 'authorization_code', code: String(req.query.code) });
      const a = d.athlete || {};
      await redis(conf, [['SET', TOK, JSON.stringify({ access_token: d.access_token, refresh_token: d.refresh_token, expires_at: d.expires_at, atleta: [a.firstname, a.lastname].filter(Boolean).join(' '), at: Date.now() })], ['DEL', LAST]]);
      try { await syncStrava(conf, { days: 60, minAgeMs: 0 }); } catch {}
      return back(res, 'ok');
    } catch { return back(res, 'errore'); }
  }

  if (!authorized(req)) return res.status(401).json({ error: 'Token mancante o errato' });
  if (!stravaConfigured()) return res.status(200).json({ configurato: false, collegato: false, istruzioni: 'Aggiungi STRAVA_CLIENT_ID e STRAVA_CLIENT_SECRET nelle variabili del progetto su Vercel e fai Redeploy' });

  try {
    if (req.method === 'GET') {
      const [t, l] = await redis(conf, [['GET', TOK], ['GET', LAST]]);
      let tok = null, last = null; try { tok = t.result ? JSON.parse(t.result) : null; last = l.result ? JSON.parse(l.result) : null; } catch {}
      return res.status(200).json({ configurato: true, collegato: !!tok, atleta: tok ? tok.atleta : null, ultimo: last });
    }
    let body = req.body; if (typeof body === 'string') { try { body = JSON.parse(body); } catch { body = {}; } }
    const action = (body && body.action) || '';
    if (action === 'start') {
      const st = randomBytes(16).toString('hex');
      await redis(conf, [['SET', 'strava:state:' + st, '1', 'EX', '900']]);
      const u = new URL('https://www.strava.com/oauth/authorize');
      u.search = new URLSearchParams({ client_id: process.env.STRAVA_CLIENT_ID, response_type: 'code', redirect_uri: origin(req) + '/api/strava', approval_prompt: 'auto', scope: 'read,activity:read_all', state: st }).toString();
      return res.status(200).json({ url: u.toString() });
    }
    if (action === 'sync') {
      if (!(await getToken(conf))) return res.status(200).json({ collegato: false });
      return res.status(200).json(await syncStrava(conf, { days: 60, minAgeMs: 0 }));
    }
    if (action === 'disconnect') {
      const tok = await getToken(conf).catch(() => null);
      if (tok) { try { await fetch('https://www.strava.com/oauth/deauthorize', { method: 'POST', headers: { authorization: 'Bearer ' + tok.access_token } }); } catch {} }
      await redis(conf, [['DEL', TOK, LAST]]);
      return res.status(200).json({ collegato: false });
    }
    return res.status(400).json({ error: 'Azione sconosciuta' });
  } catch (e) {
    return res.status(500).json({ error: e.message });
  }
}
