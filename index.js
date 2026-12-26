require('dotenv').config();
const express = require('express');
const bcrypt = require('bcryptjs');
const jwt = require('jsonwebtoken');
const db = require('./db');
const { startSimulator } = require('./simulator');
const http = require('http');
const { attachRealtime } = require('./realtime');
const { registerPredictionRoutes } = require('./predictions');
const { registerChatRoutes } = require('./chat');
const path = require('path');
const { registerScoreboardRoute } = require('./scoreboard');
const { registerAskRoute } = require('./ask');
const { registerInningsRoute } = require('./innings');
const { ensureAdmin, registerAdminRoutes } = require('./admin');

const app = express();
app.use(express.json());
app.use(express.static(path.join(__dirname, 'public')));

const JWT_SECRET = process.env.JWT_SECRET || 'dev-secret-change-me';

function requireAuth(req, res, next) {
  const header = req.headers.authorization || '';
  const token = header.startsWith('Bearer ') ? header.slice(7) : null;
  if (!token) return res.status(401).json({ error: 'missing token' });
  try {
    req.user = jwt.verify(token, JWT_SECRET);
    next();
  } catch {
    res.status(401).json({ error: 'invalid or expired token' });
  }
}

function requireAdmin(req, res, next) {
  if (req.user.role !== 'admin') return res.status(403).json({ error: 'admins only' });
  next();
}

app.get('/api/health', (req, res) => {
  res.json({ status: 'ok' });
});

app.post('/api/auth/signup', (req, res) => {
  const { email, password, name } = req.body;
  if (!email || !password || !name) {
    return res.status(400).json({ error: 'email, password and name are required' });
  }
  if (password.length < 6) {
    return res.status(400).json({ error: 'password must be at least 6 characters' });
  }

  const cleanEmail = email.toLowerCase();
  const passwordHash = bcrypt.hashSync(password, 10);

  try {
    const result = db
      .prepare('INSERT INTO users (email, password_hash, name) VALUES (?, ?, ?)')
      .run(cleanEmail, passwordHash, name);

    const user = { id: Number(result.lastInsertRowid), email: cleanEmail, name, role: 'fan' };
    const token = jwt.sign({ id: user.id, role: user.role }, JWT_SECRET, { expiresIn: '7d' });
    res.status(201).json({ token, user });
  } catch {
    res.status(409).json({ error: 'email already registered' });
  }
});

app.post('/api/auth/login', (req, res) => {
  const { email, password } = req.body;
  if (!email || !password) {
    return res.status(400).json({ error: 'email and password are required' });
  }

  const user = db.prepare('SELECT * FROM users WHERE email = ?').get(email.toLowerCase());
  if (!user || !bcrypt.compareSync(password, user.password_hash)) {
    return res.status(401).json({ error: 'invalid email or password' });
  }

  const token = jwt.sign({ id: user.id, role: user.role }, JWT_SECRET, { expiresIn: '7d' });
  res.json({ token, user: { id: user.id, email: user.email, name: user.name, role: user.role } });
});

app.get('/api/me', requireAuth, (req, res) => {
  res.json({ user: req.user });
});

// Match list
app.get('/api/matches', (req, res) => {
  const matches = db.prepare('SELECT * FROM matches').all();
  res.json({ matches });
});

// Every ball after the given sequence number, in order
app.get('/api/matches/:id/balls', (req, res) => {
  const since = Number(req.query.since || 0);
  const balls = db
    .prepare('SELECT * FROM balls WHERE match_id = ? AND seq > ? ORDER BY seq LIMIT 500')
    .all(req.params.id, since);
  res.json({ balls });
});

registerPredictionRoutes(app, requireAuth);
registerChatRoutes(app, requireAuth);
registerScoreboardRoute(app);
registerAskRoute(app);
registerInningsRoute(app);
ensureAdmin();
registerAdminRoutes(app, requireAuth, requireAdmin);
const PORT = process.env.PORT || 3000;
const server = http.createServer(app);
attachRealtime(server);

server.listen(PORT, () => {
  console.log(`Server running on port ${PORT}`);
  startSimulator('demo', 3000);
});