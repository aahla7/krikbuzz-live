const { EventEmitter } = require('events');
const db = require('./db');

const GROQ_KEY = process.env.GROQ_API_KEY;
const GROQ_MODEL = process.env.GROQ_MODEL || 'openai/gpt-oss-20b';

const chatEvents = new EventEmitter();
chatEvents.setMaxListeners(0);

db.exec(`
  CREATE TABLE IF NOT EXISTS chat_messages (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    match_id TEXT NOT NULL REFERENCES matches(id),
    user_id INTEGER NOT NULL REFERENCES users(id),
    text TEXT NOT NULL,
    created_at TEXT NOT NULL DEFAULT (datetime('now'))
  );
`);

// Quick first check. Replace or extend this list with your own words.
const BLOCKED_WORDS = ['idiot', 'stupid', 'loser'];

function wordListBlocks(text) {
  const lower = text.toLowerCase();
  return BLOCKED_WORDS.some((word) => lower.includes(word));
}

// Second check: asks the AI. Returns true, false, or null if it can't answer.
async function aiSaysAbusive(text) {
  if (!GROQ_KEY) return null;
  try {
    const res = await fetch('https://api.groq.com/openai/v1/chat/completions', {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${GROQ_KEY}`,
      },
      body: JSON.stringify({
        model: process.env.GROQ_MODERATION_MODEL || GROQ_MODEL,
        max_tokens: 1000,
        reasoning_effort: 'low',
        temperature: 0,
        messages: [
          {
            role: 'system',
            content:
              'You moderate a cricket fan chat. Reply with exactly one word: ABUSIVE if the message insults, belittles, harasses or threatens any person, tells someone they are unwanted, or contains slurs, sexual content or spam. Otherwise reply SAFE.',
          },
          { role: 'user', content: text },
        ],
      }),
      signal: AbortSignal.timeout(3000),
    });
    if (!res.ok) {
      console.log(`Chat AI moderation unavailable: status ${res.status}`);
      return null;
    }

    const data = await res.json();
    const word = data.choices[0].message.content.toUpperCase().replace(/[^A-Z]/g, '');
    if (word === 'ABUSIVE') return true;
    if (word === 'SAFE') return false;
    console.log(`Chat AI moderation unclear reply: ${word}`);
    return null;
  } catch (err) {
    console.log(`Chat AI moderation unavailable: ${err.message}`);
    return null;
  }
}

const recentAttempts = new Map();
const RATE_LIMIT = 5;
const RATE_WINDOW_MS = 10000;

function overRateLimit(userId) {
  const now = Date.now();
  const recent = (recentAttempts.get(userId) || []).filter((t) => now - t < RATE_WINDOW_MS);
  recent.push(now);
  recentAttempts.set(userId, recent);
  return recent.length > RATE_LIMIT;
}

const insertMessage = db.prepare('INSERT INTO chat_messages (match_id, user_id, text) VALUES (?, ?, ?)');
const messageById = db.prepare(`
  SELECT chat_messages.id, chat_messages.match_id, chat_messages.text,
         chat_messages.created_at, users.id AS user_id, users.name
  FROM chat_messages JOIN users ON users.id = chat_messages.user_id
  WHERE chat_messages.id = ?
`);
const recentMessages = db.prepare(`
  SELECT chat_messages.id, chat_messages.match_id, chat_messages.text,
         chat_messages.created_at, users.id AS user_id, users.name
  FROM chat_messages JOIN users ON users.id = chat_messages.user_id
  WHERE chat_messages.match_id = ?
  ORDER BY chat_messages.id DESC
  LIMIT ?
`);

function registerChatRoutes(app, requireAuth) {
  app.post('/api/matches/:id/chat', requireAuth, async (req, res) => {
    const matchId = req.params.id;
    const text = typeof req.body.text === 'string' ? req.body.text.trim() : '';

    if (!text || text.length > 280) {
      return res.status(400).json({ error: 'message must be 1 to 280 characters' });
    }
    if (overRateLimit(req.user.id)) {
      return res.status(429).json({ error: 'too many messages: max 5 per 10 seconds' });
    }

    let blocked = wordListBlocks(text);
    if (!blocked) {
      blocked = (await aiSaysAbusive(text)) === true;
    }
    if (blocked) {
      return res.status(422).json({ error: 'message blocked by moderation' });
    }

    const result = insertMessage.run(matchId, req.user.id, text);
    const message = messageById.get(Number(result.lastInsertRowid));
    chatEvents.emit('message', message);
    res.status(201).json({ message });
  });

  app.get('/api/matches/:id/chat', (req, res) => {
    const limit = Math.min(Number(req.query.limit) || 50, 100);
    res.json({ messages: recentMessages.all(req.params.id, limit).reverse() });
  });
}

module.exports = { registerChatRoutes, chatEvents };