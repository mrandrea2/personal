// Stessa logica dell'app (readiness e prescrizione) in versione server, per le notifiche.
import { weekOf as hmWeek, sessionText, slotOf } from './_plan.js';
import '../public/motore.js';
const M = globalThis.MOTORE;
export function carichi(days, k) { const g = {}; for (const [d, h] of Object.entries(days)) if (h && h.wlog && h.wlog.length) g[d] = h.wlog; return M.stato(g, k, {}); }
const DAY = 86400000;
const fmt = new Intl.DateTimeFormat('en-CA', { timeZone: 'Europe/Rome', year: 'numeric', month: '2-digit', day: '2-digit', hour: '2-digit', minute: '2-digit', weekday: 'short', hourCycle: 'h23' });
export function romeNow(ms = Date.now()) {
  const p = Object.fromEntries(fmt.formatToParts(new Date(ms)).map(x => [x.type, x.value]));
  const wd = { Sun: 0, Mon: 1, Tue: 2, Wed: 3, Thu: 4, Fri: 5, Sat: 6 }[p.weekday];
  return { key: `${p.year}-${p.month}-${p.day}`, hour: +p.hour, minute: +p.minute, wd };
}
export function shiftKey(k, n) { const d = new Date(k + 'T12:00:00Z'); d.setUTCDate(d.getUTCDate() + n); return d.toISOString().slice(0, 10); }
const mean = l => l.reduce((a, b) => a + b, 0) / l.length;
const sd = l => { const m = mean(l); return Math.sqrt(mean(l.map(x => (x - m) ** 2))); };
const hm = h => { const t = Math.round(h * 60); return Math.floor(t / 60) + 'h' + String(t % 60).padStart(2, '0'); };

