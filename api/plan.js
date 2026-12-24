// GET /api/plan — piano della mezza (nessun dato personale)
import { RACE, START, WEEKS } from './_plan.js';
export default function handler(req, res) {
  res.setHeader('Cache-Control', 'public, max-age=3600');
  res.status(200).json({ race: RACE, start: START, weeks: WEEKS });
}
