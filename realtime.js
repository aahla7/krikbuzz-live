const { WebSocketServer, WebSocket } = require('ws');
const db = require('./db');
const { ballEvents } = require('./simulator');
const { chatEvents } = require('./chat');
const { commentaryEvents } = require('./commentary');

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

    // 1. Replay missed balls, in order
    for (const ball of missedBalls.all(matchId, since)) {
      ws.send(JSON.stringify({ type: 'ball', ...ball }));
    }

    const send = (payload) => {
      if (ws.readyState === WebSocket.OPEN) ws.send(JSON.stringify(payload));
    };

    // 2. Forward live balls, chat and commentary for this match
    const onBall = (ball) => {
      if (ball.match_id === matchId) send({ type: 'ball', ...ball });
    };
    const onChat = (message) => {
      if (message.match_id === matchId) send({ type: 'chat', ...message });
    };
    const onCommentary = (c) => {
      if (c.match_id === matchId) send({ type: 'commentary', seq: c.seq, text: c.text });
    };
    ballEvents.on('ball', onBall);
    chatEvents.on('message', onChat);
    commentaryEvents.on('commentary', onCommentary);

    // 3. Stop listening when this fan leaves
    ws.on('close', () => {
      ballEvents.off('ball', onBall);
      chatEvents.off('message', onChat);
      commentaryEvents.off('commentary', onCommentary);
    });
  });
}

module.exports = { attachRealtime };