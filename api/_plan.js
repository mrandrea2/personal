// Il piano vive in public/piano.js (lo stesso file usato dall'app). Qui solo le funzioni comode per il server.
import '../public/motore.js';
import '../public/piano.js';
const P = globalThis.PIANO, M = globalThis.MOTORE;
export const { RACE, START, WEEKS } = P;
export const weekOf = P.weekOf;
export const shiftKey = M.shift;

// Seduta di riserva quando l'app non ha ancora salvato il piano della settimana: giorni abituali
export function riserva(k) {
  const w = P.weekOf(k); if (!w) return null;
  if (k === RACE.date) return { id: 'GARA', t: RACE.name };
  const B = M.bersagli({}, null), S = P.sedute(w, {}), id = w.n === w.tot ? { 2: 'Q', 4: 'RUN' }[P.wday(k)] : P.ABIT[P.wday(k)], s = id && S[id];
  if (!s) return { id: 'RIPOSO', t: 'Riposo' };
  const y = P.adatta(id, S, 'yellow', 'ok', B);
  return { id, tipo: s.tipo, t: s.titolo, cosa: P.cosa(s, B), min: s.min, ora: '', f: s.facile ? 1 : 0, y: { t: y.titolo, cosa: P.cosa(y, B), min: y.min } };
}
export function planContext(k) {
  const w = P.weekOf(k); if (!w) return `Obiettivo: ${RACE.name} (${RACE.date}).`;
  const fasi = WEEKS.map((x, i) => `${i + 1} ${M.shift(START, i * 7).slice(5)} ${x.fase}: qualità ${x.qt}; lungo ${x.l}`).join('\n');
  return `Obiettivo: ${RACE.name}, ${RACE.date} (sabato sera), chiudere in circa ${RACE.target}. Oggi settimana ${w.n} di ${w.tot}, ${w.giorniAllaGara} giorni alla gara.\nPiano completo (settimana, inizio, fase):\n${fasi}`;
}
