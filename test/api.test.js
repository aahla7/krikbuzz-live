// Contract and rule tests. Run with: npm test
// The tests start their own copy of the server on port 3200 with a separate database.
const { test, before, after } = require('node:test');
const assert = require('node:assert/strict');
const { spawn } = require('node:child_process');
const path = require('node:path');
const fs = require('node:fs');
const WebSocket = require('ws');

const PORT = 3200;
const BASE = `http://localhost:${PORT}`;
const DB_FILE = path.join(__dirname, 'test.sqlite');
const ADMIN_EMAIL = 'admin@test.dev';
const ADMIN_PASSWORD = 'adminpass1';

let server;
let emailCounter = 0;

async function call(method, url, { token, body } = {}) {
  const headers = { 'Content-Type': 'application/json' };
  if (token) headers.Authorization = `Bearer ${token}`;
  const res = await fetch(BASE + url, {
    method,
    headers,
    body: body ? JSON.stringify(body) : undefined,
  });
  const data = await res.json().catch(() => ({}));
  return { status: res.status, data };
}

async function signupFan(name = 'Fan') {
  emailCounter += 1;
  const email = `fan${Date.now()}${emailCounter}@test.dev`;
  const r = await call('POST', '/api/auth/signup', { body: { email, password: 'secret1', name } });
  return { token: r.data.token, user: r.data.user, email };
}

async function waitFor(check, timeoutMs = 15000) {
  const start = Date.now();
  while (Date.now() - start < timeoutMs) {
    if (await check()) return;
    await new Promise((resolve) => setTimeout(resolve, 300));
  }
  throw new Error('timed out waiting for the server');
}

async function waitForBalls(count = 2) {
  await waitFor(async () => {
    const r = await call('GET', '/api/matches/demo/balls?since=0').catch(() => null);
    return r && r.data.balls && r.data.balls.length >= count;
  });
}

before(async () => {
  for (const file of [DB_FILE, `${DB_FILE}-wal`, `${DB_FILE}-shm`]) fs.rmSync(file, { force: true });
  server = spawn(process.execPath, ['index.js'], {
    cwd: path.join(__dirname, '..'),
    env: {
      ...process.env,
      PORT: String(PORT),
      DB_FILE,
      GROQ_API_KEY: '', // no AI calls in tests: the word list still runs
      JWT_SECRET: 'test-secret',
      ADMIN_EMAIL,
      ADMIN_PASSWORD,
    },
    stdio: 'ignore',
  });
  await waitFor(async () => {
    const r = await call('GET', '/api/health').catch(() => null);
    return r && r.status === 200;
  });
});

after(() => {
  if (server) server.kill();
});

// ----- Health and auth -----

test('GET /api/health returns status ok', async () => {
  const r = await call('GET', '/api/health');
  assert.equal(r.status, 200);
  assert.deepEqual(r.data, { status: 'ok' });
});

test('signup returns a token and user, and a duplicate email is refused', async () => {
  const fan = await signupFan('Asha');
  assert.ok(fan.token, 'a token is returned');
  assert.equal(fan.user.name, 'Asha');
  assert.equal(fan.user.role, 'fan');

  const again = await call('POST', '/api/auth/signup', {
    body: { email: fan.email, password: 'secret1', name: 'Asha' },
  });
  assert.equal(again.status, 409);
});

test('signup refuses passwords shorter than 6 characters', async () => {
  const r = await call('POST', '/api/auth/signup', {
    body: { email: `short${Date.now()}@test.dev`, password: 'abc', name: 'Short' },
  });
  assert.equal(r.status, 400);
});

test('login works with the right password and is refused with the wrong one', async () => {
  const fan = await signupFan('Bala');
  const ok = await call('POST', '/api/auth/login', { body: { email: fan.email, password: 'secret1' } });
  assert.equal(ok.status, 200);
  assert.ok(ok.data.token);

  const bad = await call('POST', '/api/auth/login', { body: { email: fan.email, password: 'wrong-one' } });
  assert.equal(bad.status, 401);
});

test('requests without a token are refused', async () => {
  const r = await call('POST', '/api/matches/demo/predictions', { body: { innings: 1, over: 1, bucket: '0-5' } });
  assert.equal(r.status, 401);
});

// ----- Balls and replay -----

test('balls come back in sequence order, and since= returns only later balls', async () => {
  await waitForBalls(2);
  const all = await call('GET', '/api/matches/demo/balls?since=0');
  assert.equal(all.status, 200);
  const seqs = all.data.balls.map((b) => b.seq);
  for (let i = 1; i < seqs.length; i++) {
    assert.ok(seqs[i] > seqs[i - 1], 'sequence numbers increase');
  }

  const cutoff = seqs[0];
  const later = await call('GET', `/api/matches/demo/balls?since=${cutoff}`);
  assert.ok(later.data.balls.every((b) => b.seq > cutoff));
});

