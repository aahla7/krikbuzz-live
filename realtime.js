const { WebSocketServer, WebSocket } = require('ws');
const db = require('./db');
const { ballEvents } = require('./simulator');

const matchExists = db.prepare('SELECT id FROM matches WHERE id = ?');
const missedBalls = db.prepare(
  'SELECT * FROM balls WHERE match_id = ? AND seq > ? ORDER BY seq'
);

function attachRealtime(server) {
  const wss = new WebSocketServer({ server, path: '/ws' });

  wss.on('connection', (ws, req) => {
    const url = new URL(req.url, 'http://localhost');
    const matchId = url.searchParams.get('matchId') || 'demo';
    const since = Number(url.searchParams.get('since') || 0);

    if (!matchExists.get(matchId)) {
      ws.close(4404, 'unknown match');
      return;
    }

    // 1. Replay the balls this fan missed, in order.
    // This loop runs without pause, so no new ball can be saved during it.
    for (const ball of missedBalls.all(matchId, since)) {
      ws.send(JSON.stringify({ type: 'ball', ...ball }));
    }

    // 2. From now on, forward each new ball to this fan.
    const onBall = (ball) => {
      if (ball.match_id !== matchId) return;
      if (ws.readyState === WebSocket.OPEN) {
        ws.send(JSON.stringify({ type: 'ball', ...ball }));
      }
    };
    ballEvents.on('ball', onBall);

    // 3. Stop listening when this fan leaves.
    ws.on('close', () => ballEvents.off('ball', onBall));
  });
}

module.exports = { attachRealtime };