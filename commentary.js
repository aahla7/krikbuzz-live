const { EventEmitter } = require('events');
const db = require('./db');
const { ballEvents } = require('./simulator');

const commentaryEvents = new EventEmitter();
commentaryEvents.setMaxListeners(0);

const GROQ_KEY = process.env.GROQ_API_KEY;
const GROQ_MODEL = process.env.GROQ_MODEL || 'openai/gpt-oss-20b';
const BATCH_SIZE = 3;          // balls per AI request, to stay within rate limits
const MAX_QUEUED_BATCHES = 10; // if the AI falls behind, skip the oldest batches
const COOLDOWN_MS = 30000;     // after a rate limit, use plain lines for 30 seconds

const pending = [];  // balls waiting to be grouped into a batch
const queue = [];    // batches waiting for the AI
let working = false;
let cooldownUntil = 0;

const saveCommentary = db.prepare('UPDATE balls SET commentary = ? WHERE id = ?');

// The only facts the AI is allowed to see for a ball
function describeBall(ball) {
  if (ball.is_wicket) return 'a wicket';
  if (ball.runs === 0) return 'a dot ball, no runs';
  if (ball.runs === 4) return 'a four';
  if (ball.runs === 6) return 'a six';
  return `${ball.runs} run${ball.runs === 1 ? '' : 's'}`;
}

function factsFor(ball) {
  return `Innings ${ball.innings}, over ${ball.over_no}, ball ${ball.ball_in_over}: ${describeBall(ball)}.`;
}

// Used when the AI is unavailable or fails
function fallbackLine(ball) {
  return `${ball.over_no}.${ball.ball_in_over}: ${describeBall(ball)}.`;
}

// One request for a whole batch. Returns one line per ball, in order.
async function aiLines(balls) {
  const numbered = balls.map((b, i) => `${i + 1}. ${factsFor(b)}`).join('\n');

  const res = await fetch('https://api.groq.com/openai/v1/chat/completions', {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      Authorization: `Bearer ${GROQ_KEY}`,
    },
    body: JSON.stringify({
      model: GROQ_MODEL,
      max_tokens: 1000,
      reasoning_effort: 'low', // keep the model's thinking short so the answer isn't cut off
      temperature: 0.7,
      messages: [
        {
          role: 'system',
          content:
            `You are a cricket commentator. For each numbered fact, write ONE short commentary line (max 20 words). Use only the facts given. Never add scores, player names or numbers that are not in the facts. Reply with ONLY a JSON array of ${balls.length} strings, in the same order.`,
        },
        { role: 'user', content: numbered },
      ],
    }),
    signal: AbortSignal.timeout(8000),
  });

  if (res.status === 429) {
    cooldownUntil = Date.now() + COOLDOWN_MS;
    throw new Error('rate limited');
  }
  if (!res.ok) throw new Error(`AI returned ${res.status}`);

  const data = await res.json();
  const content = data.choices[0].message.content
    .trim()
    .replace(/^```(json)?/i, '')
    .replace(/```$/, '')
    .trim();

  const lines = JSON.parse(content);
  if (!Array.isArray(lines) || lines.length !== balls.length) {
    throw new Error('AI reply had the wrong shape');
  }
  return lines.map((line) => String(line).trim().slice(0, 200));
}

async function processQueue() {
  if (working) return;
  working = true;
  try {
    while (queue.length) {
      const balls = queue.shift();
      let lines;

      if (GROQ_KEY && Date.now() >= cooldownUntil) {
        try {
          lines = await aiLines(balls);
        } catch (err) {
          console.log(`Commentary fallback for balls ${balls[0].seq}-${balls[balls.length - 1].seq}: ${err.message}`);
        }
      }
      if (!lines) lines = balls.map(fallbackLine);

      balls.forEach((ball, i) => {
        saveCommentary.run(lines[i], ball.id);
        commentaryEvents.emit('commentary', { match_id: ball.match_id, seq: ball.seq, text: lines[i] });
      });
    }
  } finally {
    working = false;
  }
}

// Runs after each ball is saved. It only collects the ball, so the live feed never waits.
ballEvents.on('ball', (ball) => {
  pending.push(ball);
  if (pending.length >= BATCH_SIZE) {
    queue.push(pending.splice(0, BATCH_SIZE));
    while (queue.length > MAX_QUEUED_BATCHES) queue.shift();
  }
  processQueue();
});

module.exports = { commentaryEvents };