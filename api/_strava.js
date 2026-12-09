// Strava: token OAuth in Redis e importazione delle attività nei giorni di health:days (campo "strava").
// Variabili su Vercel: STRAVA_CLIENT_ID, STRAVA_CLIENT_SECRET.
import { redis } from './_lib.js';

const TOK = 'strava:token', LAST = 'strava:last', KEY = 'health:days';
export const stravaConfigured = () => !!(process.env.STRAVA_CLIENT_ID && process.env.STRAVA_CLIENT_SECRET);

export async function exchange(params) {
  const r = await fetch('https://www.strava.com/oauth/token', {
    method: 'POST', headers: { 'content-type': 'application/json' },
    body: JSON.stringify({ client_id: process.env.STRAVA_CLIENT_ID, client_secret: process.env.STRAVA_CLIENT_SECRET, ...params })
  });
  const d = await r.json().catch(() => ({}));
  if (!r.ok || !d.access_token) throw new Error('Strava ' + r.status + (d.message ? ': ' + d.message : ''));
  return d;
}

export async function getToken(conf) {
  const [t] = await redis(conf, [['GET', TOK]]);
  if (!t.result) return null;
  let tok; try { tok = JSON.parse(t.result); } catch { return null; }
  if (tok.expires_at * 1000 < Date.now() + 120000) {
    const d = await exchange({ grant_type: 'refresh_token', refresh_token: tok.refresh_token });
    tok = { ...tok, access_token: d.access_token, refresh_token: d.refresh_token, expires_at: d.expires_at };
    await redis(conf, [['SET', TOK, JSON.stringify(tok)]]);
  }
  return tok;
}

const IT = { Run: 'Corsa', TrailRun: 'Trail', VirtualRun: 'Corsa (tapis roulant)', Walk: 'Camminata', Hike: 'Escursione', Ride: 'Bici', VirtualRide: 'Bici indoor', WeightTraining: 'Forza', Workout: 'Allenamento', Yoga: 'Yoga', Swim: 'Nuoto' };
const pace = (sec, m) => { if (!sec || !m) return null; const s = Math.round(sec / (m / 1000)); return Math.floor(s / 60) + "'" + String(s % 60).padStart(2, '0') + '"'; };

export function mapActivity(a) {
  const t = a.sport_type || a.type || 'Workout', run = /Run/.test(t);
  const o = { id: a.id, tipo: IT[t] || t, nome: a.name || '', min: Math.round((a.moving_time || 0) / 60) };
  if (a.distance) o.km = Math.round(a.distance / 100) / 10;
  if (run && a.distance) o.pace = pace(a.moving_time, a.distance);
  if (a.average_heartrate) o.hr = Math.round(a.average_heartrate);
  if (a.max_heartrate) o.hrMax = Math.round(a.max_heartrate);
  if (a.total_elevation_gain) o.dplus = Math.round(a.total_elevation_gain);
  if (a.suffer_score) o.sforzo = a.suffer_score;
  return { day: String(a.start_date_local || a.start_date).slice(0, 10), o };
}

// Scarica le attività degli ultimi `days` giorni e le salva nei giorni (sostituisce il campo strava di quei giorni)
export async function syncStrava(conf, { days = 21, minAgeMs = 20 * 60000 } = {}) {
  if (!stravaConfigured()) return { skipped: 'non configurato' };
  const [l] = await redis(conf, [['GET', LAST]]);
  const last = l.result ? JSON.parse(l.result) : null;
  if (last && Date.now() - last.at < minAgeMs) return { skipped: 'recente', last };
  const tok = await getToken(conf); if (!tok) return { skipped: 'non collegato' };
  const after = Math.floor(Date.now() / 1000) - days * 86400;
  const r = await fetch(`https://www.strava.com/api/v3/athlete/activities?after=${after}&per_page=100`, { headers: { authorization: 'Bearer ' + tok.access_token } });
  if (!r.ok) throw new Error('Strava attività ' + r.status);
  const list = await r.json();
  const by = {};
  for (const a of list) { const { day, o } = mapActivity(a); (by[day] ||= []).push(o); }
  const keys = Object.keys(by);
  // giorni nella finestra senza attività: azzera eventuali attività cancellate su Strava
  const win = []; for (let i = 0; i <= days; i++) { const d = new Date(Date.now() - i * 86400000); win.push(d.toISOString().slice(0, 10)); }
  const all = [...new Set([...win, ...keys])];
  const [old] = await redis(conf, [['HMGET', KEY, ...all]]);
  const cmds = [];
  all.forEach((k, i) => {
    let prev = {}; try { prev = old.result[i] ? JSON.parse(old.result[i]) : {}; } catch {}
    if (!by[k] && !prev.strava) return;
    const next = { ...prev }; if (by[k]) next.strava = by[k]; else delete next.strava;
    cmds.push(['HSET', KEY, k, JSON.stringify(next)]);
  });
  const info = { at: Date.now(), attivita: list.length, giorni: keys.length };
  cmds.push(['SET', LAST, JSON.stringify(info)]);
  await redis(conf, cmds);
  return info;
}

export { TOK, LAST };
