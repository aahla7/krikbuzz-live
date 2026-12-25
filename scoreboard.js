const db = require('./db');

// Totals for the innings that's currently being played
const currentInnings = db.prepare(`
  SELECT innings,
         COUNT(*) AS legal_balls,
         COALESCE(SUM(runs), 0) AS runs,
         COALESCE(SUM(is_wicket), 0) AS wickets
  FROM balls
  WHERE match_id = ? AND innings = (SELECT MAX(innings) FROM balls WHERE match_id = ?)
  GROUP BY innings
`);

function registerScoreboardRoute(app) {
  app.get('/api/matches/:id/scoreboard', (req, res) => {
    const row = currentInnings.get(req.params.id, req.params.id);
    if (!row) {
      return res.json({ innings: 1, runs: 0, wickets: 0, overs: '0.0', runRate: 0 });
    }

    const overs = `${Math.floor(row.legal_balls / 6)}.${row.legal_balls % 6}`;
    const runRate = row.legal_balls
      ? Number((row.runs / (row.legal_balls / 6)).toFixed(2))
      : 0;

    res.json({ innings: row.innings, runs: row.runs, wickets: row.wickets, overs, runRate });
  });
}

module.exports = { registerScoreboardRoute };