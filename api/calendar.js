// Vercel Serverless Function — agenda da Google Calendar tramite il link privato iCal (sola lettura).
// POST {urls:[...]}  salva i link (solo sul server, in Upstash Redis)
// GET  ?days=7       restituisce gli impegni da oggi, in ora di Roma
// Accesso con lo stesso codice di sincronizzazione di /api/health.

import { authorized, redisConf, redis } from './_lib.js';

const TZ = 'Europe/Rome';
const CFG = 'cfg:ics';

// Le date si gestiscono come "ora di parete" di Roma codificata in UTC (niente problemi di ora legale nelle ripetizioni)
const fmt = new Intl.DateTimeFormat('en-GB', { timeZone: TZ, year: 'numeric', month: '2-digit', day: '2-digit', hour: '2-digit', minute: '2-digit', hourCycle: 'h23' });
function romeWall(ms) {
  const p = Object.fromEntries(fmt.formatToParts(new Date(ms)).map(x => [x.type, x.value]));
  return Date.UTC(+p.year, +p.month - 1, +p.day, +p.hour, +p.minute);
}
function parseDT(v, params) {
  const m = String(v).match(/^(\d{4})(\d{2})(\d{2})(?:T(\d{2})(\d{2})(\d{2})?(Z)?)?$/);
  if (!m) return null;
  const allDay = !m[4] || params.VALUE === 'DATE';
  const w = Date.UTC(+m[1], +m[2] - 1, +m[3], m[4] ? +m[4] : 0, m[5] ? +m[5] : 0);
  return { t: m[7] ? romeWall(w) : w, allDay };
}
function parseDur(s) {
  const m = String(s).match(/^([+-])?P(?:(\d+)W)?(?:(\d+)D)?(?:T(?:(\d+)H)?(?:(\d+)M)?(?:(\d+)S)?)?$/);
  if (!m) return 0;
  const ms = ((+m[2] || 0) * 7 * 86400 + (+m[3] || 0) * 86400 + (+m[4] || 0) * 3600 + (+m[5] || 0) * 60 + (+m[6] || 0)) * 1000;
  return m[1] === '-' ? -ms : ms;
}
const WD = { SU: 0, MO: 1, TU: 2, WE: 3, TH: 4, FR: 5, SA: 6 };
const DAY = 86400000;

function parseICS(text, calName) {
  const lines = text.replace(/\r\n[ \t]/g, '').replace(/\n[ \t]/g, '').split(/\r?\n/);
  const events = []; let cur = null, name = calName;
  for (const line of lines) {
    if (line === 'BEGIN:VEVENT') { cur = { ex: [] }; continue; }
    if (line === 'END:VEVENT') { if (cur) events.push(cur); cur = null; continue; }
    const i = line.indexOf(':'); if (i < 0) continue;
    const left = line.slice(0, i), val = line.slice(i + 1);
    const [prop, ...ps] = left.split(';');
    const params = Object.fromEntries(ps.map(p => p.split('=')));
    if (!cur) { if (prop === 'X-WR-CALNAME' && !calName) name = val; continue; }
    const unesc = s => s.replace(/\\n/gi, ' ').replace(/\\([,;\\])/g, '$1').trim();
    if (prop === 'DTSTART') cur.start = parseDT(val, params);
    else if (prop === 'DTEND') cur.end = parseDT(val, params);
    else if (prop === 'DURATION') cur.dur = parseDur(val);
    else if (prop === 'SUMMARY') cur.title = unesc(val);
    else if (prop === 'LOCATION') cur.loc = unesc(val);
    else if (prop === 'UID') cur.uid = val;
    else if (prop === 'STATUS') cur.status = val;
    else if (prop === 'TRANSP') cur.transp = val;
    else if (prop === 'RRULE') cur.rrule = Object.fromEntries(val.split(';').map(p => p.split('=')));
    else if (prop === 'EXDATE') val.split(',').forEach(v => { const d = parseDT(v, params); if (d) cur.ex.push(d.t); });
    else if (prop === 'RECURRENCE-ID') { const d = parseDT(val, params); if (d) cur.rid = d.t; }
  }
  return { name, events };
}

