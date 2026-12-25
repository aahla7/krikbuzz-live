const { EventEmitter } = require('events');
const db = require('./db');

const OUTCOMES = [0, 0, 1, 1, 1, 2, 4, 6];
const WICKET_CHANCE = 0.05;

const ballEvents = new EventEmitter();
ballEvents.setMaxListeners(0);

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
  return ballById.get(Number(result.lastInsertRowid));
}

// Creates one ball, announces it to everyone, and returns it
function simulateBall(matchId = 'demo') {
  const ball = nextBall(matchId);
  ballEvents.emit('ball', ball);
  console.log(
    `Ball ${ball.seq} (over ${ball.over_no}.${ball.ball_in_over}): ${ball.runs} run(s)${ball.is_wicket ? ', WICKET' : ''}`
  );
  return ball;
}

function startSimulator(matchId = 'demo', everyMs = 3000) {
  setInterval(() => simulateBall(matchId), everyMs);
}

module.exports = { startSimulator, simulateBall, ballEvents };