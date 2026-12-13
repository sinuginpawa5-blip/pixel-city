const http = require('http');
const fs = require('fs');
const path = require('path');
const { WebSocketServer } = require('ws');

const PORT = process.env.PORT || 3000;
const TILE = 40, MAP_W = 100, MAP_H = 100;

const server = http.createServer((req, res) => {
  let p = req.url === '/' ? '/index.html' : req.url;
  p = path.join(__dirname, 'public', p.split('?')[0]);
  fs.readFile(p, (err, data) => {
    if (err) { res.writeHead(404); res.end('Not found'); return; }
    const ext = path.extname(p);
    const mime = { '.html':'text/html; charset=utf-8', '.js':'text/javascript', '.css':'text/css' }[ext] || 'text/plain';
    res.writeHead(200, { 'Content-Type': mime });
    res.end(data);
  });
});

const wss = new WebSocketServer({ server });
const players = new Map();

function randRoad() {
  for (let i = 0; i < 200; i++) {
    const tx = Math.floor(Math.random() * MAP_W);
    const ty = Math.floor(Math.random() * MAP_H);
    const bx = tx % 10, by = ty % 10;
    if (bx < 2 || by < 2) return { x: tx * TILE + TILE/2, y: ty * TILE + TILE/2 };
  }
  return { x: 20, y: 20 };
}

const cars = [];
const carColors = ['#ff8800','#ff44aa','#22ddff','#ffee22','#88ff44'];
for (let i = 0; i < 25; i++) {
  const pos = randRoad();
  cars.push({ id: i + 1, x: pos.x, y: pos.y, color: carColors[i % carColors.length], occupied: false });
}

function broadcast(data, except) {
  const msg = JSON.stringify(data);
  for (const c of wss.clients) {
    if (c.readyState === 1 && c.playerId !== except) c.send(msg);
  }
}

wss.on('connection', (ws) => {
  const id = Math.random().toString(36).slice(2, 9);
  ws.playerId = id;

  ws.on('message', (raw) => {
    let m; try { m = JSON.parse(raw); } catch { return; }

    if (m.type === 'join') {
      const spawn = randRoad();
      players.set(id, { 
        id, name: m.name || 'Anon', color: m.color || '#0f0', 
        x: spawn.x, y: spawn.y, inCar: false, carId: 0, 
        hp: 100, kills: 0, deaths: 0 
      });
      ws.send(JSON.stringify({ type:'init', id, cars, players: Array.from(players.values()) }));
      broadcast({ type:'playerJoin', player: players.get(id) }, id);
    } else if (m.type === 'state') {
      const p = players.get(id); if (!p) return;
      p.x = m.x; p.y = m.y; p.inCar = m.inCar; p.carId = m.carId;
    } else if (m.type === 'shoot') {
      broadcast({ type:'shoot', id, x: m.x, y: m.y, dx: m.dx, dy: m.dy }, id);
    } else if (m.type === 'carUpdate') {
      const car = cars.find(c => c.id === m.carId);
      if (car) { car.x = m.x; car.y = m.y; car.occupied = m.occupied; }
    } else if (m.type === 'hit') {
      const victim = players.get(m.victim);
      const attacker = players.get(id);
      if (victim && attacker && victim.hp > 0) {
        victim.hp -= 25; // 4 выстрела = смерть
        if (victim.hp <= 0) {
          victim.hp = 100;
          victim.deaths++;
          attacker.kills++;
          const spawn = randRoad();
          victim.x = spawn.x;
          victim.y = spawn.y;
          broadcast({ type:'respawn', id: victim.id, x: victim.x, y: victim.y });
        }
        broadcast({ type:'syncStats', id: victim.id, hp: victim.hp, kills: victim.kills, deaths: victim.deaths });
      }
    }
  });

  ws.on('close', () => {
    players.delete(id);
    broadcast({ type:'playerLeave', id });
  });
});

setInterval(() => {
  broadcast({ type:'snapshot', players: Array.from(players.values()), cars });
}, 50);

server.listen(PORT, () => console.log('Listening on', PORT));
