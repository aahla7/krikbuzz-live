const { EventEmitter } = require('events');
const db = require('./db');

const OUTCOMES = [0, 0, 1, 1, 1, 2, 4, 6];
const WICKET_CHANCE = 0.05;

// Other parts of the server listen here for new balls
const ballEvents = new EventEmitter();
ballEvents.setMaxListeners(0); // allow many connected fans without warnings

const lastSeqQuery = db.prepare(
  'SELECT COALESCE(MAX(seq), 0) AS last FROM balls WHERE match_id = ?'
);
const insertBall = db.prepare(
  'INSERT INTO balls (match_id, seq, innings, over_no, ball_in_over, runs, is_wicket) VALUES (?, ?, ?, ?, ?, ?, ?)'
);
const ballById = db.prepare('SELECT * FROM balls WHERE id = ?');

function nextBall(matchId) {
  const seq = lastSeqQuery.get(matchId).last + 1;

  const innings = Math.floor((seq - 1) / 120) + 1;
  const ballInInnings = (seq - 1) % 120;
  const overNo = Math.floor(ballInInnings / 6) + 1;
  const ballInOver = (ballInInnings % 6) + 1;

  const isWicket = Math.random() < WICKET_CHANCE ? 1 : 0;
  const runs = isWicket ? 0 : OUTCOMES[Math.floor(Math.random() * OUTCOMES.length)];

  const result = insertBall.run(matchId, seq, innings, overNo, ballInOver, runs, isWicket);

  // Return the saved row, exactly as it's stored
  return ballById.get(Number(result.lastInsertRowid));
}

function startSimulator(matchId = 'demo', everyMs = 3000) {
  setInterval(() => {
    const ball = nextBall(matchId);
    ballEvents.emit('ball', ball);
    console.log(
      `Ball ${ball.seq} (over ${ball.over_no}.${ball.ball_in_over}): ${ball.runs} run(s)${ball.is_wicket ? ', WICKET' : ''}`
    );
  }, everyMs);
}

module.exports = { startSimulator, ballEvents };