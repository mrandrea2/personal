// Vercel Serverless Function — riceve i dati di Apple Salute da Health Auto Export
// (Automazione "REST API", formato JSON v2) e li salva in Upstash Redis (Vercel Storage).
// GET /api/health?days=35 restituisce i giorni salvati all'app.
//
// Variabili d'ambiente: create da Vercel collegando Upstash Redis al progetto
//   KV_REST_API_URL + KV_REST_API_TOKEN  (oppure UPSTASH_REDIS_REST_URL + UPSTASH_REDIS_REST_TOKEN)
// Accesso: header "Authorization: Bearer <token>". Nel codice c'è solo l'hash SHA-256 del token.

import { createHash, timingSafeEqual } from 'node:crypto';

const TOKEN_SHA256 = '2916d9ceea0915f537ac06c396e8c62ac60a48adddfe002a90d66fc4f9813e25';
const KEY = 'health:days';

function authorized(req) {
  const h = req.headers.authorization || '';
  const t = (h.startsWith('Bearer ') ? h.slice(7) : (req.headers['x-token'] || '')).trim();
  if (!t) return false;
  const a = Buffer.from(createHash('sha256').update(t).digest('hex'));
  const b = Buffer.from(TOKEN_SHA256);
  return a.length === b.length && timingSafeEqual(a, b);
}

