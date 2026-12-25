const WebSocket = require('ws');

const since = process.argv[2] || 0;
const ws = new WebSocket(`ws://localhost:3000/ws?matchId=demo&since=${since}`);

ws.on('open', () => console.log(`Connected. Asking for balls after ${since}`));

ws.on('message', (data) => {
  const msg = JSON.parse(data);
  const time = new Date().toLocaleTimeString();
  if (msg.type === 'chat') {
    console.log(`${time}  CHAT  ${msg.name}: ${msg.text}`);
  } else {
    console.log(
      `${time}  seq ${msg.seq}  over ${msg.over_no}.${msg.ball_in_over}  runs ${msg.runs}${msg.is_wicket ? '  WICKET' : ''}`
    );
  }
});

ws.on('close', (code, reason) => console.log(`Closed: ${code} ${reason}`));
ws.on('error', (err) => console.log('Error:', err.message));