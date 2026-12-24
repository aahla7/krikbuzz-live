const WebSocket = require('ws');

const since = process.argv[2] || 0;
const ws = new WebSocket(`ws://localhost:3000/ws?matchId=demo&since=${since}`);

ws.on('open', () => console.log(`Connected. Asking for balls after ${since}`));

ws.on('message', (data) => {
  const ball = JSON.parse(data);
  const time = new Date().toLocaleTimeString();
  console.log(
    `${time}  seq ${ball.seq}  over ${ball.over_no}.${ball.ball_in_over}  runs ${ball.runs}${ball.is_wicket ? '  WICKET' : ''}`
  );
});

ws.on('close', (code, reason) => console.log(`Closed: ${code} ${reason}`));
ws.on('error', (err) => console.log('Error:', err.message));