// Cerca le variabili di Upstash anche se Vercel le ha create con un prefisso (es. STORAGE_KV_REST_API_URL)
function redisConf() {
  const env = process.env;
  const pairs = [['KV_REST_API_URL', 'KV_REST_API_TOKEN'], ['UPSTASH_REDIS_REST_URL', 'UPSTASH_REDIS_REST_TOKEN']];
  for (const [u, t] of pairs) {
    for (const k of Object.keys(env)) {
      if (!k.endsWith(u)) continue;
      const prefix = k.slice(0, k.length - u.length);
      const url = env[k], token = env[prefix + t];
      if (url && token && /^https?:\/\//.test(url)) return { url: url.replace(/\/$/, ''), token };
    }
  }
  return null;
}
// Solo i NOMI delle variabili legate all'archivio, mai i valori
const storageEnvNames = () => Object.keys(process.env).filter(k => /KV|REDIS|UPSTASH/i.test(k)).sort();
async function redis(conf, cmds) {
  const r = await fetch(conf.url + '/pipeline', {
    method: 'POST',
    headers: { authorization: 'Bearer ' + conf.token, 'content-type': 'application/json' },
    body: JSON.stringify(cmds)
  });
  if (!r.ok) throw new Error('Redis ' + r.status);
  return r.json();
}

// "2026-12-01 06:00:00 +0100" → "2026-12-01" (giorno locale dell'iPhone)
const dayOf = s => { const m = String(s || '').match(/^(\d{4}-\d{2}-\d{2})/); return m ? m[1] : null; };
const hourOf = s => { const m = String(s || '').match(/^\d{4}-\d{2}-\d{2}[ T](\d{2})/); return m ? +m[1] : 0; };
function nextDay(d) { const x = new Date(d + 'T12:00:00Z'); x.setUTCDate(x.getUTCDate() + 1); return x.toISOString().slice(0, 10); }
const num = v => (typeof v === 'number' ? v : parseFloat(v));
const WKIT = { 'Running': 'Corsa', 'Outdoor Run': 'Corsa', 'Indoor Run': 'Corsa', 'Walking': 'Camminata', 'Outdoor Walk': 'Camminata', 'Traditional Strength Training': 'Forza', 'Functional Strength Training': 'Forza funzionale', 'Cycling': 'Bici', 'Outdoor Cycle': 'Bici', 'Volleyball': 'Pallavolo', 'Tennis': 'Tennis', 'Yoga': 'Yoga', 'High Intensity Interval Training': 'HIIT', 'Core Training': 'Core', 'Jump Rope': 'Funicella', 'Flexibility': 'Mobilità', 'Cooldown': 'Defaticamento' };

function aggregate(payload) {
  const data = (payload && payload.data) || payload || {};
  const metrics = Array.isArray(data.metrics) ? data.metrics : [];
  const workouts = Array.isArray(data.workouts) ? data.workouts : [];
  const days = {};
  const D = k => (days[k] ||= { hrv: [], rhr: [], sums: {}, sleep: {}, wk: [] });
  const add = (o, f, v) => { o[f] = (o[f] || 0) + v; };

  for (const m of metrics) {
    const name = String(m.name || '').toLowerCase();
    const units = String(m.units || '').toLowerCase();
    for (const p of m.data || []) {
      if (name === 'sleep_analysis') {
        const hrs = v => (units === 'min' ? v / 60 : v);
        if (p.value && p.qty != null) { // campioni non aggregati: una fase per riga
          const end = p.endDate || p.date, k = dayOf(end); if (!k) continue;
          const st = String(p.value).toLowerCase(), q = hrs(num(p.qty)); if (isNaN(q)) continue;
          const s = D(k).sleep;
          if (st.includes('awake')) add(s, 'awake', q);
          else { add(s, 'total', q); if (st.includes('deep')) add(s, 'deep', q); if (st.includes('rem')) add(s, 'rem', q); }
        } else { // riepilogo per notte
          let k = dayOf(p.sleepEnd) || dayOf(p.date); if (!k) continue;
          if (!p.sleepEnd && hourOf(p.date) >= 12) k = nextDay(k);
          const s = D(k).sleep, tot = num(p.totalSleep ?? p.asleep);
          if (!isNaN(tot)) add(s, 'total', hrs(tot));
          if (!isNaN(num(p.deep))) add(s, 'deep', hrs(num(p.deep)));
          if (!isNaN(num(p.rem))) add(s, 'rem', hrs(num(p.rem)));
          if (!isNaN(num(p.awake))) add(s, 'awake', hrs(num(p.awake)));
        }
        continue;
      }
      const k = dayOf(p.date); if (!k) continue;
      const v = num(p.qty ?? p.Avg ?? p.avg); if (isNaN(v)) continue;
      if (name === 'heart_rate_variability') D(k).hrv.push(v);
      else if (name === 'resting_heart_rate') D(k).rhr.push(v);
      else if (name === 'step_count') add(D(k).sums, 'steps', v);
      else if (name === 'active_energy') add(D(k).sums, 'kcal', units === 'kj' ? v / 4.184 : v);
      else if (name === 'apple_exercise_time') add(D(k).sums, 'ex', units === 'hr' ? v * 60 : v);
    }
  }
  for (const w of workouts) {
    const k = dayOf(w.start || w.date); if (!k) continue;
    let min = null;
    const s = Date.parse(String(w.start || '').replace(' ', 'T').replace(/ ([+-]\d{2})(\d{2})$/, '$1:$2'));
    const e = Date.parse(String(w.end || '').replace(' ', 'T').replace(/ ([+-]\d{2})(\d{2})$/, '$1:$2'));
    if (!isNaN(s) && !isNaN(e) && e > s) min = Math.round((e - s) / 60000);
    else if (num(w.duration) > 0) min = Math.round(num(w.duration) / 60);
    const n = WKIT[w.name] || w.name || 'Allenamento';
    D(k).wk.push(n + (min ? ' ' + min + "'" : ''));
  }

  const out = {};
  const avg = l => l.reduce((a, b) => a + b, 0) / l.length;
  for (const [k, a] of Object.entries(days)) {
    const h = {};
    if (a.hrv.length) h.hrv = Math.round(avg(a.hrv) * 10) / 10;
    if (a.rhr.length) h.rhr = Math.round(avg(a.rhr));
    if (a.sums.steps != null) h.steps = Math.round(a.sums.steps);
    if (a.sums.kcal != null) h.kcal = Math.round(a.sums.kcal);
    if (a.sums.ex != null) h.ex = Math.round(a.sums.ex);
    if (a.sleep.total != null) h.sleep = Math.round(a.sleep.total * 10) / 10;
    if (a.sleep.deep != null) h.deep = Math.round(a.sleep.deep * 60);
    if (a.sleep.rem != null) h.rem = Math.round(a.sleep.rem * 60);
    if (a.sleep.awake != null) h.awake = Math.round(a.sleep.awake * 60);
    if (a.wk.length) h.wk = a.wk;
    if (Object.keys(h).length) out[k] = h;
  }
  return out;
}

export default async function handler(req, res) {
  res.setHeader('Cache-Control', 'no-store');
  // Controllo pubblico senza dati: https://<app>/api/health?check=1
  if (req.method === 'GET' && req.query && req.query.check) {
    const conf = redisConf(); let ping = null;
    if (conf) { try { const [p] = await redis(conf, [['PING']]); ping = p.result; } catch (e) { ping = 'errore: ' + e.message; } }
    const names = storageEnvNames();
    return res.status(200).json({
      archivio: conf ? 'collegato' : 'non collegato',
      ping,
      variabili_trovate: names,
      consiglio: conf ? (ping === 'PONG' ? 'Tutto ok' : 'Variabili presenti ma Upstash non risponde') :
        names.length ? 'Ci sono variabili Redis ma non quelle REST di Upstash (KV_REST_API_URL e KV_REST_API_TOKEN): crea un database Upstash Redis, non Redis Cloud' :
        'Nessuna variabile: collega Upstash Redis al progetto e poi fai Redeploy'
    });
  }
  if (!authorized(req)) return res.status(401).json({ error: 'Token mancante o errato' });
  const conf = redisConf();
  if (!conf) return res.status(500).json({ error: 'Archivio non collegato: collega Upstash Redis al progetto e fai Redeploy. Controllo: /api/health?check=1' });

  try {
    if (req.method === 'GET') {
      const n = Math.min(120, Math.max(1, parseInt(req.query.days, 10) || 35));
      const keys = []; const t = new Date();
      for (let i = 0; i < n; i++) { const d = new Date(t); d.setDate(t.getDate() - i); keys.push(d.toISOString().slice(0, 10)); }
      keys.push(nextDay(keys[0])); // fuso orario: includi anche "domani" UTC
      const [vals, meta] = await redis(conf, [['HMGET', KEY, ...keys], ['GET', 'health:updated']]);
      const days = {};
      (vals.result || []).forEach((v, i) => { if (v) { try { days[keys[i]] = JSON.parse(v); } catch {} } });
      return res.status(200).json({ days, updated: meta.result ? +meta.result : null });
    }

    if (req.method === 'POST') {
      let body = req.body;
      if (typeof body === 'string') { try { body = JSON.parse(body); } catch { body = {}; } }
      const incoming = aggregate(body);
      const keys = Object.keys(incoming);
      if (!keys.length) return res.status(200).json({ ok: true, days: 0, note: 'Nessuna metrica riconosciuta' });
      const [old] = await redis(conf, [['HMGET', KEY, ...keys]]);
      const cmds = [];
      keys.forEach((k, i) => {
        let prev = {}; try { prev = JSON.parse(old.result[i] || '{}'); } catch {}
        // Le automazioni separate (metriche / allenamenti) si sommano senza cancellarsi a vicenda
        cmds.push(['HSET', KEY, k, JSON.stringify({ ...prev, ...incoming[k] })]);
      });
      cmds.push(['SET', 'health:updated', String(Date.now())]);
      await redis(conf, cmds);
      return res.status(200).json({ ok: true, days: keys.length, from: keys.sort()[0], to: keys.sort().at(-1) });
    }

    res.setHeader('Allow', 'GET, POST');
    return res.status(405).json({ error: 'Metodo non consentito' });
  } catch (e) {
    return res.status(502).json({ error: 'Archivio non raggiungibile: ' + e.message });
  }
}

