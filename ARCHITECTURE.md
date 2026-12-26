# Architecture

## Overview

```
          Browser (public/index.html)
          ├── REST calls: auth, scoreboard, predictions, chat, ask
          └── WebSocket /ws: balls, chat, commentary
                     │
┌────────────────────▼─────────────────────────────────────────┐
│ One Node.js process (index.js)                               │
│                                                              │
│  Simulator ──► saves ball ──► ballEvents (in-memory emitter) │
│                                 │                            │
│        ┌────────────────────────┼──────────────────────┐     │
│        ▼                        ▼                      ▼     │
│  WebSocket fan-out      Predictions (score      Commentary   │
│  (realtime.js)          each over at ball 6)    (batches of 3)│
│        │                                              │      │
│  Chat (rate limit,                         Groq API ◄─┘      │
│  moderation) ──► Groq   Ask the match (rules over balls)     │
│                                                              │
│  SQLite file: users, matches, balls, predictions, chat       │
└──────────────────────────────────────────────────────────────┘
```

Everything runs in one process: the HTTP server, the WebSocket server, the simulator and the AI calls. This keeps the demo simple, and it is also the main limit on scale (see below).

## Data model

| Table | Key columns | Notes |
|---|---|---|
| `users` | `id`, `email` (unique), `password_hash`, `name`, `role` | `role` is `fan` or `admin`. bcrypt hashes only. |
| `matches` | `id`, `title`, `status` | The demo match has id `demo`. |
| `balls` | `id`, `match_id`, `seq`, `innings`, `over_no`, `ball_in_over`, `runs`, `is_wicket`, `batter`, `commentary` | `UNIQUE (match_id, seq)`. `seq` is the replay cursor. |
| `predictions` | `match_id`, `user_id`, `innings`, `over_no`, `bucket`, `points` | `UNIQUE (match_id, user_id, innings, over_no)` stops double predictions. `points` is empty until the over is scored. |
| `chat_messages` | `id`, `match_id`, `user_id`, `text`, `created_at` | Newest first when read. |

Why these choices:

- **`seq` on every ball.** A client only needs one number to say "I have everything up to here". Replay is a single query on `seq > since`.
- **The database is the source of truth.** Scores are calculated from `balls` on request, so a restart loses nothing except the in-memory rate limit and the simulator's batter position.
- **Scoring on the sixth ball.** Predictions are scored once per over, when the over's sixth legal ball is saved. This keeps scoring off the request path.

## How a ball flows

1. The simulator creates the next ball. It works out `innings`, `over_no` and `ball_in_over` from `seq`, then saves the ball with the batter on strike.
2. The ball is announced on `ballEvents`.
3. Listeners react on their own:
   - **WebSocket fan-out** sends the ball to every connected fan of that match.
   - **Predictions** score the over if this was its sixth legal ball.
   - **Commentary** adds the ball to a batch of three and makes one AI request per batch.
4. The browser shows the ball, updates the overs strip, and asks the REST endpoints for fresh totals.

The simulator never waits on the AI. Commentary is added later, and each commentary line arrives as its own WebSocket message.

## Reconnects and replay (M3)

- The browser remembers the highest `seq` it has shown.
- When the connection drops, it reconnects with `since=<seq>`, backing off from 1 second to 10 seconds.
- The server first sends every ball with `seq > since`, in order, then starts live forwarding. Replay runs synchronously in the same tick, so no live ball can slip in between the replay and the live feed.
- The browser ignores any ball whose `seq` it has already shown, so duplicates are harmless.

## Predictions (M4)

- **Which over is open:** calculated from the highest `seq`. If the last ball ended an over, the next over opens. Otherwise the over after the current one is open.
- **Locking:** once the first ball of an over is saved, that over is no longer open, so a prediction for it returns 409.
- **One per fan per over:** a database constraint, not just a check in code.
- **Scoring:** the right bucket scores 10, a neighbouring bucket scores 3, and anything else scores 0.

## Chat (M5)

- **Rate limit:** 5 messages per 10 seconds per user, kept in memory. Over the limit returns 429.
- **Moderation, in order:**
  1. A word and phrase list. A match returns 422 straight away, and the AI is not called.
  2. The AI classifies the message as `ABUSIVE` or `SAFE`. `ABUSIVE` returns 422.
  3. If the AI can't answer, the message is held back with 503 (fail closed). The trade-off: a Groq outage stops chat until it recovers. The alternative is to post messages that nobody has checked.
- **Separate moderation model:** `GROQ_MODERATION_MODEL` lets moderation use a different model from commentary, so the two don't compete for one rate limit.

## AI (M6)

**Commentary.** The AI sees only three facts per ball: the innings, the over and ball number, and what happened (a dot ball, a four, a six, a wicket, or the runs). It never sees the batter, the score or the match history. The prompt forbids adding names or numbers, and the reply must be a JSON array with one line per ball. If the reply is the wrong shape, or the request fails or is rate limited, the server uses a plain line such as `4.2: 1 run.` instead. Under a rate limit, the server also pauses AI requests for 30 seconds.

