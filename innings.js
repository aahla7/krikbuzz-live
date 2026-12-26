const db = require('./db');

const GROQ_KEY = process.env.GROQ_API_KEY;
const GROQ_MODEL = process.env.GROQ_MODEL || 'openai/gpt-oss-20b';
const INNINGS_BALLS = 120; // 20 overs of 6 legal balls
const aiCache = new Map(); // "match-innings" -> AI highlights, kept after success

const inningsTotals = db.prepare(`
  SELECT COUNT(*) AS legal_balls,
         COALESCE(SUM(runs), 0) AS runs,
         COALESCE(SUM(is_wicket), 0) AS wickets,
         COALESCE(SUM(CASE WHEN runs = 4 THEN 1 ELSE 0 END), 0) AS fours,
         COALESCE(SUM(CASE WHEN runs = 6 THEN 1 ELSE 0 END), 0) AS sixes
  FROM balls
  WHERE match_id = ? AND innings = ?
`);

const topBatter = db.prepare(`
  SELECT batter AS name, SUM(runs) AS runs, COUNT(*) AS balls
  FROM balls
  WHERE match_id = ? AND innings = ? AND batter IS NOT NULL
  GROUP BY batter
  ORDER BY runs DESC, balls ASC, batter
  LIMIT 1
`);

const bestOver = db.prepare(`
  SELECT over_no, SUM(runs) AS runs, SUM(is_wicket) AS wickets
  FROM balls
  WHERE match_id = ? AND innings = ?
  GROUP BY over_no
  HAVING COUNT(*) = 6
  ORDER BY runs DESC, over_no
  LIMIT 1
`);

// Facts from the stored balls. Returns null until the innings has finished.
function buildSummary(matchId, innings) {
  const t = inningsTotals.get(matchId, innings);
  if (!t || t.legal_balls < INNINGS_BALLS) return null;

  const top = topBatter.get(matchId, innings);
  const over = bestOver.get(matchId, innings);
  return {
    innings,
    runs: t.runs,
    wickets: t.wickets,
    fours: t.fours,
    sixes: t.sixes,
    topScorer: top ? { name: top.name, runs: top.runs, balls: top.balls } : null,
    bestOver: over ? { over: over.over_no, runs: over.runs, wickets: over.wickets } : null,
  };
}

// Plain highlights built straight from the facts. Used when the AI is unavailable.
function factHighlights(s) {
  const lines = [];
  if (s.topScorer) {
    lines.push(`${s.topScorer.name} was the top scorer with ${s.topScorer.runs} runs off ${s.topScorer.balls} balls.`);
  }
  if (s.bestOver) {
    const w = s.bestOver.wickets ? ` and ${s.bestOver.wickets} wicket${s.bestOver.wickets === 1 ? '' : 's'}` : '';
    lines.push(`Over ${s.bestOver.over} was the best of the innings, with ${s.bestOver.runs} runs${w}.`);
  }
  lines.push(`The innings had ${s.fours} fours, ${s.sixes} sixes and ${s.wickets} wicket${s.wickets === 1 ? '' : 's'}.`);
  return lines.slice(0, 3);
}

const numbersIn = (text) => text.match(/\d+/g) || [];

// Asks the AI to word three highlights. Its lines are only kept if every number in them is one of the facts.
async function aiHighlights(s) {
  if (!GROQ_KEY) return null;

  const facts = [
    `Innings ${s.innings} total: ${s.runs} for ${s.wickets}.`,
    s.topScorer ? `Top scorer: ${s.topScorer.name}, ${s.topScorer.runs} runs off ${s.topScorer.balls} balls.` : null,
    s.bestOver ? `Best over: over ${s.bestOver.over}, ${s.bestOver.runs} runs, ${s.bestOver.wickets} wicket(s).` : null,
    `Fours: ${s.fours}. Sixes: ${s.sixes}. Wickets: ${s.wickets}.`,
  ].filter(Boolean).join('\n');

  try {
    const res = await fetch('https://api.groq.com/openai/v1/chat/completions', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${GROQ_KEY}` },
      body: JSON.stringify({
        model: GROQ_MODEL,
        max_tokens: 1000,
        reasoning_effort: 'low',
        temperature: 0.4,
        messages: [
          {
            role: 'system',
            content:
              'You write a cricket innings summary. Write exactly 3 short highlight sentences (max 20 words each), using ONLY the facts given. Never add a number, name or fact that is not in the facts. Reply with ONLY a JSON array of 3 strings.',
          },
          { role: 'user', content: facts },
        ],
      }),
      signal: AbortSignal.timeout(8000),
    });
    if (!res.ok) return null;

    const data = await res.json();
    const content = data.choices[0].message.content
      .trim()
      .replace(/^```(json)?/i, '')
      .replace(/```$/, '')
      .trim();
    const lines = JSON.parse(content);
    if (!Array.isArray(lines) || lines.length !== 3) return null;

    // Grounding check: every number in the AI's lines must appear in the facts
    const allowed = new Set(numbersIn(facts));
    const clean = lines.map((l) => String(l).trim().slice(0, 200));
    if (clean.some((line) => numbersIn(line).some((n) => !allowed.has(n)))) return null;
    return clean;
  } catch {
    return null;
  }
}

function registerInningsRoute(app) {
  app.get('/api/matches/:id/innings/:n/summary', async (req, res) => {
    const matchId = req.params.id;
    const innings = Number(req.params.n);
    const summary = buildSummary(matchId, innings);
    if (!summary) return res.status(404).json({ error: 'this innings has not finished yet' });

    const key = `${matchId}-${innings}`;
    let highlights = aiCache.get(key);
    let source = 'ai';
    if (!highlights) {
      const ai = await aiHighlights(summary);
      if (ai) {
        highlights = ai;
        aiCache.set(key, ai);
      } else {
        highlights = factHighlights(summary);
        source = 'facts';
      }
    }
    res.json({ ...summary, highlights, source });
  });
}

module.exports = { registerInningsRoute, buildSummary, factHighlights, numbersIn };
