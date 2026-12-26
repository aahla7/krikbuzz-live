// Fan-out check: connects many WebSocket clients and measures how fast each ball reaches all of them.
// Usage: node scripts/loadtest.js [serverUrl] [clients] [seconds]
// Example: node scripts/loadtest.js https://krikbuzz-live-3708.onrender.com 50 30
const WebSocket = require('ws');

const BASE = process.argv[2] || 'http://localhost:3000';
const CLIENTS = Number(process.argv[3] || 50);
const SECONDS = Number(process.argv[4] || 30);
const wsUrl = BASE.replace(/^http/, 'ws') + '/ws?matchId=demo&since=0';

const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

const arrivals = new Map(); // seq -> array of arrival times (ms)
const sockets = [];
let connected = 0;
let maxSeqSeen = 0;
let counting = false;
let startSeq = 0;

function openClient() {
  return new Promise((resolve) => {
    const ws = new WebSocket(wsUrl);
    ws.on('open', () => {
      connected += 1;
      resolve();
    });
    ws.on('message', (raw) => {
      const msg = JSON.parse(raw);
      if (msg.type !== 'ball') return;
      maxSeqSeen = Math.max(maxSeqSeen, msg.seq);
      if (!counting || msg.seq <= startSeq) return;
      const times = arrivals.get(msg.seq) || [];
      times.push(Date.now());
      arrivals.set(msg.seq, times);
    });
    ws.on('error', () => resolve());
    sockets.push(ws);
  });
}

(async () => {
  console.log(`Connecting ${CLIENTS} clients to ${wsUrl}`);
  await Promise.all(Array.from({ length: CLIENTS }, openClient));
  console.log(`${connected}/${CLIENTS} clients connected`);

  // Let the replay finish, then only count balls that arrive live
  await sleep(1500);
  startSeq = maxSeqSeen;
  counting = true;
  console.log(`Counting live balls after seq ${startSeq} for ${SECONDS} seconds...`);
  await sleep(SECONDS * 1000);
  counting = false;

  sockets.forEach((ws) => ws.close());

  let measured = 0;
  let slowest = 0;
  let overOneSecond = 0;
  let incomplete = 0;
  for (const [seq, times] of arrivals) {
    measured += 1;
    const spread = Math.max(...times) - Math.min(...times);
    slowest = Math.max(slowest, spread);
    if (spread > 1000) overOneSecond += 1;
    if (times.length < connected) incomplete += 1;
  }

  console.log('--- Result ---');
  console.log(`Balls measured: ${measured}`);
  console.log(`Slowest ball (first client to last client): ${slowest} ms`);
  console.log(`Balls that took more than 1 second to reach everyone: ${overOneSecond}`);
  console.log(`Balls that did not reach every client: ${incomplete}`);
  const pass = measured > 0 && overOneSecond === 0 && incomplete === 0;
  console.log(pass ? 'PASS: every ball reached every client within 1 second' : 'FAIL: see the numbers above');
  process.exit(pass ? 0 : 1);
})();