function occurrences(ev, from, to) {
  const s = ev.start.t, len = ev.end ? ev.end.t - s : (ev.dur || (ev.start.allDay ? DAY : 3600000));
  const out = [], ex = new Set(ev.ex);
  const push = t => { if (!ex.has(t) && t + len > from && t < to) out.push([t, t + len]); };
  const r = ev.rrule;
  if (!r) { push(s); return out; }
  const iv = Math.max(1, +r.INTERVAL || 1), count = r.COUNT ? +r.COUNT : Infinity;
  const until = r.UNTIL ? (parseDT(r.UNTIL, {}) || { t: Infinity }).t : Infinity;
  const end = Math.min(to, until + 1);
  const sd = new Date(s), tod = s % DAY;
  let n = 0, guard = 0;
  const take = t => { if (t > until) return true; n++; if (n > count) return true; push(t); return false; };
  if (r.FREQ === 'DAILY') {
    for (let t = s; t < end && n < count && guard++ < 20000; t += iv * DAY) if (take(t)) break;
  } else if (r.FREQ === 'WEEKLY') {
    const days = (r.BYDAY ? r.BYDAY.split(',').map(d => WD[d.slice(-2)]) : [sd.getUTCDay()]).sort((a, b) => ((a + 6) % 7) - ((b + 6) % 7));
    const wkStart = s - tod - ((sd.getUTCDay() + 6) % 7) * DAY; // lunedì della prima settimana
    outer: for (let w = wkStart; w < end && guard++ < 5000; w += iv * 7 * DAY) {
      for (const d of days) { const t = w + ((d + 6) % 7) * DAY + tod; if (t < s) continue; if (t >= end) break outer; if (take(t)) break outer; }
    }
  } else if (r.FREQ === 'MONTHLY' || r.FREQ === 'YEARLY') {
    const step = r.FREQ === 'YEARLY' ? 12 * iv : iv;
    for (let k = 0; guard++ < 2000; k += step) {
      const y = sd.getUTCFullYear(), mo = sd.getUTCMonth() + k;
      let t;
      const bd = r.BYDAY && r.BYDAY.match(/^(-?\d)?([A-Z]{2})$/);
      if (bd && r.FREQ === 'MONTHLY') {
        const nth = +(bd[1] || 1), wd = WD[bd[2]];
        if (nth > 0) { const first = Date.UTC(y, mo, 1); const off = (wd - new Date(first).getUTCDay() + 7) % 7; t = first + (off + (nth - 1) * 7) * DAY + tod; }
        else { const last = Date.UTC(y, mo + 1, 0); const off = (new Date(last).getUTCDay() - wd + 7) % 7; t = last - (off + (-nth - 1) * 7) * DAY + tod; }
        if (new Date(t).getUTCMonth() !== ((mo % 12) + 12) % 12) continue;
      } else {
        const dom = r.BYMONTHDAY ? +r.BYMONTHDAY : sd.getUTCDate();
        t = Date.UTC(y, mo, dom) + tod;
        if (new Date(t).getUTCDate() !== dom) continue;
      }
      if (t >= end) break;
      if (take(t)) break;
    }
  } else push(s);
  return out;
}

const iso = t => new Date(t).toISOString().slice(0, 16);

export function agenda(texts, from, to) {
  const all = [];
  for (const { name, events } of texts) {
    const overrides = new Map();
    for (const e of events) if (e.rid != null && e.uid) overrides.set(e.uid + '|' + e.rid, e);
    for (const e of events) {
      if (!e.start || e.status === 'CANCELLED') continue;
      if (e.rid != null) { // istanza modificata di un evento ripetuto
        occurrences({ ...e, rrule: null, ex: [] }, from, to).forEach(([a, b]) => all.push({ a, b, e, name }));
        continue;
      }
      for (const [a, b] of occurrences(e, from, to)) {
        if (e.uid && overrides.has(e.uid + '|' + a)) continue;
        all.push({ a, b, e, name });
      }
    }
  }
  return all.sort((x, y) => x.a - y.a).slice(0, 300).map(({ a, b, e, name }) => ({
    start: iso(a), end: iso(b), allDay: !!e.start.allDay, title: e.title || '(senza titolo)', loc: e.loc || undefined, cal: name || undefined, free: e.transp === 'TRANSPARENT' || undefined
  }));
}

