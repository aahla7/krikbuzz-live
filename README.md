# Krikbuzz Live

A live cricket match centre. Fans follow a demo match in real time, see every ball with AI commentary, predict the runs in the next over, chat with other fans, ask questions about the match, and play a small Run Chase game.

- **Live URL:** https://krikbuzz-live-3708.onrender.com
- **Health check:** https://krikbuzz-live-3708.onrender.com/api/health

## Features

- **Live pitch:** a stadium photo with the live score below it.
- **Scoreboard:** runs, wickets, overs (legal balls only) and run rate, updated on every ball.
- **Overs strip and ball-by-ball feed:** each ball, with a commentary line.
- **Predictions:** predict the runs bucket (0-5, 6-10 or 11+) for the next over. The over locks when its first ball is bowled. The right bucket scores 10 points and a neighbouring bucket scores 3.
- **Leaderboard:** live standings, with the top three highlighted.
- **Fan chat:** realtime chat with a rate limit and moderation.
- **Ask the match:** answers questions about the score, wickets, overs, run rate, fours, sixes, the last over, the top scorer and the prediction leader.
- **Voice Ask:** press **🎤 Speak**, ask a question out loud, and hear the answer. Needs a browser with speech recognition (Chrome or Edge), and microphone permission.
- **Offline scorecard (PWA):** a service worker keeps the app page and the last scoreboard, so the score still shows with no connection. The page shows "Offline" in the header. The app can be added to the home screen.
- **Innings summary:** when an innings ends, the Live tab shows three highlights. The facts come from the stored balls, and the AI words them. Any number the AI adds that isn't in the facts is rejected, and plain highlights are shown instead.
- **Run Chase:** a browser game. Time your swing as the ball reaches the bat.
- **Accounts:** sign up and log in. Fans and admins have different permissions.

## Run it on your computer

You need Node.js 22 or newer. This project was built on Node 24.

```bash
npm install
```

Create a file called `.env` in the project folder:

```
GROQ_API_KEY=your-groq-key
JWT_SECRET=any-long-random-text
ADMIN_EMAIL=you@example.com
ADMIN_PASSWORD=a-strong-password
```

Then start the server:

```bash
node index.js
```

Open http://localhost:3000. The simulator adds a ball every 3 seconds, starting when the server starts.

### Settings

| Name | Required | What it does |
|---|---|---|
| `GROQ_API_KEY` | For AI features | Lets commentary and chat moderation call Groq. Without it, commentary uses plain fallback lines and moderation uses the word list only. |
| `GROQ_MODEL` | No | Model for commentary. Defaults to `openai/gpt-oss-20b`. |
| `GROQ_MODERATION_MODEL` | No | Model for chat moderation. Defaults to `GROQ_MODEL`. Using a separate model avoids sharing one rate limit with commentary. |
| `JWT_SECRET` | Yes in production | Signs login tokens. Use a long random value. The default is for local development only. |
| `ADMIN_EMAIL`, `ADMIN_PASSWORD` | For the admin | Creates or promotes the admin account when the server starts. |
| `PORT` | No | Defaults to 3000. |
| `DB_FILE` | No | Database file. Defaults to `data.sqlite`. |

Never commit `.env` or `data.sqlite`. Both are listed in `.gitignore`.

## Tests

```bash
npm test
```

The tests start their own server on port 3200 with a separate database, then check:

- the health check and the response shape,
- signup, login and duplicate emails,
- the balls endpoint and the `since` replay,
- the WebSocket replay order,
- admin-only simulate,
- one prediction per fan per over, and the bucket check,
- the chat rate limit (5 messages per 10 seconds, then 429),
- chat moderation (422 for abuse),
- Ask the match answers.

## Fan-out check (50 clients)

With the server running:

```bash
npm run loadtest -- http://localhost:3000 50 30
```

This connects 50 WebSocket clients for 30 seconds and reports how long each ball takes to reach all of them. It passes if every ball reaches every client within one second. Point it at the live URL to test the deployed site:

```bash
npm run loadtest -- https://krikbuzz-live-3708.onrender.com 50 30
```

## How the main parts work

- **Balls:** each ball is saved with a sequence number (`seq`). Replays and live updates use the same numbering, so no ball is skipped or repeated.
- **Reconnects:** the browser remembers the last `seq` it saw and reconnects with `since=<seq>`. The server sends every missed ball in order before any live ball.
- **Scoring:** after each over's sixth legal ball, the server scores every prediction for that over.
- **Commentary:** the AI gets only the facts for each ball (innings, over, ball number and what happened). It can't see anything else. If the AI is busy or unavailable, a plain line is used instead, so the live feed never waits.
- **Ask the match:** answers come from fixed rules over the stored balls, not from the AI. Every number is read from the database, so none can be invented. Questions the data can't answer get a clear reply instead of a guess.

## AI guardrails

- **Commentary:** one request covers three balls. The prompt limits the AI to the facts it is given and forbids adding scores, names or numbers. Replies that don't match the expected format are discarded and replaced with the plain line.
- **Chat moderation:** the word list runs first. If a message passes it, the AI checks the message. If the AI can't answer, the message is held back with a 503 error instead of being posted unchecked.
- **Ask the match:** no AI at all, so it can't invent statistics.

