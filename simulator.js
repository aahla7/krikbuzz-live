const { EventEmitter } = require('events');
const db = require('./db');

const OUTCOMES = [0, 0, 1, 1, 1, 2, 4, 6];
const WICKET_CHANCE = 0.05;

// Made-up batter names for the demo team
const BATTERS = ['Aarav', 'Dev', 'Ishaan', 'Kabir', 'Rahul', 'Vihaan', 'Yash', 'Nikhil', 'Sameer', 'Tanmay', 'Veer'];

// Who is on strike, who is at the other end, and who bats next
let striker = 0;
let nonStriker = 1;
let nextBatter = 2;

const ballEvents = new EventEmitter();
ballEvents.setMaxListeners(0);

const lastSeqQuery = db.prepare(
  'SELECT COALESCE(MAX(seq), 0) AS last FROM balls WHERE match_id = ?'
);
const insertBall = db.prepare(
  'INSERT INTO balls (match_id, seq, innings, over_no, ball_in_over, runs, is_wicket, batter) VALUES (?, ?, ?, ?, ?, ?, ?, ?)'
);
const ballById = db.prepare('SELECT * FROM balls WHERE id = ?');

function nextBall(matchId) {
  const seq = lastSeqQuery.get(matchId).last + 1;

  const innings = Math.floor((seq - 1) / 120) + 1;
  const ballInInnings = (seq - 1) % 120;
  const overNo = Math.floor(ballInInnings / 6) + 1;
  const ballInOver = (ballInInnings % 6) + 1;

  // A new innings starts with fresh batters
  if (ballInInnings === 0) {
    striker = 0;
    nonStriker = 1;
    nextBatter = 2;
  }

  const batter = BATTERS[striker % BATTERS.length];
  const isWicket = Math.random() < WICKET_CHANCE ? 1 : 0;
  const runs = isWicket ? 0 : OUTCOMES[Math.floor(Math.random() * OUTCOMES.length)];

  const result = insertBall.run(matchId, seq, innings, overNo, ballInOver, runs, isWicket, batter);

  // Update the strike for the next ball
  if (isWicket) {
    striker = nextBatter;          // the next batter comes in
    nextBatter += 1;
  } else if (runs % 2 === 1) {
    [striker, nonStriker] = [nonStriker, striker]; // odd runs swap ends
  }
  if (ballInOver === 6) {
    [striker, nonStriker] = [nonStriker, striker]; // over ends, strike changes
  }

  return ballById.get(Number(result.lastInsertRowid));
}

// Creates one ball, announces it to everyone, and returns it
function simulateBall(matchId = 'demo') {
  const ball = nextBall(matchId);
  ballEvents.emit('ball', ball);
  console.log(
    `Ball ${ball.seq} (over ${ball.over_no}.${ball.ball_in_over}, ${ball.batter}): ${ball.runs} run(s)${ball.is_wicket ? ', WICKET' : ''}`
  );
  return ball;
}

function startSimulator(matchId = 'demo', everyMs = 3000) {
  setInterval(() => simulateBall(matchId), everyMs);
}

module.exports = { startSimulator, simulateBall, ballEvents };
