const db = require('./db');

const OUTCOMES = [0, 0, 1, 1, 1, 2, 4, 6];
const WICKET_CHANCE = 0.05;

const lastSeqQuery = db.prepare(
  'SELECT COALESCE(MAX(seq), 0) AS last FROM balls WHERE match_id = ?'
);
const insertBall = db.prepare(
  'INSERT INTO balls (match_id, seq, innings, over_no, ball_in_over, runs, is_wicket) VALUES (?, ?, ?, ?, ?, ?, ?)'
);

function nextBall(matchId) {
  // Continue from the last saved ball, so a restart doesn't reuse numbers
  const seq = lastSeqQuery.get(matchId).last + 1;

  // 120 legal balls = one innings of 20 overs. Then the innings repeats.
  const innings = Math.floor((seq - 1) / 120) + 1;
  const ballInInnings = (seq - 1) % 120;
  const overNo = Math.floor(ballInInnings / 6) + 1;
  const ballInOver = (ballInInnings % 6) + 1;

  const isWicket = Math.random() < WICKET_CHANCE ? 1 : 0;
  const runs = isWicket ? 0 : OUTCOMES[Math.floor(Math.random() * OUTCOMES.length)];

  insertBall.run(matchId, seq, innings, overNo, ballInOver, runs, isWicket);
  return { seq, innings, overNo, ballInOver, runs, isWicket };
}

function startSimulator(matchId = 'demo', everyMs = 3000) {
  setInterval(() => {
    const ball = nextBall(matchId);
    console.log(
      `Ball ${ball.seq} (over ${ball.overNo}.${ball.ballInOver}): ${ball.runs} run(s)${ball.isWicket ? ', WICKET' : ''}`
    );
  }, everyMs);
}

module.exports = { startSimulator };