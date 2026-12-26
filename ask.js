const db = require('./db');

const currentInnings = db.prepare(`
  SELECT innings,
         COUNT(*) AS legal_balls,
         COALESCE(SUM(runs), 0) AS runs,
         COALESCE(SUM(is_wicket), 0) AS wickets,
         COALESCE(SUM(CASE WHEN runs = 4 THEN 1 ELSE 0 END), 0) AS fours,
         COALESCE(SUM(CASE WHEN runs = 6 THEN 1 ELSE 0 END), 0) AS sixes
  FROM balls
  WHERE match_id = ? AND innings = (SELECT MAX(innings) FROM balls WHERE match_id = ?)
  GROUP BY innings
`);

const lastCompletedOver = db.prepare(`
  SELECT innings, over_no, SUM(runs) AS runs, SUM(is_wicket) AS wickets
  FROM balls
  WHERE match_id = ?
  GROUP BY innings, over_no
  HAVING COUNT(*) = 6
  ORDER BY innings DESC, over_no DESC
  LIMIT 1
`);

const topScorer = db.prepare(`
  SELECT batter AS name, SUM(runs) AS runs, COUNT(*) AS balls
  FROM balls
  WHERE match_id = ? AND batter IS NOT NULL
  GROUP BY batter
  ORDER BY runs DESC, balls ASC, batter
  LIMIT 1
`);

const predictionLeader = db.prepare(`
  SELECT users.name, COALESCE(SUM(predictions.points), 0) AS points
  FROM predictions
  JOIN users ON users.id = predictions.user_id
  WHERE predictions.match_id = ?
  GROUP BY users.id
  ORDER BY points DESC, users.name
  LIMIT 1
`);

function oversText(legalBalls) {
  return `${Math.floor(legalBalls / 6)}.${legalBalls % 6}`;
}

function answerQuestion(matchId, question) {
  const q = question.toLowerCase();

  // Top scorer, from the batter recorded on each ball
  if (/top (run )?scor|highest scor|best batter|most runs|who scored the most/.test(q)) {
    const top = topScorer.get(matchId);
    return {
      answer: top
        ? `${top.name} is the top scorer so far with ${top.runs} runs off ${top.balls} balls.`
        : 'No batter has scored yet.',
    };
  }

  if (/leader|leading|predict/.test(q)) {
    const top = predictionLeader.get(matchId);
    return {
      answer: top
        ? `${top.name} is leading the prediction leaderboard with ${top.points} points.`
        : 'Nobody has a scored prediction yet.',
    };
  }

  const inn = currentInnings.get(matchId, matchId);
  if (!inn) return { answer: 'No balls have been bowled yet.' };

  if (/last over|previous over|last six/.test(q)) {
    const over = lastCompletedOver.get(matchId);
    return {
      answer: over
        ? `Over ${over.over_no} of innings ${over.innings} gave ${over.runs} runs and ${over.wickets} wicket(s).`
        : 'No over has been completed yet.',
    };
  }

  if (/six/.test(q)) return { answer: `${inn.sixes} sixes so far in innings ${inn.innings}.` };
  if (/four|boundar/.test(q)) return { answer: `${inn.fours} fours so far in innings ${inn.innings}.` };
  if (/wicket/.test(q)) return { answer: `${inn.wickets} wicket(s) so far in innings ${inn.innings}.` };

  if (/run rate/.test(q)) {
    const rate = inn.legal_balls ? (inn.runs / (inn.legal_balls / 6)).toFixed(2) : '0.00';
    return { answer: `The run rate in innings ${inn.innings} is ${rate}.` };
  }

  if (/over/.test(q)) return { answer: `${oversText(inn.legal_balls)} overs bowled in innings ${inn.innings}.` };

  if (/score|total|runs/.test(q)) {
    return {
      answer: `${inn.runs} for ${inn.wickets} in innings ${inn.innings}, after ${oversText(inn.legal_balls)} overs.`,
    };
  }

  return {
    answer: "I can answer questions about this match's score, wickets, overs, run rate, fours, sixes, the last over, the top scorer, or the prediction leader. Try one of those.",
  };
}

function registerAskRoute(app) {
  app.post('/api/matches/:id/ask', (req, res) => {
    const question = typeof req.body.question === 'string' ? req.body.question.trim() : '';
    if (!question || question.length > 200) {
      return res.status(400).json({ error: 'question must be 1 to 200 characters' });
    }
    res.json(answerQuestion(req.params.id, question));
  });
}

module.exports = { registerAskRoute };