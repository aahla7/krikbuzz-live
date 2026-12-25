const { EventEmitter } = require('events');
const db = require('./db');

// Other parts of the server listen here for new chat messages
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

// Replace or extend this list with your own words
const BLOCKED_WORDS = ['idiot', 'stupid', 'loser'];

function isAbusive(text) {
  const lower = text.toLowerCase();
  return BLOCKED_WORDS.some((word) => lower.includes(word));
}

// Rate limit: 5 messages per 10 seconds per fan, kept in memory
const RATE_LIMIT = 5;
const RATE_WINDOW_MS = 10000;
const recentAttempts = new Map(); // user id -> timestamps

function overRateLimit(userId) {
  const now = Date.now();
  const recent = (recentAttempts.get(userId) || []).filter((t) => now - t < RATE_WINDOW_MS);
  recent.push(now);
  recentAttempts.set(userId, recent);
  return recent.length > RATE_LIMIT;
}

const insertMessage = db.prepare(
  'INSERT INTO chat_messages (match_id, user_id, text) VALUES (?, ?, ?)'
);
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
  app.post('/api/matches/:id/chat', requireAuth, (req, res) => {
    const matchId = req.params.id;
    const text = typeof req.body.text === 'string' ? req.body.text.trim() : '';

    if (!text || text.length > 280) {
      return res.status(400).json({ error: 'message must be 1 to 280 characters' });
    }
    if (overRateLimit(req.user.id)) {
      return res.status(429).json({ error: 'too many messages: max 5 per 10 seconds' });
    }
    if (isAbusive(text)) {
      return res.status(422).json({ error: 'message blocked by moderation' });
    }

    const result = insertMessage.run(matchId, req.user.id, text);
    const message = messageById.get(Number(result.lastInsertRowid));
    chatEvents.emit('message', message);
    res.status(201).json({ message });
  });

  // Recent messages, for when a fan first opens the chat
  app.get('/api/matches/:id/chat', (req, res) => {
    const limit = Math.min(Number(req.query.limit) || 50, 100);
    res.json({ messages: recentMessages.all(req.params.id, limit).reverse() });
  });
}

module.exports = { registerChatRoutes, chatEvents };