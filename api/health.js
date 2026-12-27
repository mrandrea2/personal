// Vercel Serverless Function — riceve i dati di Apple Salute da Health Auto Export
// (Automazione "REST API", formato JSON v2) e li salva in Upstash Redis (Vercel Storage).
// GET /api/health?days=35 restituisce i giorni salvati all'app.
//
// Variabili d'ambiente: create da Vercel collegando Upstash Redis al progetto
//   KV_REST_API_URL + KV_REST_API_TOKEN  (oppure UPSTASH_REDIS_REST_URL + UPSTASH_REDIS_REST_TOKEN)
// Accesso: header "Authorization: Bearer <token>". Nel codice c'è solo l'hash SHA-256 del token.

import { createHash, timingSafeEqual } from 'node:crypto';
import { syncStrava } from './_strava.js';
import { sendAll } from './push.js';
import { romeNow, morningMessage, dopoAllenamento } from './_logic.js';
import '../public/motore.js';
import SEED from './_seed.js';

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
const dayOf = s => {
  if (s == null || s === '') return null;
  if (typeof s === 'number') { const d = new Date(s < 1e12 ? s * 1000 : s); return isNaN(d) ? null : romeDay(d); }
  const str = String(s).trim();
  // con fuso esplicito (Z o +01:00 / +0100) converti all'ora di Roma: 2026-12-05T23:00:00Z è il 6 dicembre in Italia
  const z = str.match(/^(\d{4}-\d{2}-\d{2})[ T](\d{2}:\d{2})(:\d{2})?(\.\d+)?\s*(Z|[+-]\d{2}:?\d{2})$/);
  if (z) { let tz = z[5]; if (tz !== 'Z' && !tz.includes(':')) tz = tz.slice(0, 3) + ':' + tz.slice(3); const d = new Date(z[1] + 'T' + z[2] + (z[3] || ':00') + tz); if (!isNaN(d)) return romeDay(d); }
  const m = str.match(/^(\d{4}-\d{2}-\d{2})/);
  if (m) return m[1];
  const d = new Date(str); return isNaN(d) ? null : romeDay(d);
};
// snake_case → camelCase sui campi dei campioni (start_date → startDate, total_sleep → totalSleep)
const camel = o => { if (!o || typeof o !== 'object' || Array.isArray(o)) return o; const r = { ...o }; for (const k of Object.keys(o)) if (k.includes('_')) { const c = k.replace(/_([a-z])/g, (_, x) => x.toUpperCase()); if (r[c] == null) r[c] = o[k]; } return r; };
const hourOf = s => { const m = String(s || '').match(/^\d{4}-\d{2}-\d{2}[ T](\d{2})/); return m ? +m[1] : 0; };
function nextDay(d) { const x = new Date(d + 'T12:00:00Z'); x.setUTCDate(x.getUTCDate() + 1); return x.toISOString().slice(0, 10); }
const num = v => (typeof v === 'number' ? v : parseFloat(v));
const WKIT = { 'Running': 'Corsa', 'Outdoor Run': 'Corsa', 'Indoor Run': 'Corsa', 'Walking': 'Camminata', 'Outdoor Walk': 'Camminata', 'Traditional Strength Training': 'Forza', 'Functional Strength Training': 'Forza funzionale', 'Cycling': 'Bici', 'Outdoor Cycle': 'Bici', 'Volleyball': 'Pallavolo', 'Tennis': 'Tennis', 'Yoga': 'Yoga', 'High Intensity Interval Training': 'HIIT', 'Core Training': 'Core', 'Jump Rope': 'Funicella', 'Flexibility': 'Mobilità', 'Cooldown': 'Defaticamento' };

// ---- Parser tollerante: accetta il JSON di Health Auto Export (v1/v2, Daily o Raw) e il CSV ----
const METRIC = name => {
  const n = String(name || '')
    .replace(/^HK(Quantity|Category|Correlation|Workout)?TypeIdentifier/, '')
    .replace(/([a-z])([A-Z])/g, '$1 $2')
    .toLowerCase().replace(/[_\-.]+/g, ' ').replace(/\(.*?\)/g, '').replace(/\s+/g, ' ').trim();
  if (/variabilit|variability|hrv/.test(n)) return 'hrv';
  if (/resting ?heart|riposo/.test(n)) return 'rhr';
  if (n.startsWith('workout') || n.startsWith('allenament')) return null;
  if (/^(step count|steps|step|passi|conteggio passi)$/.test(n)) return 'steps';
  if (/^(active energy|active energy burned|energia attiva|calorie attive)$/.test(n)) return 'kcal';
  if (/exercise time|esercizio/.test(n)) return 'ex';
  if (/^sleep session total sleep$/.test(n)) return 'sleep_s_total';
  if (/^sleep session deep$/.test(n)) return 'sleep_s_deep';
  if (/^sleep session rem$/.test(n)) return 'sleep_s_rem';
  if (/^sleep session awake$/.test(n)) return 'sleep_s_awake';
  if (/sleep analysis|analisi del sonno|^sleep$|sonno/.test(n)) return 'sleep';
  return null;
};
const pick = (o, ...ks) => { for (const k of ks) if (o[k] != null && o[k] !== '') return o[k]; return undefined; };
const toHours = (v, u) => { u = String(u || '').toLowerCase(); if (u === 's' || u === 'sec') return v / 3600; if (u === 'min') return v / 60; return v; };

function newAcc() {
  const days = {};
  const D = k => (days[k] ||= { hrv: [], rhr: [], sums: {}, sleep: {}, wk: [] });
  const add = (o, f, v) => { o[f] = (o[f] || 0) + v; };
  return { days, D, add };
}

function addSleepPoint(acc, p, units) {
  const end = pick(p, 'sleepEnd', 'endDate', 'end', 'inBedEnd');
  let k = dayOf(end) || dayOf(pick(p, 'date', 'startDate', 'start'));
  if (!k) return;
  if (!end && hourOf(pick(p, 'date', 'startDate')) >= 12) k = nextDay(k);
  const s = acc.D(k).sleep;
  const lab = [p.label, p.stage, p.value, p.category].find(x => typeof x === 'string' && x); const stage = String(lab || '').toLowerCase();
  if (stage && pick(p, 'qty') != null && typeof p.qty === 'number') { // campione grezzo di una fase
    const q = toHours(num(p.qty), units); if (isNaN(q)) return;
    if (stage.includes('awake') || stage.includes('sveglio')) acc.add(s, 'awake', q);
    else if (stage.includes('inbed') || stage.includes('in bed') || stage.includes('a letto')) acc.add(s, 'inbed', q);
    else { acc.add(s, 'total', q); if (stage.includes('deep')) acc.add(s, 'deep', q); if (stage.includes('rem')) acc.add(s, 'rem', q); }
    return;
  }
  if (stage && pick(p, 'startDate', 'start') && end) { // campione grezzo con inizio/fine e senza qty
    const a = Date.parse(String(pick(p, 'startDate', 'start')).replace(' ', 'T').replace(/ ([+-]\d{2})(\d{2})$/, '$1:$2'));
    const b = Date.parse(String(end).replace(' ', 'T').replace(/ ([+-]\d{2})(\d{2})$/, '$1:$2'));
    if (isNaN(a) || isNaN(b) || b <= a) return;
    const q = (b - a) / 3600000;
    if (stage.includes('awake')) acc.add(s, 'awake', q); else if (!stage.includes('inbed')) { acc.add(s, 'total', q); if (stage.includes('deep')) acc.add(s, 'deep', q); if (stage.includes('rem')) acc.add(s, 'rem', q); }
    return;
  }
  const tot = num(pick(p, 'totalSleep', 'asleep', 'sleep'));
  if (!isNaN(tot)) acc.add(s, 'total', toHours(tot, units));
  for (const f of ['deep', 'rem', 'awake']) { const v = num(p[f]); if (!isNaN(v)) acc.add(s, f, toHours(v, units)); }
}

function addMetric(acc, name, units, points, seen) {
  const f = METRIC(name); seen[name] = (seen[name] || 0) + (points ? points.length : 0);
  if (!f || !Array.isArray(points)) return;
  units = String(units || '').toLowerCase();
  for (let p of points) {
    if (!p || typeof p !== 'object') continue;
    p = camel(p);
    if (f === 'sleep') { addSleepPoint(acc, p, units); continue; }
    const k = dayOf(pick(p, 'date', 'startDate', 'start', 'timestamp', 'time', 'day', 'endDate')); if (!k) continue;
    const v = num(pick(p, 'qty', 'Avg', 'avg', 'average', 'mean', 'value', 'quantity', 'sum', 'total', 'count')); if (isNaN(v)) continue;
    const d = acc.D(k);
    if (f === 'hrv') { d.hrv.push(v); const hh = hourOf(pick(p, 'date', 'startDate', 'start', 'timestamp')); if (hh < 9) (d.hrvN ||= []).push(v); }
    else if (f === 'rhr') d.rhr.push(v);
    else if (f === 'steps') acc.add(d.sums, 'steps', v);
    else if (f === 'kcal') acc.add(d.sums, 'kcal', units === 'kj' ? v / 4.184 : v);
    else if (f === 'ex') acc.add(d.sums, 'ex', units === 'hr' ? v * 60 : units === 's' ? v / 60 : v);
  }
}

