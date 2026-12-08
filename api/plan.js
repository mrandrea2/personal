// GET /api/plan — piano della mezza maratona per l'app (nessun dato personale)
import { RACE, START, PACES, WEEKS, ADAPT } from './_plan.js';
export default function handler(req, res) {
  res.setHeader('Cache-Control', 'public, max-age=3600');
  res.status(200).json({ race: RACE, start: START, paces: PACES, weeks: WEEKS, adapt: ADAPT });
}