**Ask the match.** No AI is involved. Each answer is a fixed SQL query over the stored balls, and the reply quotes the result. This is how the rule "never invent a number" is kept: the AI never produces a number, so it cannot invent one. Questions outside the rules get a clear list of what the app can answer. Balls don't record team or bowler names, so questions about those are not answered.

**Top scorer.** Each ball records the striker. The top scorer is the batter with the most runs across the match, with ties broken by fewer balls faced.

## Innings summary (G2)

When an innings reaches 120 legal balls, the summary is built from the stored balls: the total, the boundaries, the top scorer for the innings and the best over. The summary is worked out on request, so nothing extra is stored.

The AI is asked to write three highlight sentences from those facts. Its reply is checked in code: every number in the three lines must also appear in the facts. If the AI fails, its reply is malformed, or it includes a number that isn't in the facts, the server uses plain highlights built directly from the facts. The response says which one was used (`source`). Successful AI replies are cached in memory, so each innings is worded once.

## Decisions and trade-offs

| Decision | Why | What it costs |
|---|---|---|
| SQLite with Node's built-in `node:sqlite` | No database server to run, no native build step | One writer, one machine. Postgres would be the next step. |
| Native WebSocket (`ws`), not Socket.IO | Smaller, and the protocol is simple | No automatic reconnect or rooms. The browser code handles reconnects. |
| One process | Easy to run and debug | All connections and the AI calls share one process. See the scaling section. |
| Render, not Vercel | Vercel's serverless functions can't keep WebSocket connections open or run the simulator timer | Free instances sleep, so an uptime monitor is needed. Disk resets on deploy. |
| Groq for AI | Fast, with a free tier | A shared rate limit. Commentary and moderation both depend on it. |
| Fail closed on moderation | Stops abuse getting through when the AI is down | Chat pauses during AI outages. |
| Rules for Ask the match | Numbers can't be invented | Only the questions the rules cover can be answered. |
| Single-page front end | No build step, easy to deploy | Less structure as the page grows. |

## Security notes

- Passwords are hashed with bcrypt. Login tokens are signed with `JWT_SECRET` and expire after 7 days.
- Roles are checked on the server. A token keeps the role it was issued with, so a change to a user's role only takes effect at their next login.
- **Set `JWT_SECRET` in production.** The code falls back to a development value if it's missing, and anyone who knows that value can forge tokens.
- The admin password was shared in chat during development, so it must be changed before the final submission.
- Secrets live in `.env` locally and in Render's environment settings. Neither is committed.

## What breaks first at 100,000 fans

Ordered by what I expect to fail first.

1. **Each ball makes every page ask for fresh totals.** After every ball, each open page calls three endpoints: the scoreboard, the next over and the leaderboard. At 100,000 fans, that's roughly 300,000 requests every 3 seconds. The scoreboard also adds up every ball in the innings each time it's called, so it gets slower as the innings goes on. The fix is to push the new totals inside the WebSocket message, or to keep a running totals row that is updated once per ball. Read-only endpoints can then go through a CDN or cache.

2. **Groq's rate limit.** Chat moderation makes one AI request per message, and commentary makes one per three balls. At this scale the rate limit is reached quickly. Once it is, chat stops (503 with fail closed) and commentary falls back to plain lines. Options are a paid tier, caching the classification of common messages, or moderating only messages that pass the word list (already done).

3. **One process holds every connection.** Each ball is turned into JSON once per connected fan, so 100,000 sockets means 100,000 identical `JSON.stringify` calls per ball. Socket memory also grows with the number of fans. The fix is to serialise each ball once and send the same string to every socket, then spread connections across several instances.

4. **The rate limit is per process.** With two or more instances, each one keeps its own counts, so a fan can exceed the limit by sending to different instances. Redis (goal G1) fixes this. The current build doesn't include Redis.

5. **Replay has no upper bound.** The REST endpoint returns at most 500 balls, but the WebSocket replay returns every missed ball in one burst. A fan who reconnects after a long gap receives a large message at once. The fix is to page the replay and resume it in chunks.

6. **SQLite.** Writes are light here (one ball every 3 seconds, plus chat and predictions), but reads for totals and standings scan the same file, and only one process can write at a time. Moving to Postgres removes both limits.

### Order of work if this were real

1. Serialise each ball once and push totals with it. This removes most of the per-ball request load.
2. Move the database to Postgres and keep totals in their own table.
3. Put Redis pub/sub behind the fan-out and the rate limit, and run several instances behind a load balancer.
4. Cache read-only endpoints at the edge.
5. Move the AI calls into a queue with its own quota, and show a clear "commentary paused" state to fans.

## Testing

- `npm test` runs contract and rule tests against a separate copy of the server and database.
- `npm run loadtest` connects 50 WebSocket clients and checks that every ball reaches all of them within one second. It has been run locally. The live check is on the deployed URL.