function addWorkout(acc, w) {
  w = camel(w); if (!w.name && (w.displayName || w.activityType || w.workoutType)) w.name = w.displayName || w.activityType || w.workoutType;
  const k = dayOf(pick(w, 'start', 'startDate', 'date')); if (!k) return;
  let min = null;
  const P = x => Date.parse(String(x || '').replace(' ', 'T').replace(/ ([+-]\d{2})(\d{2})$/, '$1:$2'));
  const s = P(pick(w, 'start', 'startDate')), e = P(pick(w, 'end', 'endDate'));
  if (!isNaN(s) && !isNaN(e) && e > s) min = Math.round((e - s) / 60000);
  else { const d = w.duration; const v = num(d && typeof d === 'object' ? d.qty : d); if (v > 0) min = Math.round(v > 400 ? v / 60 : v); }
  const nm = String(pick(w, 'name', 'workoutActivityType', 'type') || 'Allenamento');
  acc.D(k).wk.push((WKIT[nm] || nm) + (min ? ' ' + min + "'" : ''));
}

// Cerca metriche e allenamenti ovunque si trovino nel JSON (le versioni dell'app li annidano in modo diverso)
const TYPE_KEYS = ['type', 'identifier', 'dataType', 'quantityType', 'sampleType', 'metric', 'name'];
const isPoint = o => o && typeof o === 'object' && !Array.isArray(o) && (pick(o, 'date', 'startDate', 'start_date', 'start', 'timestamp', 'time', 'day', 'endDate', 'end_date') != null);
const TYPE_FIELDS = ['name', 'display_name', 'displayName', 'id', 'type', 'identifier', 'metric', 'dataType', 'data_type', 'quantityType', 'quantity_type', 'sampleType', 'sample_type', 'metricName', 'metric_name', 'hkType', 'key', 'category'];
function walkJSON(obj, acc, seen, depth = 0) {
  if (!obj || typeof obj !== 'object' || depth > 8) return;
  if (Array.isArray(obj)) {
    for (const it of obj) {
      if (!it || typeof it !== 'object') continue;
      if (it.name != null && Array.isArray(it.data)) { addMetric(acc, it.name, it.units || it.unit, it.data, seen); continue; }
      if ((it.start || it.startDate || it.start_date) && (it.workoutActivityType || it.activity_type || it.display_name || (it.name && (it.end || it.endDate || it.duration != null)) ) && !METRIC(it.name) && !Array.isArray(it.data) && !/sleep/i.test(String(it.name))) { seen.__workouts = (seen.__workouts || 0) + 1; addWorkout(acc, it); continue; }
      // campione "piatto" stile HealthKit: {type, value, startDate, endDate, unit}
      if (isPoint(it)) { const tk = TYPE_FIELDS.find(k => typeof it[k] === 'string' && METRIC(it[k])); if (tk) { addMetric(acc, it[tk], it.unit || it.units, [it], seen); continue; } }
      walkJSON(it, acc, seen, depth + 1);
    }
    return;
  }
  // oggetto metrica generico: {name|type|identifier: "...", <qualunque_campo>: [campioni]}
  const tf = TYPE_FIELDS.find(f => typeof obj[f] === 'string' && METRIC(obj[f]));
  if (tf) {
    let used = false;
    for (const [k, v] of Object.entries(obj)) if (Array.isArray(v) && v.length && isPoint(v[0])) { addMetric(acc, obj[tf], obj.units || obj.unit || obj.unitName, v, seen); used = true; }
    if (!used && isPoint(obj)) { addMetric(acc, obj[tf], obj.units || obj.unit, [obj], seen); used = true; }
    if (used) return;
  }
  for (const [k, v] of Object.entries(obj)) {
    if (k === 'route' || k === 'heartRateData' || k === 'heartRateRecovery' || k === 'stepCount' || k === 'activeEnergy' || k === 'walkingAndRunningDistance') continue; // dettagli interni agli allenamenti
    // metriche come chiavi: {"heart_rate_variability": [{date, qty}]}
    if (Array.isArray(v) && v.length && isPoint(v[0]) && METRIC(k)) { addMetric(acc, k, obj.units || '', v, seen); continue; }
    if (v && typeof v === 'object' && !Array.isArray(v) && Array.isArray(v.data) && v.data.length && isPoint(v.data[0]) && METRIC(k)) { addMetric(acc, k, v.units || v.unit, v.data, seen); continue; }
    walkJSON(v, acc, seen, depth + 1);
  }
}
// Struttura del JSON ricevuto: solo nomi dei campi e tipi, mai i valori
function typeNames(o, out = new Set(), d = 0) {
  if (!o || typeof o !== 'object' || d > 6 || out.size > 40) return out;
  if (Array.isArray(o)) { for (const x of o.slice(0, 200)) typeNames(x, out, d + 1); return out; }
  for (const f of TYPE_FIELDS) if (typeof o[f] === 'string' && o[f].length < 80) out.add(o[f]);
  for (const v of Object.values(o)) if (v && typeof v === 'object') typeNames(v, out, d + 1);
  return out;
}
function shape(o, d = 0) {
  if (d > 5) return '…';
  if (Array.isArray(o)) return o.length ? [shape(o[0], d + 1), 'x' + o.length] : [];
  if (o && typeof o === 'object') { const r = {}; for (const k of Object.keys(o).slice(0, 15)) r[k] = (k === 'name' || k === 'type' || k === 'units' || k === 'unit' || k === 'identifier') && typeof o[k] === 'string' ? '«' + o[k].slice(0, 60) + '»' : shape(o[k], d + 1); return r; }
  return typeof o;
}

// CSV come quello esportato a mano: date,metric,value,unit,source
function parseCSV(text, acc, seen) {
  const lines = String(text).split(/\r?\n/);
  const head = (lines.shift() || '').toLowerCase().split(',').map(x => x.trim().replace(/^"|"$/g, ''));
  const iD = head.indexOf('date'), iM = head.indexOf('metric'), iV = head.indexOf('value'), iU = head.indexOf('unit');
  if (iD < 0 || iM < 0 || iV < 0) return false;
  const wk = {}, dur = {};
  for (const l of lines) {
    if (!l || l.includes('Workout Route') || l.includes('Workout - ') || l.includes('Workout Heart Rate') || l.includes('Workout Event')) continue;
    const c = l.split(','); const name = (c[iM] || '').replace(/^"|"$/g, ''); seen[name] = (seen[name] || 0) + 1;
    const dt = new Date(c[iD]); if (isNaN(dt)) continue;
    const k = romeDay(dt), unit = iU >= 0 ? c[iU] : '', raw = (c[iV] || '').replace(/^"|"$/g, ''), v = parseFloat(raw);
    if (name === 'Workout') { wk[dt.getTime()] = { k, n: raw }; continue; }
    if (name === 'Workout Duration') { dur[dt.getTime()] = v; continue; }
    const f = METRIC(name); if (!f || isNaN(v)) continue;
    if (f.startsWith('sleep_s_')) {
      const h = romeHour(dt), day = h >= 12 ? nextDay(k) : k, s = acc.D(day).sleep, part = f.slice(8);
      acc.add(s, part === 'total' ? 'total' : part, toHours(v, unit)); continue;
    }
    if (f === 'sleep') continue; // le fasi grezze del CSV sono già riassunte nelle "Sleep Session"
    const d = acc.D(k);
    if (f === 'hrv') { d.hrv.push(v); if (romeHour(dt) < 9) (d.hrvN ||= []).push(v); } else if (f === 'rhr') d.rhr.push(v);
    else acc.add(d.sums, f, f === 'kcal' && unit === 'kJ' ? v / 4.184 : v);
  }
  for (const [t, w] of Object.entries(wk)) acc.D(w.k).wk.push((WKIT[w.n] || w.n) + (dur[t] ? ' ' + Math.round(dur[t] / 60) + "'" : ''));
  return true;
}
const romeFmt = new Intl.DateTimeFormat('en-CA', { timeZone: 'Europe/Rome', year: 'numeric', month: '2-digit', day: '2-digit', hour: '2-digit', hourCycle: 'h23' });
const romeDay = d => { const p = Object.fromEntries(romeFmt.formatToParts(d).map(x => [x.type, x.value])); return p.year + '-' + p.month + '-' + p.day; };
const romeHour = d => +Object.fromEntries(romeFmt.formatToParts(d).map(x => [x.type, x.value])).hour;