## Known limits

- The top scorer is based on the batter recorded for each ball. The simulator makes up batter names for the demo team. Real match data would need real batter names.
- The demo match runs in the server's memory and its database. On Render's free plan, the database can reset when the service restarts or redeploys.
- The server runs as one process. See `ARCHITECTURE.md` for what this means at scale.

## Project layout

| File | What it does |
|---|---|
| `index.js` | Server, auth and the main routes |
| `db.js` | Database setup and tables |
| `simulator.js` | Creates a ball every 3 seconds |
| `realtime.js` | WebSocket: replay, then live balls, chat and commentary |
| `predictions.js` | Open over, predictions, scoring and leaderboard |
| `chat.js` | Chat, rate limit and moderation |
| `commentary.js` | AI commentary, batched, with fallback lines |
| `ask.js` | Ask the match answers |
| `scoreboard.js` | Current innings totals |
| `admin.js` | Admin account and the simulate endpoint |
| `public/index.html` | The whole web app |
| `test/api.test.js` | Contract and rule tests |
| `scripts/loadtest.js` | 50-client fan-out check |
| `ARCHITECTURE.md` | Design, trade-offs and scaling |

## API

| Method and path | Who | What it does |
|---|---|---|
| `GET /api/health` | Anyone | Returns `{ "status": "ok" }` |
| `POST /api/auth/signup` | Anyone | Creates a fan account. Returns `{ token, user }`. |
| `POST /api/auth/login` | Anyone | Returns `{ token, user }`. |
| `GET /api/matches` | Anyone | Lists matches |
| `GET /api/matches/:id/balls?since=<seq>` | Anyone | Balls after `seq`, in order (up to 500) |
| `GET /ws?matchId=<id>&since=<seq>` | Anyone | WebSocket. Sends missed balls, then live balls, chat and commentary. |
| `GET /api/matches/:id/scoreboard` | Anyone | Runs, wickets, overs, run rate |
| `GET /api/matches/:id/next-over` | Anyone | The over that is open for predictions |
| `POST /api/matches/:id/predictions` | Logged in | `{ innings, over, bucket }`. 201 when saved, 409 if locked or already predicted, 400 for a bad bucket. |
| `GET /api/matches/:id/leaderboard` | Anyone | Live standings |
| `GET /api/matches/:id/chat` | Anyone | Recent chat messages |
| `POST /api/matches/:id/chat` | Logged in | `{ text }`. 201 when posted, 429 when rate limited, 422 when blocked, 503 when moderation is unavailable. |
| `POST /api/matches/:id/ask` | Anyone | `{ question }`. Returns `{ answer }`. |
| `GET /api/matches/:id/innings/:n/summary` | Anyone | Summary of a finished innings, with three highlights and `source` (`ai` or `facts`). 404 until the innings has 120 balls. |
| `POST /api/matches/:id/simulate` | Admin only | Adds one ball now. Returns `{ ball }`. |

## Deploying on Render

1. Create a **Web Service** from this GitHub repository.
2. Build command: `npm install`. Start command: `node index.js`.
3. Set `NODE_VERSION` to `24`.
4. Add the settings from the table above in **Environment**. Set `JWT_SECRET` to a long random value.
5. To keep the free instance awake, point an uptime monitor at `/api/health` every 5 minutes.

Deploys reset the free instance's disk, so the demo match starts again from ball 1 after each deploy.

## Test logins

- **Fan:** sign up with any email and a password of 6+ characters.
- **Admin:** use the `ADMIN_EMAIL` and `ADMIN_PASSWORD` you set in `.env` or on Render. Never commit the password.

## Feature status

| Feature | Status |
|---|---|
| Auth and roles (M1) | Done |
| Live feed, scoreboard, replay (M2, M3) | Done, tested with 50 clients on the live link |
| Predictions and leaderboard (M4) | Done |
| Fan chat, rate limit, moderation (M5) | Done. Moderation uses a word list and an AI check. |
| AI commentary (M6a) | Partly. Balls are batched in threes, and fallback lines are used when the AI is rate limited. |
| Ask the match (M6b) | Done. Fixed rules over stored balls, so no AI-invented numbers. |
| Responsive UI and states (M7) | Done |
| Innings summary (G2) | Done |
| Offline scorecard (bonus) | Done |
| Voice Ask the match (bonus) | Done, in Chrome and Edge |
| Redis pub/sub (G1) | Not done |
| Push notifications (bonus) | Not done |

## AI usage log

- **Commentary:** Groq model `openai/gpt-oss-20b`. Prompt: one short line per ball, using only the facts given.
- **Chat moderation:** word list first, then Groq model `GROQ_MODERATION_MODEL`.
- **Innings summary:** Groq model, with a check that every number in the reply appears in the facts.
- **Ask the match:** no AI. Answers come from SQL queries over the stored balls.
- **AI tools used in building this project:** Claude helped write and debug the code. Every line was reviewed and tested by me.