test('the WebSocket replays balls in order, as integers, before live ones', async () => {
  await waitForBalls(2);
  const seqs = await new Promise((resolve, reject) => {
    const ws = new WebSocket(`ws://localhost:${PORT}/ws?matchId=demo&since=0`);
    const got = [];
    const timer = setTimeout(() => {
      ws.close();
      reject(new Error('timed out waiting for balls on the WebSocket'));
    }, 12000);
    ws.on('message', (raw) => {
      const msg = JSON.parse(raw);
      if (msg.type !== 'ball') return;
      got.push(msg.seq);
      if (got.length === 3) {
        clearTimeout(timer);
        ws.close();
        resolve(got);
      }
    });
    ws.on('error', (err) => {
      clearTimeout(timer);
      reject(err);
    });
  });
  assert.ok(seqs.every(Number.isInteger), 'seq is an integer');
  for (let i = 1; i < seqs.length; i++) {
    assert.ok(seqs[i] > seqs[i - 1], 'balls arrive in order');
  }
});

// ----- Roles -----

test('simulate is admin only: a fan is refused and an admin gets a ball', async () => {
  const fan = await signupFan('Chandu');
  const refused = await call('POST', '/api/matches/demo/simulate', { token: fan.token });
  assert.equal(refused.status, 403);

  const admin = await call('POST', '/api/auth/login', { body: { email: ADMIN_EMAIL, password: ADMIN_PASSWORD } });
  assert.equal(admin.data.user.role, 'admin');
  const ok = await call('POST', '/api/matches/demo/simulate', { token: admin.data.token });
  assert.equal(ok.status, 201);
  assert.ok(ok.data.ball, 'a ball is returned');
});

// ----- Predictions -----

test('a fan can predict an over once; a second prediction for it is refused', async () => {
  const fan = await signupFan('Deepa');
  const next = await call('GET', '/api/matches/demo/next-over', { token: fan.token });
  assert.equal(next.status, 200);

  const body = { innings: next.data.innings, over: next.data.over, bucket: '6-10' };
  const first = await call('POST', '/api/matches/demo/predictions', { token: fan.token, body });
  assert.ok([201, 409].includes(first.status), 'the first try is accepted, or the over is already locked');

  const second = await call('POST', '/api/matches/demo/predictions', { token: fan.token, body });
  assert.equal(second.status, 409);
});

test('a prediction with an unknown bucket is refused with 400', async () => {
  const fan = await signupFan('Esha');
  const next = await call('GET', '/api/matches/demo/next-over', { token: fan.token });
  const r = await call('POST', '/api/matches/demo/predictions', {
    token: fan.token,
    body: { innings: next.data.innings, over: next.data.over, bucket: '99' },
  });
  assert.equal(r.status, 400);
});

// ----- Chat -----

test('chat allows 5 messages in 10 seconds and refuses the sixth with 429', async () => {
  const fan = await signupFan('Farhan');
  const statuses = [];
  for (let i = 1; i <= 6; i++) {
    const r = await call('POST', '/api/matches/demo/chat', { token: fan.token, body: { text: `hello ${i}` } });
    statuses.push(r.status);
  }
  assert.deepEqual(statuses.slice(0, 5), [201, 201, 201, 201, 201]);
  assert.equal(statuses[5], 429);
});

test('chat blocks abusive messages with 422 and lets friendly ones through', async () => {
  const blocked = await signupFan('Gita');
  const r1 = await call('POST', '/api/matches/demo/chat', {
    token: blocked.token,
    body: { text: 'nobody wants you here, just go away' },
  });
  assert.equal(r1.status, 422);

  const friendly = await signupFan('Hari');
  const r2 = await call('POST', '/api/matches/demo/chat', {
    token: friendly.token,
    body: { text: 'great over everyone' },
  });
  assert.equal(r2.status, 201);
});

// ----- Ask the match -----

test('ask answers the top scorer from stored balls', async () => {
  await waitForBalls(2);
  const r = await call('POST', '/api/matches/demo/ask', { body: { question: 'who is the top scorer?' } });
  assert.equal(r.status, 200);
  assert.ok(
    /top scorer so far with \d+ runs off \d+ balls\./.test(r.data.answer) || r.data.answer === 'No batter has scored yet.',
    `unexpected answer: ${r.data.answer}`
  );
});

test('ask says what it can answer when the question is off topic', async () => {
  const r = await call('POST', '/api/matches/demo/ask', { body: { question: 'what is the weather?' } });
  assert.equal(r.status, 200);
  assert.ok(r.data.answer.startsWith('I can answer questions'));
});

// ----- Innings summary -----

test('innings summary is refused until the innings ends, then gives three highlights', async () => {
  const early = await call('GET', '/api/matches/demo/innings/1/summary');
  assert.equal(early.status, 404);

  // Simulate balls until the first innings has its 120 legal balls
  const admin = await call('POST', '/api/auth/login', { body: { email: ADMIN_EMAIL, password: ADMIN_PASSWORD } });
  let summary = null;
  for (let i = 0; i < 150 && !summary; i++) {
    await call('POST', '/api/matches/demo/simulate', { token: admin.data.token });
    const r = await call('GET', '/api/matches/demo/innings/1/summary');
    if (r.status === 200) summary = r.data;
  }
  assert.ok(summary, 'the innings finished');
  assert.equal(summary.highlights.length, 3);
  assert.ok(['ai', 'facts'].includes(summary.source));
  assert.equal(typeof summary.runs, 'number');
});