function finish(acc) {
  const out = {};
  const avg = l => l.reduce((a, b) => a + b, 0) / l.length;
  for (const [k, a] of Object.entries(acc.days)) {
    const h = {};
    const med = l => { const x = [...l].sort((p, q) => p - q), m = x.length >> 1; return x.length % 2 ? x[m] : (x[m - 1] + x[m]) / 2; };
    if (a.hrv.length) h.hrv = Math.round(med(a.hrvN && a.hrvN.length ? a.hrvN : a.hrv) * 10) / 10;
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

// ---- Comando Rapido di iPhone (gratuito): un dizionario semplice inviato ogni mattina ----
// { fonte:"comando-rapido", data:"2026-12-09", hrv_mattino, hrv_notte:[…] o "42\n45", fc_riposo, fc_sonno, resp,
//   sonno_ore | sonno_min, profondo_min, rem_min, sveglio_min, inizio_sonno, fine_sonno, passi, kcal, esercizio_min,
//   allenamenti:[{tipo, data, durata_min, km, fc_media}] }  — numeri anche come testo con la virgola ("45,3 ms")
const SC_KEYS = ['minuti', 'hrv_mattino', 'hrv_notte', 'fc_riposo', 'fc_sonno', 'sonno_ore', 'sonno_min', 'hrv_v', 'sonno_v'];
const isShortcut = b => b && typeof b === 'object' && !Array.isArray(b) && (/comando|shortcut/i.test(String(b.fonte || b.source || '')) || SC_KEYS.some(k => b[k] != null));
const nums = v => {
  if (v == null || v === '') return [];
  if (typeof v === 'number') return isFinite(v) ? [v] : [];
  if (Array.isArray(v)) return v.flatMap(nums);
  if (typeof v === 'object') return nums(v.value ?? v.qty ?? v.valore);
  // durate scritte dal Comando Rapido: «1 h 20 min», «1 ora e 5 minuti», «45 min» → minuti
  if (typeof v === 'string' && /\d\s*(h|ora|ore|hr|min)/i.test(v) && !/\n/.test(v)) {
    const hh = v.match(/(\d+(?:[.,]\d+)?)\s*(?:h|ora|ore|hr)/i), mm = v.match(/(\d+(?:[.,]\d+)?)\s*min/i);
    if (hh || mm) return [(hh ? parseFloat(hh[1].replace(',', '.')) * 60 : 0) + (mm ? parseFloat(mm[1].replace(',', '.')) : 0)];
  }
  return String(v).split(/[\n;|]+|,\s+/).map(x => { x = x.trim(); if (/^\d{1,3}([.,]\d{3})+$/.test(x)) x = x.replace(/[.,]/g, ''); return parseFloat(x.replace(',', '.').replace(/[^\d.\-]/g, '')); }).filter(x => isFinite(x));
};
const one = v => { const l = nums(v); return l.length ? l.reduce((a, b) => a + b, 0) / l.length : null; };
const median = l => { const x = [...l].sort((a, b) => a - b), m = x.length >> 1; return x.length % 2 ? x[m] : (x[m - 1] + x[m]) / 2; };
const r1 = x => Math.round(x * 10) / 10;
const hhmm = s => { const m = String(s || '').match(/(\d{1,2})[:.](\d{2})/); return m ? m[1].padStart(2, '0') + ':' + m[2] : null; };
// ---- Comando Rapido v2 (file pronto da importare): campioni grezzi, la logica la fa il server ----
// hrv_v/hrv_i, fcr_v/fcr_i, fc_v/fc_i, resp_v/resp_i, sonno_v/sonno_i/sonno_f: liste separate da a capo; inviato = ora di invio
const lines = v => Array.isArray(v) ? v.map(String) : String(v ?? '').split(/\r?\n/).map(x => x.trim()).filter(Boolean);
const MESI_IT = { gen: 0, feb: 1, mar: 2, apr: 3, mag: 4, giu: 5, lug: 6, ago: 7, set: 8, ott: 9, nov: 10, dic: 11, jan: 0, may: 4, jun: 5, jul: 6, aug: 7, sep: 8, oct: 9, dec: 11 };
const romeTs = (y, mo, d, h, mi, se) => { // ora locale di Roma → timestamp
  const guess = Date.UTC(y, mo, d, h, mi, se || 0);
  const off = new Date(guess).toLocaleString('sv-SE', { timeZone: 'Europe/Rome' });
  const back = Date.parse(off.replace(' ', 'T') + 'Z');
  return guess - (back - guess);
};
const tms = x => {
  const s = String(x).trim(); if (!s) return null;
  if (/^\d{4}-\d{2}-\d{2}T/.test(s)) { const t = Date.parse(s); if (isFinite(t)) return t; }
  let m = s.match(/(\d{1,2})[\/.](\d{1,2})[\/.](\d{2,4}),?\s*(?:alle(?: ore)?\s*)?(\d{1,2})[:.](\d{2})(?:[:.](\d{2}))?/i);
  if (m) { const y = +m[3] < 100 ? 2000 + +m[3] : +m[3]; return romeTs(y, +m[2] - 1, +m[1], +m[4], +m[5], m[6] ? +m[6] : 0); }
  m = s.match(/(\d{1,2})\s+([a-zà]{3})[a-z]*\.?\s+(\d{4}),?\s*(?:alle(?: ore)?\s*|at\s*)?(\d{1,2})[:.](\d{2})(?:[:.](\d{2}))?/i);
  if (m && MESI_IT[m[2].toLowerCase()] != null) return romeTs(+m[3], MESI_IT[m[2].toLowerCase()], +m[1], +m[4], +m[5], m[6] ? +m[6] : 0);
  const t = Date.parse(s); return isFinite(t) ? t : null;
};
const num1 = x => { const m = String(x).replace(',', '.').match(/-?\d+(?:\.\d+)?/); return m ? parseFloat(m[0]) : null; };
function pairs(vals, times) {
  const v = lines(vals), t = lines(times), out = [];
  for (let i = 0; i < Math.min(v.length, t.length); i++) { const n = num1(v[i]), ts = tms(t[i]); if (n != null && ts != null) out.push({ v: n, t: ts }); }
  return out;
}
const unionMin = iv => { // minuti coperti da intervalli che possono sovrapporsi (iPhone + Watch)
  const x = iv.filter(a => a[1] > a[0]).sort((a, b) => a[0] - b[0]); let tot = 0, cs = null, ce = null;
  for (const [a, b] of x) { if (ce == null || a > ce) { if (ce != null) tot += ce - cs; cs = a; ce = b; } else if (b > ce) ce = b; }
  if (ce != null) tot += ce - cs; return tot / 60000;
};
const romeKey = ts => new Date(ts).toLocaleDateString('sv-SE', { timeZone: 'Europe/Rome' });
const romeHM = ts => new Date(ts).toLocaleTimeString('it-IT', { timeZone: 'Europe/Rome', hour: '2-digit', minute: '2-digit' });
// nome della fase scritto da Comandi, in italiano o inglese
const fase = v => { const t = String(v).toLowerCase(); return /letto|in bed|inbed/.test(t) ? 'letto' : /svegli|awake/.test(t) ? 'awake' : /profond|deep/.test(t) ? 'deep' : /\brem\b/.test(t) ? 'rem' : /core|principal|essenzial|legger/.test(t) ? 'core' : null; };
// Il respiro si misura solo mentre dormi, ogni 10 minuti circa: dice quanto è durata la notte anche se le fasi non arrivano.
// Un buco oltre i 20 minuti è veglia.
function sonnoRespiro(seg) {
  const t = seg.map(x => x.a).sort((a, c) => a - c); if (t.length < 12) return null;
  let m = 5; for (let i = 1; i < t.length; i++) { const d = (t[i] - t[i - 1]) / 60000; m += d <= 20 ? d : 10; }
  return m >= 120 ? { min: m, da: t[0], a: t[t.length - 1] + 5 * 60000 } : null;
}
// Notte salvata con una fase sola (solo REM: 1h22 di sonno e 278' sveglio): non è una notte vera
export const notteRotta = h => !!h && h.sleep != null && !h.sleepOk && h.awake > 60 && h.awake > h.sleep * 60;
function parseShortcutV2(b, seen) {
  const now = tms(b.inviato) || Date.now(), k = romeKey(now), h = {};
  // sonno: sessione che finisce nelle ultime 18 ore
  const sl = []; let tronco = null, sveglio = [];
  const recenti = l => { const n = 600; return l.length <= n ? l : (tms(l[0]) || 0) >= (tms(l[l.length - 1]) || 0) ? l.slice(0, n) : l.slice(-n); };
  const addStage = (lab, I, F, V) => { const si = recenti(lines(I)), sf = recenti(lines(F)), sv = V ? recenti(lines(V)).map(fase) : []; if (lines(I).length !== lines(F).length) return; for (let i = 0; i < si.length; i++) { const a = tms(si[i]), e = tms(sf[i]); if (a != null && e != null && e > a && e <= now + 600000 && e >= now - 30 * 3600000) sl.push({ l: (sv.length === si.length && sv[i]) || lab, a, e }); } };
  if (b.scor_i != null || b.sdeep_i != null) {
    // se il filtro per fase non ha funzionato le quattro liste sono uguali: allora non so le fasi
    const same = String(b.scor_i) === String(b.sdeep_i) && String(b.sdeep_i) === String(b.srem_i);
    if (same) { addStage('sonno', b.scor_i, b.scor_f); seen.fasi_sonno = 'non distinte'; }
    else {
      // se l'azione del «Core» non ha filtro, contiene tutti i pezzi di sonno (anche Profondo/REM): allora è il totale
      const ds = new Set([...lines(b.sdeep_i), ...lines(b.srem_i)]);
      const tutto = lines(b.scor_i).some(x => ds.has(x));
      addStage(tutto ? 'tutto' : 'core', b.scor_i, b.scor_f, b.scor_v); addStage('deep', b.sdeep_i, b.sdeep_f); addStage('rem', b.srem_i, b.srem_f); addStage('awake', b.sawk_i, b.sawk_f);
      seen.fasi_sonno = tutto ? 'totale + fasi' : 'ok';
      // L'elenco del comando ha un limite (40 pezzi): in una notte spezzata mancano le prime ore. Le ricostruisco sotto.
      const n = lines(b.scor_i).length; if ([40, 100, 200, 300, 500].includes(n)) tronco = Math.min(...sl.filter(x => x.l === 'core' || x.l === 'tutto').map(x => x.a));
      seen.sonno_pezzi = [n, lines(b.sdeep_i).length, lines(b.srem_i).length, lines(b.sawk_i).length];
    }
  } else {
    const sv = lines(b.sonno_v), si = lines(b.sonno_i), sf = lines(b.sonno_f);
    for (let i = 0; i < Math.min(sv.length, si.length, sf.length); i++) { const a = tms(si[i]), e = tms(sf[i]); if (a != null && e != null && e <= now + 600000 && e >= now - 18 * 3600000) sl.push({ l: 'sonno', a, e }); }
  }
  // il respiro viene misurato solo durante il sonno: segna quando comincia davvero la notte
  for (const x of pairs(b.resp_v, b.resp_i)) if (x.v > 4 && x.v < 40 && x.t >= now - 30 * 3600000 && x.t <= now) sl.push({ l: 'segno', a: x.t, e: x.t + 60000 });
  seen.respiri = sl.filter(x => x.l === 'segno').length;
  let w0 = null, w1 = null;
  // la notte: la sessione più lunga che finisce oggi e comincia tra le 19 e le 10 (buchi < 3 ore). Un pisolino non la sostituisce.
  if (sl.length) {
    const gruppi = [];
    for (const x of [...sl].sort((p, q) => p.a - q.a)) { const g = gruppi[gruppi.length - 1]; if (g && x.a - g.e < 3 * 3600000) { g.l.push(x); g.e = Math.max(g.e, x.e); } else gruppi.push({ l: [x], e: x.e }); }
    const ore = g => unionMin(g.l.filter(x => !/letto|bed|svegli|awake|segno/.test(x.l)).map(x => [x.a, x.e]));
    const notti = gruppi.filter(g => { const hh = romeHour(new Date(g.l[0].a)); return romeKey(g.e) === k && (hh >= 19 || hh < 10); }).sort((p, q) => ore(q) - ore(p));
    sl.length = 0; if (notti.length) sl.push(...notti[0].l);
  }
  // quanto è durata la notte secondo il respiro o, se manca, secondo tutti i pezzi arrivati: serve a controllare il risultato
  const respiro = sonnoRespiro(sl.filter(x => x.l === 'segno')), tuttiPezzi = sl.filter(x => !/letto|awake|segno/.test(x.l)), minPezzi = unionMin(tuttiPezzi.map(x => [x.a, x.e]));
  const conCore = sl.some(x => x.l === 'core'), conVeglia = sl.some(x => x.l === 'awake');
  if (sl.length) {
    // «A letto» copre tutta la notte e si sovrappone alle fasi: non è sonno
    const fasi = sl.filter(x => x.l !== 'segno' && x.l !== 'letto'), certe = fasi.filter(x => /deep|rem|awake/.test(x.l));
    const vero = fasi.filter(x => fasi.filter(y => y !== x && y.a > x.a + 1000 && y.a < x.e - 1000).length < 2 &&
      !(x.l === 'tutto' && certe.some(y => (y.a !== x.a || y.e !== x.e) && Math.min(x.e, y.e) - Math.max(x.a, y.a) > 90000)));
    const asleep = vero.filter(x => !/letto|bed|svegli|awake/.test(x.l)), win = asleep.length ? asleep : vero;
    if (win.length) {
      w0 = Math.min(...win.map(x => x.a)); w1 = Math.max(...win.map(x => x.e));
      const iv = re => vero.filter(x => re.test(x.l)).map(x => [x.a, x.e]), dorme = asleep.map(x => [x.a, x.e]);
      sveglio = iv(/svegli|awake/);
      // prime ore mancanti: le fasi del Watch sono continue, quindi dall'inizio della notte tutto ciò che non è veglia è sonno
      const inizio = Math.min(w0, ...sl.map(x => x.a)), manca = tronco != null && tronco - inizio > 5 * 60000;
      const senzaVeglia = !sveglio.length && asleep.some(x => x.l === 'tutto'), stima = manca || senzaVeglia;
      if (manca) { dorme.push([inizio, tronco]); w0 = inizio; }
      const dentro = sveglio.filter(x => x[1] > w0 && x[0] < w1);
      const tot = unionMin([...dorme, ...dentro]) - unionMin(dentro); // sonno = tutto meno la veglia, contata una volta sola
      if (tot > 30) { h.sleep = Math.round(tot / 60 * 100) / 100; h.sleepStima = senzaVeglia ? 2 : manca ? 1 : 0; seen.sonno = fasi.length; }
      const deep = unionMin(iv(/profond|deep/)), rem = unionMin(iv(/rem/)), awake = sveglio.length ? unionMin(dentro) : senzaVeglia ? 0 : (w1 - w0) / 60000 - tot; // le fasi del Watch sono continue: i buchi sono veglia
      if (deep) h.deep = Math.round(deep); if (rem) h.rem = Math.round(rem); if (!senzaVeglia && (awake || tot > 30)) h.awake = Math.round(awake);
      h.sleepStart = romeHM(w0); h.sleepEnd = romeHM(w1);
    }
  }
  // controllo finale: se il conto delle fasi copre molto meno della notte, o c'è più veglia che sonno, quelle fasi non sono la notte
  const conto = (h.sleep || 0) * 60, durata = respiro ? respiro.min : minPezzi;
  if ((respiro || tuttiPezzi.length) && (conto < durata * (['core', 'deep', 'rem', 'awake'].every(f => sl.some(x => x.l === f)) ? 0.7 : 0.88) || (!respiro && conto < 150 && !(conCore && conVeglia && conto > 60 && sl.some(x => /rem|deep/.test(x.l)))) || (h.awake > 60 && h.awake > conto && !(conCore && conVeglia)))) {
    for (const f of ['sleep', 'deep', 'rem', 'awake', 'sleepStart', 'sleepEnd', 'sleepStima', 'sleepOk']) delete h[f];
    seen.sonno_incompleto = 1; sveglio = [];
    if (durata >= 150 && (respiro || minPezzi > conto * 1.4)) {
      w0 = Math.min(...tuttiPezzi.map(x => x.a), respiro ? respiro.da : Infinity); w1 = Math.max(...tuttiPezzi.map(x => x.e), respiro ? respiro.a : 0);
      h.sleep = Math.round(durata / 60 * 100) / 100; h.sleepStima = 3; h.sleepStart = romeHM(w0); h.sleepEnd = romeHM(w1);
    }
  } else if (h.sleep != null && conCore && conVeglia) h.sleepOk = 1;
  const hrv = pairs(b.hrv_v, b.hrv_i).filter(x => x.v > 5 && x.v < 300 && x.t <= now + 60000);
  const fcAll = pairs(b.fc_v, b.fc_i).filter(x => x.v > 25 && x.v < 220 && x.t <= now + 60000);
  // controllo: la misura HRV più recente degli ultimi 30 minuti, con la SUA ora, e la FC di quel minuto
  const m = hrv.filter(x => x.t >= now - 30 * 60000 && (w1 == null || x.t > w1)).sort((p, q) => q.t - p.t)[0];
  const media = l => l.length ? Math.round(l.reduce((p, x) => p + x.v, 0) / l.length) : null;
  const fcOra = media(fcAll.filter(x => x.t >= now - 5 * 60000));
  if (m) { const c = { t: m.t, hrv: r1(m.v) }, f = media(fcAll.filter(x => Math.abs(x.t - m.t) <= 90000)) ?? fcOra; if (f) c.fc = f; h.checks = [c]; seen.controllo_ore = romeHM(m.t); }
  else if (fcOra) h.checks = [{ t: now, fc: fcOra }];
  // senza sonno registrato la notte è da mezzanotte alle 8, mai le ore del giorno
  const inWin = x => w0 != null ? x.t >= w0 && x.t <= w1 : romeKey(x.t) === k && romeHour(new Date(x.t)) < 8 && !(m && x.t === m.t);
  const night = hrv.filter(inWin).map(x => x.v);
  if (night.length) { h.hrv = r1(median(night)); h.hrvN = night.length; seen.hrv_notte = night.length; }
  // misura del mattino: solo se fatta davvero al mattino (4–11) ed entro 3 ore dal risveglio
  if (m) { const hh = romeHour(new Date(m.t)); if (hh >= 4 && hh < 11 && (w1 == null || m.t - w1 <= 3 * 3600000)) { h.hrvMat = r1(m.v); h.hrvMatT = m.t; seen.hrv_mattino = 1; } }
  const fcr = pairs(b.fcr_v, b.fcr_i).filter(x => x.v > 25 && x.v < 120 && x.t >= now - 54 * 3600000).sort((a, b2) => b2.t - a.t)[0];
  const fcN = fcAll.filter(x => x.v < 200 && w0 != null && inWin(x) && !sveglio.some(y => x.t >= y[0] && x.t <= y[1])), fc = fcN.map(x => x.v);
  // dopo un allenamento la lista (limitata) può coprire solo la fine della notte: in quel caso non la uso
  if (fc.length >= 5 && Math.min(...fcN.map(x => x.t)) <= w0 + (w1 - w0) * 0.3) { h.hrSleep = Math.round(fc.reduce((a, c) => a + c, 0) / fc.length); h.hrSleepN = fc.length; seen.fc_sonno = fc.length; }
  const rs = pairs(b.resp_v, b.resp_i).filter(x => x.v > 4 && x.v < 40 && inWin(x)).map(x => x.v);
  if (rs.length) { h.resp = r1(rs.reduce((a, c) => a + c, 0) / rs.length); h.respN = rs.length; seen.resp = rs.length; }
  // km di camminata+corsa e minuti di esercizio, sommati per giorno (oggi e ieri)
  const out = {};
  for (const [key, field, f] of [['dist', 'km', v => v], ['ex', 'ex', v => v]]) {
    let pr = pairs(b[key + '_v'], b[key + '_i']); if (!pr.length) continue;
    if (key === 'dist') { const raw = lines(b.dist_v); const unit = raw.find(x => /[a-z]/i.test(x)) || ''; const inM = /\bm\b|metri/i.test(unit) && !/km/i.test(unit); const med = median(pr.map(x => x.v)); pr = pr.map(x => ({ ...x, v: inM || (!/km/i.test(unit) && med > 50) ? x.v / 1000 : x.v })); }
    const by = {}; for (const x of pr) { const d = romeKey(x.t); by[d] = (by[d] || 0) + f(x.v); }
    for (const d of Object.keys(by).sort().slice(-2)) (out[d] ||= {})[field] = field === 'km' ? r1(by[d]) : Math.round(by[d]);
    seen[key] = pr.length;
  }
  // controllo per chi invia (mai salvato): primi valori grezzi e risultati
  const raw = f => lines(b[f]).slice(0, 3);
  seen.controllo = { ora_invio: b.inviato || null, hrv: raw('hrv_v'), hrv_ore: raw('hrv_i'), fc_riposo: raw('fcr_v'), fc_riposo_ore: raw('fcr_i'), fc: raw('fc_v'), fc_ore: raw('fc_i'),
    sonno_core: [lines(b.scor_i).length, raw('scor_i')[0] || null, raw('scor_f')[0] || null], sonno_deep: lines(b.sdeep_i).length, sonno_rem: lines(b.srem_i).length, sonno_sveglio: lines(b.sawk_i).length,
    notte: w0 != null ? romeHM(w0) + '–' + romeHM(w1) : null, risultato: h };
  seen.esempio_data = lines(b.hrv_i)[0] || null; seen.date_lette = lines(b.hrv_i).filter(x => tms(x) != null).length;
  seen.campioni = { hrv: lines(b.hrv_v).length, fc: lines(b.fc_v).length, sonno: sl.length, fcr: lines(b.fcr_v).length, resp: lines(b.resp_v).length };
  // Apple calcola la FC a riposo durante la giornata: all'alba l'ultimo valore è quello di ieri e va salvato su ieri
  if (fcr && (romeKey(fcr.t) !== k || w1 != null || romeHour(new Date(now)) >= 4)) { const g = romeKey(fcr.t); Object.assign(g === k ? h : (out[g] ||= {}), { rhr: Math.round(fcr.v), rhrK: g }); seen.fc_riposo = g === k ? 1 : 'di ieri'; }
  if (Object.keys(h).length) out[k] = { ...(out[k] || {}), ...h };
  if (w1 != null) Object.defineProperty(seen, 'risveglio', { value: w1, enumerable: false });
  Object.defineProperty(seen, 'campioniHRV', { value: hrv, enumerable: false });
  Object.defineProperty(seen, 'oraControllo', { value: now, enumerable: false });
  return out;
}

// Unisce i dati nuovi a quelli già salvati per il giorno. I controlli si aggiungono; i valori della notte non cambiano
// per un controllo fatto più tardi, a meno che i nuovi siano più completi.
export function unisciGiorno(prev, inc, now, risveglio) {
  if (notteRotta(prev)) { prev = { ...prev }; for (const f of ['sleep', 'deep', 'rem', 'awake', 'sleepStart', 'sleepEnd', 'sleepStima', 'sleepOk']) delete prev[f]; }
  const x = { ...inc }, no = (...f) => f.forEach(k => delete x[k]);
  const pom = romeHour(new Date(now)) >= 12;
  // Apple rifinisce le fasi nelle ore dopo il risveglio: vale il dato nuovo, salvo quando copre meno notte o è solo una stima
  if (inc.sleep != null && prev.sleep != null) {
    const m = t => { const [a, b] = String(t).split(':').map(Number), x = a * 60 + b; return x >= 18 * 60 ? x - 1440 : x; };
    const corto = prev.sleepStart && inc.sleepStart && (m(inc.sleepStart) > m(prev.sleepStart) + 30 || m(inc.sleepEnd) < m(prev.sleepEnd) - 30);
    if (inc.sleep != null && (inc.awake == null) && !(inc.sleepStima && !prev.sleepStima)) delete (prev = { ...prev }).awake;
    if ((inc.sleepStima && !prev.sleepStima) || (corto && !(prev.sleepStima && !inc.sleepStima))) no('sleep', 'deep', 'rem', 'awake', 'sleepStart', 'sleepEnd', 'sleepStima', 'sleepOk');
  }
  for (const [f, n] of [['hrv', 'hrvN'], ['hrSleep', 'hrSleepN'], ['resp', 'respN']]) if (inc[n] != null && prev[f] != null && inc[n] < (prev[n] || 0)) no(f, n);
  // la FC a riposo di oggi, se arriva dopo mezzogiorno, non cambia il recupero già calcolato: entra nella storia domattina
  if (inc.rhrK && inc.rhrK === romeKey(now) && pom && (prev.hrv != null || prev.sleep != null)) no('rhr', 'rhrK');
  for (const f of ['km', 'ex']) if (inc[f] != null && prev[f] != null && inc[f] < prev[f]) no(f);
  if (inc.hrvMatT) {
    const allenato = (prev.wlog || []).some(w => w.at && w.at - (w.min || 0) * 60000 < inc.hrvMatT);
    // vale la prima misura dopo il risveglio; se ti sei riaddormentato vale quella nuova
    if (allenato || (prev.hrvMat != null && prev.hrvMatT && !(risveglio && risveglio > prev.hrvMatT))) no('hrvMat', 'hrvMatT');
  }
  if (inc.checks) {
    const old = prev.checks || [], agg = [];
    for (const c of inc.checks) {
      if (c.hrv != null) { if (!old.some(o => o.hrv != null && Math.abs(o.t - c.t) < 30000)) agg.push(c); }
      else if (!old.some(o => Math.abs(o.t - c.t) < 10 * 60000)) agg.push(c);
    }
    // una lettura con solo i battiti lascia il posto alla misura completa arrivata subito dopo
    const tieni = old.filter(o => o.hrv != null || !agg.some(c => c.hrv != null && Math.abs(o.t - c.t) < 10 * 60000));
    x.checks = [...tieni, ...agg].sort((p, q) => p.t - q.t).slice(-12);
  }
  return { ...prev, ...x };
}
// Prima di questa versione ogni controllo finiva in «hrvAM» senza ora. Se nei campioni c'è lo stesso valore ne ritrovo l'ora:
// al mattino resta misura del mattino, più tardi diventa un controllo. Senza ora non viene più usato.
export function sistemaVecchi(giorni, campioni) {
  const cambiati = [];
  for (const [k, h] of Object.entries(giorni)) {
    if (h.hrvAM == null || h.hrvAMok) continue;
    const x = campioni.find(c => romeKey(c.t) === k && r1(c.v) === h.hrvAM); if (!x) continue;
    const hh = romeHour(new Date(x.t)), c = { t: x.t, hrv: h.hrvAM };
    h.hrvAMok = 1; if (!(h.checks || []).some(o => Math.abs(o.t - x.t) < 30000)) h.checks = [...(h.checks || []), c].sort((p, q) => p.t - q.t);
    if (hh >= 4 && hh < 11 && h.hrvMat == null) { h.hrvMat = h.hrvAM; h.hrvMatT = x.t; }
    cambiati.push(k);
  }
  return cambiati;
}
// Risposta breve mostrata dal comando Coach sull'iPhone
export function testoControllo(giorni, k, prima, now, pezzi, stima, respiri) {
  const M = globalThis.MOTORE, h = giorni[k] || {}, passati = Object.keys(giorni).filter(d => d < k).sort().reverse().map(d => giorni[d]);
  const l = M.controlli(h, passati), nuovi = l.filter(c => !(prima || []).some(o => Math.abs(o.t - c.t) < 30000)), c = nuovi[nuovi.length - 1];
  const notte = [h.hrv != null ? 'HRV ' + Math.round(h.hrv) : null, h.sleep != null ? (h.sleepStima ? 'sonno circa ' : 'sonno ') + Math.floor(Math.round(h.sleep * 60) / 60) + 'h' + String(Math.round(h.sleep * 60) % 60).padStart(2, '0') : null, h.rhr != null ? 'FC a riposo ' + h.rhr : null].filter(Boolean).join(' · ');
  const out = [];
  if (c && c.hrv != null) out.push(`${c.nome}, ore ${c.ora}`, `HRV ${Math.round(c.hrv)}${c.fc ? ` · FC ${c.fc}` : ''}`, ...(c.nota ? [c.nota] : []));
  else {
    const u = l.filter(x => x.hrv != null).pop();
    out.push(`Ore ${M.oraRoma(now)}: nessuna misura HRV nuova${u ? ` dopo quella delle ${u.ora}` : ''}.`);
    if (c && c.fc) out.push(`Ho salvato i battiti: FC ${c.fc}.`);
    out.push("Fai 1 minuto di Respira sul Watch, aspetta qualche secondo e riavvia Coach.");
  }
  if (h.hrv != null || h.sleep != null) out.push('', 'Stanotte: ' + notte + '.' + (c && c.tipo !== 'mattino' ? ' Il recupero di oggi non cambia.' : ''));
  const hmin = m => m >= 60 ? Math.floor(m / 60) + 'h' + String(Math.round(m) % 60).padStart(2, '0') : Math.round(m) + "'";
  if (h.sleep != null && h.sleepStart && h.sleepEnd) out.push(`Sonno: ${h.sleepStart}–${h.sleepEnd}${h.awake != null ? `, sveglio ${hmin(h.awake)}` : ''}${pezzi ? ` (pezzi letti ${pezzi.join(' / ')}, respiro ${respiri || 0})` : ''}.`);
  if (stima === 3) out.push('Ore stimate: dal comando non sono arrivate tutte le fasi.');
  if (stima === 2) out.push('Ore approssimate per eccesso: comprendono i minuti da sveglio.');
  return out.join('\n');
}

// ---- Comando «Allenamento fatto» (parte a fine allenamento sul Watch) ----
// { fonte:"allenamento", tipo, minuti, fatica, fc_v/fc_i, dist_v/dist_i, inviato }
// La corsa si cerca nei dati, non dall'ora in cui parte il comando: minuti con almeno 110 metri, uniti se la pausa dura al massimo 4 minuti.
// Vale l'ultima corsa di almeno 5 minuti finita prima dell'invio.
// Rimandare lo stesso allenamento sostituisce il precedente, anche se era sbagliato
const stessa = (x, y) => Math.abs(y.at - x.at) < 120000 || (x.tipo === y.tipo && (globalThis.MOTORE.dubbia(x) || x.dubbi || (x.at - x.min * 60000 < y.at && y.at - y.min * 60000 < x.at)));
export function trovaCorsa(d, invio) {
  const bin = {}; for (const x of d) if (x.t <= invio + 60000 && x.t > invio - 20 * 3600000) { const m = Math.floor(x.t / 60000); bin[m] = (bin[m] || 0) + x.v; }
  const mm = Object.keys(bin).map(Number).filter(m => bin[m] >= 0.11 && bin[m] < 0.5).sort((a, c) => a - c), bl = [];
  for (const m of mm) { const u = bl[bl.length - 1]; if (u && m - u.b <= 5) { u.b = m; u.n++; } else bl.push({ a: m, b: m, n: 1 }); }
  const x = bl.filter(q => q.n >= 5).pop(); if (!x) return null;
  const s = d.filter(q => q.t >= (x.a - 1) * 60000 && q.t < (x.b + 2) * 60000).sort((p, q) => p.t - q.t);
  // ai bordi tolgo i passi prima e dopo
  let i = 0, j = s.length - 1; const v = k => s[k].v * 1000 / Math.max(1, (s[k + 1].t - s[k].t) / 1000);
  while (i < j - 1 && v(i) < 1.6) i++; while (j > i + 1 && v(j - 1) < 1.6) j--;
  return { da: s[i].t, a: s[j].t };
}
function parseWorkout(b, seen) {
  let end = tms(b.inviato) || Date.now(), min = Math.round(one(b.minuti) || 0), rpe = Math.round(one(b.fatica) || 0);
  if (!(min > 0 && min < 600)) { seen.errore = 'minuti mancanti'; return {}; }
  let start = end - min * 60000 - 3 * 60000; // 3' di margine per il salvataggio sul Watch
  // distanza: il Watch scrive pezzi brevi; l'unità può arrivare come «12 m» o «0,012 km»
  const dv = lines(b.dist_v), di = lines(b.dist_i), dp = [];
  for (let i = 0; i < Math.min(dv.length, di.length); i++) { const n = num1(dv[i]), t = tms(di[i]); if (n == null || t == null) continue;
    const kmv = /km/i.test(dv[i]) ? n : /\bm\b|metri|\bmi\b/i.test(dv[i]) ? (/\bmi\b/i.test(dv[i]) ? n * 1.609 : n / 1000) : (n > 50 ? n / 1000 : n); dp.push({ v: kmv, t }); }
  // iPhone e Watch insieme contano due volte: se ci sono i pezzi brevi del Watch, quelli lunghi dell'iPhone non servono
  const brevi = dp.filter(x => x.v <= 0.06), usa = brevi.length >= 60 ? brevi : dp; dp.length = 0; dp.push(...usa.sort((a, c) => a.t - c.t));
  const corsa = /cors|run|^c$/i.test(String(b.tipo || '').trim()), tr = corsa ? trovaCorsa(dp, end) : null, scritti = min;
  // se i dati cominciano dentro la corsa il comando ne ha mandata solo una parte
  const mozza = !!tr && tr.da - dp[0].t < 60000 && (tr.a - tr.da) / 60000 < scritti - 4;
  if (tr) { end = tr.a + 5000; if (mozza) start = tr.da; else { start = tr.da; min = Math.max(1, Math.round((tr.a - tr.da) / 60000)); } }
  const hr = pairs(b.fc_v, b.fc_i).filter(x => x.t >= start && x.t <= end + 60000 && x.v > 40 && x.v < 220).map(x => x.v);
  const dIn = dp.filter(x => x.t >= start - (tr ? 0 : 60000) && x.t <= end + (tr ? 0 : 60000));
  const km = dIn.reduce((a, x) => a + x.v, 0);
  // se il campione più vecchio ricevuto è dentro l'allenamento, il limite del comando ha tagliato l'inizio
  const oldestD = dp.length ? Math.min(...dp.map(x => x.t)) : null, hp = pairs(b.fc_v, b.fc_i), oldestH = hp.length ? Math.min(...hp.map(x => x.t)) : null;
  const tagliato = tr ? mozza : (oldestD != null && oldestD > start + 5 * 60000 && dIn.length) || (oldestH != null && oldestH > start + 5 * 60000);
  const tt = String(b.tipo || '').trim();
  const tipo = /cors|run|^c$/i.test(tt) ? 'corsa' : /forz|strength|pesi|^f$/i.test(tt) ? 'forza' : 'altro';
  // fermate dentro la corsa: il Watch le toglie dal tempo
  let sec = null; if (tr && !mozza) { let f = 0; for (let i = 1; i < dIn.length; i++) { const dt = (dIn[i].t - dIn[i - 1].t) / 1000; if (dt >= 8 && dIn[i - 1].v * 1000 / dt < 0.8) f += dt; } sec = Math.round((tr.a - tr.da) / 1000 - f); min = Math.round(sec / 60); }
  const lg = { tipo, min, rpe: rpe >= 1 && rpe <= 10 ? rpe : 5, at: end, fonte: 'watch' };
  if (hr.length >= 3) { lg.hr = Math.round(hr.reduce((a, c) => a + c, 0) / hr.length); lg.hrMax = Math.round(Math.max(...hr)); }
  if (km > 0.2) lg.km = Math.round(km * 100) / 100;
  if (tagliato) lg.parziale = true; if (sec && lg.km) lg.sec = sec;
  // minuti per fascia di 5 battiti: servono per intensità e zone
  const hs = hp.filter(x => x.t >= start && x.t <= end + 60000 && x.v > 40 && x.v < 220).sort((a, c) => a.t - c.t);
  if (hs.length >= 20) { const hb = {}; hs.forEach((x, i) => { const dt = i < hs.length - 1 ? Math.min(60000, hs[i + 1].t - x.t) : 0, f = Math.floor(x.v / 5) * 5; hb[f] = (hb[f] || 0) + dt / 60000; }); for (const f of Object.keys(hb)) { hb[f] = r1(hb[f]); if (!hb[f]) delete hb[f]; } lg.hb = hb; }
  // tempo, FC media e secondi da fermo di ogni km (solo se i dati coprono tutta la corsa). Fermo = meno di 0,8 m/s per almeno 8 secondi
  if (tipo === 'corsa' && !tagliato && km >= 3 && dIn.length >= 20) {
    const ds = [...dIn].sort((a, c) => a.t - c.t), sp = []; let cum = 0, t0 = ds[0].t, next = 1, fermo = 0;
    for (let i = 0; i < ds.length; i++) { const da = ds[i].t, a = i < ds.length - 1 ? Math.min(ds[i + 1].t, da + 60000) : da, prima = cum, dt = (a - da) / 1000; if (dt >= 8 && ds[i].v * 1000 / dt < 0.8) fermo += dt; cum += ds[i].v;
      while (cum >= next && ds[i].v > 0) { const tx = da + (a - da) * (next - prima) / ds[i].v, f = hs.filter(x => x.t >= t0 && x.t < tx).map(x => x.v), sec = Math.round((tx - t0) / 1000); if (sec > 120 && sec < 1200) { const x = [sec, f.length ? Math.round(f.reduce((q, w) => q + w, 0) / f.length) : 0]; if (fermo >= 10) x.push(Math.round(fermo)); sp.push(x); } fermo = 0; t0 = tx; next++; } }
    if (sp.length >= 3) lg.sp = sp;
  }
  if (globalThis.MOTORE.dubbia(lg)) { for (const f of ['km', 'hr', 'hrMax', 'hb', 'sp', 'sec', 'parziale']) delete lg[f]; lg.dubbi = true; }
  seen.allenamento = { tipo, min, campioni_fc: hr.length, km: lg.km || 0, incompleto: !!tagliato };
  return { [romeKey(end)]: { wlog: [lg] } };
}

function parseShortcut(b, seen) {
  if (/allenamento/i.test(String(b.fonte || ''))) return parseWorkout(b, seen);
  if (/v[23]/.test(String(b.fonte || '')) || b.hrv_i != null || b.sonno_i != null || b.scor_i != null) return parseShortcutV2(b, seen);
  const today = romeNow().key;
  const k = dayOf(b.data || b.date) || today;
  const out = {}, h = {};
  const hn = nums(b.hrv_notte).filter(x => x > 5 && x < 300); if (hn.length) { h.hrv = r1(median(hn)); seen.hrv_notte = hn.length; }
  const am = one(b.hrv_mattino); if (am != null && am > 5 && am < 300) { h.hrvMat = r1(am); seen.hrv_mattino = 1; }
  const rhr = one(b.fc_riposo); if (rhr != null && rhr > 25 && rhr < 120) { h.rhr = Math.round(rhr); seen.fc_riposo = 1; }
  const hs = one(b.fc_sonno); if (hs != null && hs > 25 && hs < 120) { h.hrSleep = Math.round(hs); seen.fc_sonno = 1; }
  const rs = one(b.resp); if (rs != null && rs > 4 && rs < 40) { h.resp = r1(rs); seen.resp = 1; }
  let sl = typeof b.sonno_ore === 'string' && /min|ora|ore|h\b/i.test(b.sonno_ore) ? one(b.sonno_ore) / 60 : one(b.sonno_ore); if (sl == null && b.sonno_min != null) { const m = one(b.sonno_min); if (m != null) sl = m / 60; }
  if (sl != null && sl > 1000) sl = sl / 3600; else if (sl != null && sl > 24) sl = sl / 60; // secondi o minuti
  if (sl != null && sl > 0 && sl <= 16) { h.sleep = r1(sl); seen.sonno = 1; }
  for (const [f, src] of [['deep', 'profondo_min'], ['rem', 'rem_min'], ['awake', 'sveglio_min']]) { let v = one(b[src]); if (v != null && v > 900) v = v / 60; if (v != null && v >= 0 && v < 900) h[f] = Math.round(v); }
  const s0 = hhmm(b.inizio_sonno), s1 = hhmm(b.fine_sonno); if (s0) h.sleepStart = s0; if (s1) h.sleepEnd = s1;
  const st = one(b.passi), kc = one(b.kcal); let ex = one(b.esercizio_min); if (ex != null && ex > 1440) ex = ex / 60;
  if (Object.keys(h).length) out[k] = h;
  // passi, calorie ed esercizio inviati al mattino sono quelli di ieri
  const y = dayOf(b.data_attivita) || shiftDay(k, -1);
  const yd = {}; if (st != null) yd.steps = Math.round(st); if (kc != null) yd.kcal = Math.round(kc); if (ex != null) yd.ex = Math.round(ex);
  if (Object.keys(yd).length) out[y] = { ...(out[y] || {}), ...yd };
  const wl = Array.isArray(b.allenamenti) ? b.allenamenti : [];
  for (const w of wl) {
    if (!w || typeof w !== 'object') continue;
    const wk = dayOf(w.data || w.date || w.inizio) || y;
    const nm = String(w.tipo || w.name || 'Allenamento'), it = WKIT[nm] || nm;
    const min = one(w.durata_min), km = one(w.km), hr = one(w.fc_media);
    const d = (out[wk] ||= {});
    (d.wk ||= []).push(it + (min ? ' ' + Math.round(min) + "'" : '') + (km ? ' ' + r1(km) + ' km' : '') + (hr ? ' FC ' + Math.round(hr) : ''));
    if (/corsa|run/i.test(it) && km) (d.runs ||= []).push({ km: r1(km), min: min ? Math.round(min) : null, hr: hr ? Math.round(hr) : null, pace: min && km ? paceTxt(min / km) : null });
    seen.allenamenti = (seen.allenamenti || 0) + 1;
  }
  return out;
}
const shiftDay = (k, n) => { const d = new Date(k + 'T12:00:00Z'); d.setUTCDate(d.getUTCDate() + n); return d.toISOString().slice(0, 10); };
const paceTxt = m => { const s = Math.round(m * 60); return Math.floor(s / 60) + "'" + String(s % 60).padStart(2, '0') + '"'; };

function aggregate(body) {
  const acc = newAcc(), seen = {};
  let format = 'sconosciuto';
  if (typeof body === 'string') {
    const t = body.trim();
    if (t.startsWith('{') || t.startsWith('[')) { try { body = JSON.parse(t); } catch { body = null; } }
    else if (parseCSV(t, acc, seen)) { format = 'CSV'; return { days: finish(acc), seen, format }; }
  }
  if (isShortcut(body)) return { days: parseShortcut(body, seen), seen, format: 'Comando Rapido' };
  let struttura = null;
  if (body && typeof body === 'object') { format = 'JSON'; walkJSON(body, acc, seen); try { struttura = shape(body); struttura.__nomi = [...typeNames(body)].slice(0, 40); } catch {} }
  return { days: finish(acc), seen, format, struttura };
}

async function readRaw(req) {
  if (req.body != null && typeof req.body !== 'string' && !Buffer.isBuffer(req.body)) return req.body; // già JSON
  if (typeof req.body === 'string') return req.body;
  if (Buffer.isBuffer(req.body)) return req.body.toString('utf8');
  return await new Promise(resolve => {
    let data = ''; req.setEncoding && req.setEncoding('utf8');
    req.on('data', c => { data += c; }); req.on('end', () => resolve(data)); req.on('error', () => resolve(data));
    setTimeout(() => resolve(data), 8000);
  });
}

// ---- Storico importato (api/_seed.js): unito una volta per versione ----
// I valori di Salute sostituiscono sonno, HRV notturna, FC; gli allenamenti di Salute sostituiscono quelli del comando
// registrati nello stesso orario (più precisi), tenendo la fatica scritta a mano.
export function mergeSeedDay(prev, inc, giorno) {
  const out = { ...prev };
  if (giorno && out.rhrK && out.rhrK !== giorno) { delete out.rhr; delete out.rhrK; } // era il valore del giorno prima
  for (const [k, v] of Object.entries(inc)) if (k !== 'wlog') out[k] = v;
  if (inc.wlog) {
    let old = prev.wlog || [];
    const logs = inc.wlog.map(s => {
      const from = s.at - s.min * 60000 - 15 * 60000, to = s.at + 15 * 60000;
      const same = old.filter(x => x.at >= from && x.at <= to);
      old = old.filter(x => !(x.at >= from && x.at <= to));
      const mine = same.find(x => x.rpe && !x.rpeStimata);
      return mine ? { ...s, rpe: mine.rpe, rpeStimata: false } : s;
    });
    out.wlog = [...old, ...logs].sort((a, b) => a.at - b.at).slice(-6);
  }
  return out;
}
async function applySeed(conf) {
  const [v] = await redis(conf, [['GET', 'seed:versione']]);
  if (v.result === SEED.versione) return null;
  const keys = Object.keys(SEED.giorni);
  const [old] = await redis(conf, [['HMGET', KEY, ...keys]]);
  const cmds = keys.map((k, i) => { let prev = {}; try { prev = JSON.parse(old.result[i] || '{}'); } catch {} return ['HSET', KEY, k, JSON.stringify(mergeSeedDay(prev, SEED.giorni[k], k))]; });
  cmds.push(['SET', 'seed:versione', SEED.versione], ['SET', 'health:updated', String(Date.now())]);
  await redis(conf, cmds);
  return keys.length;
}

export default async function handler(req, res) {
  res.setHeader('Cache-Control', 'no-store');
  // Controllo pubblico senza dati: https://<app>/api/health?check=1
  if (req.method === 'GET' && req.query && req.query.check) {
    const conf = redisConf(); let ping = null;
    if (conf) { try { const [p] = await redis(conf, [['PING']]); ping = p.result; } catch (e) { ping = 'errore: ' + e.message; } }
    const names = storageEnvNames();
    let ultimo_invio = null, calendario = null;
    if (conf && ping === 'PONG') {
      try {
        const [a, b, c, d] = await redis(conf, [['GET', 'health:lastpost'], ['HLEN', KEY], ['GET', 'cfg:ics'], ['GET', 'cal:last']]);
        ultimo_invio = a.result ? JSON.parse(a.result) : 'nessun invio ricevuto finora';
        if (ultimo_invio && ultimo_invio.at) ultimo_invio.quando = new Date(ultimo_invio.at).toLocaleString('it-IT', { timeZone: 'Europe/Rome' });
        calendario = { collegati: c.result ? JSON.parse(c.result).length : 0, ultimo_esito: d.result ? JSON.parse(d.result) : null };
        ultimo_invio = { giorni_in_archivio: b.result, ...(typeof ultimo_invio === 'object' ? ultimo_invio : { nota: ultimo_invio }) };
      } catch {}
    }
    return res.status(200).json({
      archivio: conf ? 'collegato' : 'non collegato',
      ping,
      ultimo_invio,
      calendario,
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
      // corse di Strava: importate al massimo ogni 20 minuti, mai bloccanti
      let strava = null; try { strava = await syncStrava(conf); } catch (e) { strava = { errore: e.message }; }
      let importati = null; try { importati = await applySeed(conf); } catch (e) { importati = 'errore: ' + e.message; }
      const n = Math.min(120, Math.max(1, parseInt(req.query.days, 10) || 35));
      const keys = []; const t = new Date();
      for (let i = 0; i < n; i++) { const d = new Date(t); d.setDate(t.getDate() - i); keys.push(d.toISOString().slice(0, 10)); }
      keys.push(nextDay(keys[0])); // fuso orario: includi anche "domani" UTC
      const [vals, meta, lp] = await redis(conf, [['HMGET', KEY, ...keys], ['GET', 'health:updated'], ['GET', 'health:lastpost']]);
      const days = {};
      (vals.result || []).forEach((v, i) => { if (v) { try { const d = JSON.parse(v); if (notteRotta(d)) for (const f of ['sleep', 'deep', 'rem', 'awake', 'sleepStart', 'sleepEnd', 'sleepStima', 'sleepOk']) delete d[f]; days[keys[i]] = d; } catch {} } });
      let last = null; try { last = lp.result ? JSON.parse(lp.result) : null; } catch {}
      return res.status(200).json({ days, updated: meta.result ? +meta.result : null, last, strava, importati });
    }

    if (req.method === 'POST') {
      const raw = await readRaw(req);
      const size = typeof raw === 'string' ? raw.length : JSON.stringify(raw || {}).length;
      const { days: incoming, seen, format, struttura } = aggregate(raw);
      const keys = Object.keys(incoming).sort();
      // Registro dell'ultimo invio: solo nomi delle metriche e conteggi, nessun valore
      const controllo = seen.controllo; delete seen.controllo;
      const log = { at: Date.now(), formato: format, dimensione_kb: Math.round(size / 1024), metriche_ricevute: seen, giorni_riconosciuti: keys.length, da: keys[0] || null, a: keys[keys.length - 1] || null, content_type: req.headers['content-type'] || null, struttura };
      const cmds = [['SET', 'health:lastpost', JSON.stringify(log)]];
      // una tantum: cancella i giorni salvati prima della correzione del fuso orario (erano spostati di un giorno)
      const [schema] = await redis(conf, [['GET', 'health:schema']]);
      if (keys.length && schema.result !== '2') { await redis(conf, [['DEL', KEY], ['SET', 'health:schema', '2']]); }
      const v2 = !!seen.campioniHRV, ora = seen.oraControllo || Date.now(), oggi = romeKey(ora), giorni = {};
      let prima = null;
      if (keys.length) {
        // dal comando Coach servono anche i giorni passati: medie dei controlli e correzione dei vecchi valori senza ora
        const leggi = [...new Set([...keys, ...(v2 ? Array.from({ length: 43 }, (_, i) => shiftDay(oggi, -i)) : [])])];
        const [old] = await redis(conf, [['HMGET', KEY, ...leggi]]);
        leggi.forEach((k, i) => { if (old.result[i]) try { giorni[k] = JSON.parse(old.result[i]); } catch {} });
        const toccati = new Set(keys);
        if (v2) { sistemaVecchi(giorni, seen.campioniHRV).forEach(k => toccati.add(k)); prima = (giorni[oggi] && giorni[oggi].checks || []).slice(); }
        keys.forEach(k => {
          const prev = giorni[k] || {}, inc = incoming[k];
          if (inc.wlog && prev.wlog) inc.wlog = [...prev.wlog.filter(x => !inc.wlog.some(y => stessa(x, y))), ...inc.wlog].slice(-6);
          giorni[k] = unisciGiorno(prev, inc, ora, seen.risveglio);
        });
        for (const k of toccati) cmds.push(['HSET', KEY, k, JSON.stringify(giorni[k])]);
        cmds.push(['SET', 'health:updated', String(Date.now())]);
      }
      await redis(conf, cmds);
      // notifica del mattino appena arriva l'HRV di oggi (una volta al giorno)
      try {
        const now = romeNow();
        if (incoming[now.key] && (incoming[now.key].hrv != null || incoming[now.key].hrvMat != null) && now.hour >= 5 && now.hour < 12) {
          const [nx] = await redis(conf, [['SET', `push:sent:${now.key}:mattino`, '1', 'NX', 'EX', '172800']]);
          if (nx.result === 'OK') {
            const ks = []; for (let i = 0; i < 62; i++) { const d = new Date(now.key + 'T12:00:00Z'); d.setUTCDate(d.getUTCDate() - i); ks.push(d.toISOString().slice(0, 10)); }
            const [v] = await redis(conf, [['HMGET', KEY, ...ks]]); const all = {};
            (v.result || []).forEach((x, i) => { if (x) try { all[ks[i]] = JSON.parse(x); } catch {} });
            const [st] = await redis(conf, [['GET', 'coach:stato']]); let stato = null; try { stato = JSON.parse(st.result); } catch {}
            const msg = morningMessage(all, now.key, stato);
            if (msg) await sendAll(conf, { ...msg, url: '/', tag: 'mattino' });
          }
        }
      } catch (e) { log.notifica = 'errore: ' + e.message; }
      if (v2 && !(req.query && req.query.json)) {
        res.setHeader('Content-Type', 'text/plain; charset=utf-8');
        return res.status(200).send(testoControllo(giorni, oggi, prima, ora, seen.sonno_pezzi, (incoming[oggi] || {}).sleepStima, seen.respiri));
      }
      // comando «Allenamento»: l'analisi della seduta appena finita
      if (seen.allenamento && !(req.query && req.query.json)) {
        try {
          const k = keys[keys.length - 1], lg = incoming[k].wlog[incoming[k].wlog.length - 1], ks = Array.from({ length: 90 }, (_, i) => shiftDay(k, -i));
          const [v, st] = await redis(conf, [['HMGET', KEY, ...ks], ['GET', 'coach:stato']]), all = {}; let stato = null; try { stato = JSON.parse(st.result); } catch {}
          (v.result || []).forEach((x, i) => { if (x) try { all[ks[i]] = JSON.parse(x); } catch {} });
          res.setHeader('Content-Type', 'text/plain; charset=utf-8');
          return res.status(200).send(dopoAllenamento(all, k, lg, stato));
        } catch (e) { log.analisi = 'errore: ' + e.message; }
      }
      return res.status(200).json({ ok: true, ...log, controllo });
    }

    res.setHeader('Allow', 'GET, POST');
    return res.status(405).json({ error: 'Metodo non consentito' });
  } catch (e) {
    return res.status(502).json({ error: 'Archivio non raggiungibile: ' + e.message });
  }
}

