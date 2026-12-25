const bcrypt = require('bcryptjs');
const db = require('./db');
const { simulateBall } = require('./simulator');

// Creates the admin account from ADMIN_EMAIL and ADMIN_PASSWORD, if both are set
function ensureAdmin() {
  const email = (process.env.ADMIN_EMAIL || '').toLowerCase();
  const password = process.env.ADMIN_PASSWORD || '';
  if (!email || !password) {
    console.log('ADMIN_EMAIL or ADMIN_PASSWORD not set, so no admin account was created');
    return;
  }

  const existing = db.prepare('SELECT id FROM users WHERE email = ?').get(email);
  if (existing) {
    db.prepare("UPDATE users SET role = 'admin' WHERE id = ?").run(existing.id);
  } else {
    db.prepare("INSERT INTO users (email, password_hash, name, role) VALUES (?, ?, ?, 'admin')")
      .run(email, bcrypt.hashSync(password, 10), 'Admin');
  }
  console.log(`Admin account ready: ${email}`);
}

// Only admins can add a ball on demand
function registerAdminRoutes(app, requireAuth, requireAdmin) {
  app.post('/api/matches/:id/simulate', requireAuth, requireAdmin, (req, res) => {
    const match = db.prepare('SELECT id FROM matches WHERE id = ?').get(req.params.id);
    if (!match) return res.status(404).json({ error: 'unknown match' });

    const ball = simulateBall(req.params.id);
    res.status(201).json({ ball });
  });
}

module.exports = { ensureAdmin, registerAdminRoutes };