export default async function handler(req, res) {
  res.setHeader('Cache-Control', 'no-store');
  // Controllo pubblico senza dati personali: /api/calendar?check=1 (solo conteggi, nessun titolo)
  if (req.method === 'GET' && req.query && req.query.check) {
    const conf = redisConf(); if (!conf) return res.status(200).json({ archivio: 'non collegato' });
    try {
      const [cfg] = await redis(conf, [['GET', CFG]]);
      const urls = cfg.result ? JSON.parse(cfg.result) : [];
      const now = romeWall(Date.now()), from = now - (now % DAY), to = from + 7 * DAY;
      const out = await Promise.all(urls.map(async (u, i) => {
        try {
          const r = await fetch(u); const t = r.ok ? await r.text() : '';
          if (!t.includes('BEGIN:VCALENDAR')) return { calendario: i + 1, http: r.status, esito: 'non è un calendario' };
          const p = parseICS(t); const ev = agenda([p], from, to);
          return { calendario: i + 1, http: r.status, eventi_totali_nel_file: p.events.length, impegni_prossimi_7_giorni: ev.length, oggi: ev.filter(e => e.start.slice(0, 10) === new Date(from).toISOString().slice(0, 10)).length };
        } catch (e) { return { calendario: i + 1, esito: 'errore: ' + e.message }; }
      }));
      return res.status(200).json({ calendari_salvati: urls.length, dettaglio: out });
    } catch (e) { return res.status(200).json({ errore: e.message }); }
  }
  if (!authorized(req)) return res.status(401).json({ error: 'Codice di sincronizzazione mancante o errato' });
  const conf = redisConf();
  if (!conf) return res.status(500).json({ error: 'Archivio non collegato (Upstash Redis)' });
  try {
    if (req.method === 'POST') {
      let body = req.body; if (typeof body === 'string') { try { body = JSON.parse(body); } catch { body = {}; } }
      const urls = (Array.isArray(body && body.urls) ? body.urls : []).map(u => String(u).trim().replace(/^webcal:\/\//i, 'https://')).filter(Boolean).slice(0, 8);
      for (const u of urls) if (!/^https:\/\/.+/i.test(u)) return res.status(400).json({ error: 'Link non valido: deve iniziare con https://' });
      // verifica che i link funzionino prima di salvarli
      const logCal = o => redis(conf, [['SET', 'cal:last', JSON.stringify({ at: new Date().toLocaleString('it-IT', { timeZone: 'Europe/Rome' }), ...o })]]).catch(() => {});
      for (const u of urls) {
        let st = 0, t = '';
        try { const r = await fetch(u, { redirect: 'follow' }); st = r.status; t = r.ok ? await r.text() : ''; } catch (e) { st = 'rete: ' + e.message; }
        if (!t.includes('BEGIN:VCALENDAR')) {
          const host = (u.match(/^https:\/\/([^/]+)/) || [])[1] || '?';
          await logCal({ esito: 'link rifiutato', host, http: st, inizio_link: u.slice(0, 45) + '…' });
          const why = st === 404 ? 'Google risponde «non trovato»: il link è incompleto o è stato reimpostato. Ricopialo intero.' :
            st === 401 || st === 403 ? 'Google nega l\'accesso: probabilmente è un account della scuola dove l\'amministratore blocca i link iCal. Usa un calendario Gmail personale.' :
            !/calendar\.google\.com/.test(u) ? 'Il link non è di Google Calendar: copia «Indirizzo segreto in formato iCal».' :
            'Questo link non restituisce un calendario (risposta ' + st + '): copia «Indirizzo segreto in formato iCal».';
          return res.status(400).json({ error: why });
        }
      }
      await redis(conf, [urls.length ? ['SET', CFG, JSON.stringify(urls)] : ['DEL', CFG]]);
      await logCal({ esito: urls.length ? 'collegato' : 'scollegato', calendari: urls.length });
      return res.status(200).json({ ok: true, calendars: urls.length });
    }
    if (req.method === 'GET') {
      const [cfg] = await redis(conf, [['GET', CFG]]);
      const urls = cfg.result ? JSON.parse(cfg.result) : [];
      if (!urls.length) return res.status(200).json({ calendars: 0, events: [] });
      const days = Math.min(14, Math.max(1, parseInt(req.query.days, 10) || 7));
      const now = romeWall(Date.now()), from = now - (now % DAY), to = from + days * DAY;
      const texts = [], errors = [];
      await Promise.all(urls.map(async (u, i) => {
        try { const r = await fetch(u); if (!r.ok) throw new Error(r.status); texts[i] = parseICS(await r.text()); }
        catch (e) { errors.push('Calendario ' + (i + 1) + ' non raggiungibile'); }
      }));
      return res.status(200).json({ calendars: urls.length, events: agenda(texts.filter(Boolean), from, to), errors: errors.length ? errors : undefined, at: Date.now() });
    }
    res.setHeader('Allow', 'GET, POST');
    return res.status(405).json({ error: 'Metodo non consentito' });
  } catch (e) {
    return res.status(502).json({ error: 'Errore agenda: ' + e.message });
  }
}

export { parseICS };