// Quale HRV usare: la misura standard del mattino (Respira 1') quando ce n'è abbastanza, altrimenti quella notturna.
// Le due serie non si mescolano mai nella stessa linea di base.
export function hrvField(days, k) {
  const h = days[k] || {}; let n = 0;
  for (let i = 0; i < 14; i++) { const x = days[shiftKey(k, -i)]; if (x && x.hrvAM != null) n++; }
  return h.hrvAM != null && n >= 5 ? 'hrvAM' : 'hrv';
}
export function analysis(days, k) {
  const F = hrvField(days, k), h = days[k]; if (!h || h[F] == null) return null;
  const ser = (f, a, b) => { const l = []; for (let i = a; i <= b; i++) { const x = days[shiftKey(k, -i)]; if (x && x[f] != null) l.push(x[f]); } return l; };
  const l7 = ser(F, 0, 6), ref = ser(F, 1, 60); if (l7.length < 3) return null;
  const base = mean(l7.map(Math.log)), A = { h, F, today: h[F], base7: Math.exp(base), n: ref.length };
  if (ref.length >= 10) { const lr = ref.map(Math.log), m = mean(lr), s = sd(lr) || 0.05; A.z = (Math.log(A.today) - m) / s; A.lo = Math.exp(m - 0.5 * s); A.hi = Math.exp(m + 0.5 * s); A.baseState = base < m - 0.5 * s ? 'sotto' : base > m + 0.5 * s ? 'sopra' : 'normale'; }
  const r28 = ser('rhr', 1, 28); A.rhrDelta = h.rhr != null && r28.length >= 5 ? h.rhr - mean(r28) : null;
  A.sleep = h.sleep;
  const clamp = x => Math.max(0, Math.min(100, x)), parts = [];
  parts.push([35, A.z != null ? clamp((A.z + 1.5) / 2 * 100) : clamp((A.today / A.base7 - 0.75) / 0.35 * 100)]);
  if (A.baseState) parts.push([15, A.baseState === 'sotto' ? 35 : 100]);
  if (A.rhrDelta != null) parts.push([20, clamp(100 - A.rhrDelta / 7 * 100)]);
  if (A.sleep != null) parts.push([20, clamp(20 + (A.sleep - 4) / 3 * 80 - (h.awake > 90 ? 10 : 0))]);
  const w = parts.reduce((a, p) => a + p[0], 0);
  A.score = Math.round(parts.reduce((a, p) => a + p[0] * p[1], 0) / w);
  const sig = [];
  if ((A.z != null && A.z < -1) || A.today / A.base7 < 0.85) sig.push('hrv');
  const s28 = ser('hrSleep', 1, 28); A.hrSleepDelta = h.hrSleep != null && s28.length >= 5 ? h.hrSleep - mean(s28) : null;
  if ((A.rhrDelta != null && A.rhrDelta >= 4) || (A.rhrDelta == null && A.hrSleepDelta != null && A.hrSleepDelta >= 4)) sig.push('fc');
  if ((A.sleep != null && A.sleep < 5.5) || h.awake > 120) sig.push('sonno');
  if (A.baseState === 'sotto') sig.push('base');
  const nb = sig.length;
  A.zone = nb >= 3 || (nb === 2 && sig.includes('base') && sig.includes('hrv')) ? 'red' : nb === 2 ? 'yellow' : (A.score >= 75 && nb === 0 && A.today / A.base7 >= 0.95 && !(A.sleep != null && A.sleep < 6) && !(h.awake > 90)) ? 'push' : 'green';
  const band = { push: [75, 100], green: [55, 74], yellow: [40, 54], red: [0, 39] }[A.zone]; A.score = Math.max(band[0], Math.min(band[1], A.score));
  return A;
}
export const ZLAB = { push: 'Verde +, puoi spingere', green: 'Verde', yellow: 'Giallo', red: 'Rosso' };
export function session(wd, zone, k) {
  if (k && hmWeek(k)) return hmSession(k, wd, zone);
  const strength = wd === 2 || wd === 3 || wd === 6, run = wd === 0;
  const name = wd === 2 ? 'Sessione A' : wd === 3 ? 'Sessione B' : wd === 6 ? 'Sessione A + funicella' : run ? 'Corsa facile + core' : null;
  if (!name) return null;
  if (strength) return { push: `${name}: +1 serie sul primo esercizio, RPE 8`, green: `${name}: come da piano, RPE 7`, yellow: `${name} ridotta: 1 serie in meno, RPE 6`, red: 'Recupero attivo: camminata 20–30\' + mobilità' }[zone || 'green'];
  return { push: '40\' facili + 6 allunghi da 20"', green: '35–40\' a ritmo di conversazione', yellow: '25–30\' molto facili o camminata veloce', red: 'Niente corsa: camminata 30\' + mobilità' }[zone || 'green'];
}
// Seduta del piano mezza adattata alla readiness
export function hmSession(k, wd, zone) {
  const base = sessionText(k, wd); if (!base) return null;
  const s = slotOf(wd), z = zone || 'green', w = hmWeek(k);
  if (/^GARA/.test(base)) return base;
  if (s === 'A' || s === 'B') return { push: base + ', RPE 8', green: base + ', RPE 7', yellow: base + ' ridotta: 1 serie in meno, RPE 6', red: "Recupero attivo: camminata 20–30' + mobilità" }[z];
  if (s === 'LONG') return { push: base, green: base, yellow: 'Lungo accorciato del 25%, tutto facile (era: ' + w.l + ')', red: "Niente lungo oggi: camminata 30'. Spostalo a domani se ti senti meglio" }[z];
  if (s === 'Q') return { push: base + ' (puoi aggiungere 1 ripetizione)', green: base, yellow: "Qualità rimandata: corsa facile di pari durata (" + w.e + ")", red: "Niente corsa: camminata 30' + mobilità" }[z];
  return { push: base, green: base, yellow: "Corsa facile corta, 20–25'", red: "Niente corsa: camminata 30' + mobilità" }[z];
}
export function morningMessage(days, k, wd) {
  const A = analysis(days, k), h = days[k] || {};
  if (!A) return null;
  const C = carichi(days, k), pesante = C.giudizio.liv === 'rischio';
  // carico troppo alto: la qualità si trasforma in corsa facile anche con HRV buona
  const s = session(wd, pesante && A.zone !== 'red' ? 'yellow' : A.zone, k);
  const bits = [`HRV ${A.F === 'hrvAM' ? 'mattino' : 'notte'} ${Math.round(A.today)} (media ${Math.round(A.base7)})`];
  if (h.sleep != null) bits.push(`sonno ${hm(h.sleep)}`);
  if (h.rhr != null) bits.push(`FC ${h.rhr}`);
  if (C.storia >= 14) bits.push(`forma ${String(Math.round(C.forma)).replace('-', '−')}${pesante ? ', carico alto' : ''}`);
  return {
    title: `${ZLAB[A.zone]} · recupero ${A.score}/100`,
    body: bits.join(' · ') + '. ' + (s ? 'Oggi: ' + s + '.' : wd === 1 ? 'Stasera pallavolo: niente allenamento personale.' : 'Oggi riposo attivo: camminata 30\'.'),
    zone: A.zone
  };
}
export { hm };
