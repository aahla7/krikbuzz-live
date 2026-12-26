const db = require('./db');
const { ballEvents } = require('./simulator');

db.exec(`
  CREATE TABLE IF NOT EXISTS predictions (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    match_id TEXT NOT NULL REFERENCES matches(id),
    user_id INTEGER NOT NULL REFERENCES users(id),
    innings INTEGER NOT NULL,
    over_no INTEGER NOT NULL,
    bucket TEXT NOT NULL,
    points INTEGER,
    created_at TEXT NOT NULL DEFAULT (datetime('now')),
    UNIQUE (match_id, user_id, innings, over_no)
  );
`);

const BUCKETS = ['0-5', '6-10', '11+'];

function bucketFor(runs) {
  if (runs <= 5) return '0-5';
  if (runs <= 10) return '6-10';
  return '11+';
}

const lastSeq = db.prepare('SELECT COALESCE(MAX(seq), 0) AS last FROM balls WHERE match_id = ?');

// Works out which over is open for predictions right now
// Given the number of legal balls bowled so far, which over is open
function upcomingFor(s) {
  // If the last ball ended an over, the next over is about to start.
  // Otherwise the current over is underway, so the one after it is open.
  const overIndex = s % 6 === 0 ? s / 6 : Math.floor(s / 6) + 1;
  const legalBalls = overIndex * 6;
  return {
    innings: Math.floor(legalBalls / 120) + 1,
    over: Math.floor((legalBalls % 120) / 6) + 1,
  };
}

function upcomingOver(matchId) {
  return upcomingFor(lastSeq.get(matchId).last);
}

// 10 for the right bucket, 3 for the neighbouring one, 0 otherwise
function pointsFor(predicted, actual) {
  const distance = Math.abs(BUCKETS.indexOf(predicted) - BUCKETS.indexOf(actual));
  return distance === 0 ? 10 : distance === 1 ? 3 : 0;
}

const overRuns = db.prepare(
  'SELECT SUM(runs) AS runs FROM balls WHERE match_id = ? AND innings = ? AND over_no = ?'
);
const unscored = db.prepare(
  'SELECT id, bucket FROM predictions WHERE match_id = ? AND innings = ? AND over_no = ? AND points IS NULL'
);
const setPoints = db.prepare('UPDATE predictions SET points = ? WHERE id = ?');

function scoreOver(matchId, innings, overNo) {
  const actual = bucketFor(overRuns.get(matchId, innings, overNo).runs ?? 0);
  for (const p of unscored.all(matchId, innings, overNo)) {
    const points = pointsFor(p.bucket, actual);
    setPoints.run(points, p.id);
  }
}

// After every over's 6th legal ball, score that over
ballEvents.on('ball', (ball) => {
  if (ball.ball_in_over === 6) {
    scoreOver(ball.match_id, ball.innings, ball.over_no);
  }
});

function registerPredictionRoutes(app, requireAuth) {
  // Which over is open for predictions right now
  app.get('/api/matches/:id/next-over', (req, res) => {
    res.json({ ...upcomingOver(req.params.id), buckets: BUCKETS });
  });

  // Make a prediction for the open over
  app.post('/api/matches/:id/predictions', requireAuth, (req, res) => {
    const matchId = req.params.id;
    const { innings, over, bucket } = req.body;
    const open = upcomingOver(matchId);

    if (!BUCKETS.includes(bucket)) {
      return res.status(400).json({ error: 'bucket must be 0-5, 6-10 or 11+' });
    }
    if (Number(innings) !== open.innings || Number(over) !== open.over) {
      return res.status(409).json({ error: 'this over is locked or not open', open });
    }

    try {
      const result = db
        .prepare(
          'INSERT INTO predictions (match_id, user_id, innings, over_no, bucket) VALUES (?, ?, ?, ?, ?)'
        )
        .run(matchId, req.user.id, open.innings, open.over, bucket);

      res.status(201).json({
        prediction: { id: Number(result.lastInsertRowid), ...open, bucket },
      });
    } catch {
      res.status(409).json({ error: 'you already predicted this over' });
    }
  });

  // Live standings
  app.get('/api/matches/:id/leaderboard', (req, res) => {
    const rows = db
      .prepare(`
        SELECT users.id AS user_id, users.name, COALESCE(SUM(predictions.points), 0) AS points
        FROM predictions
        JOIN users ON users.id = predictions.user_id
        WHERE predictions.match_id = ?
        GROUP BY users.id
        ORDER BY points DESC, users.name
      `)
      .all(req.params.id);
    res.json({ leaderboard: rows });
  });
}

module.exports = { registerPredictionRoutes, upcomingFor, pointsFor, bucketFor, BUCKETS };