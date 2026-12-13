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
    if (tx % 10 < 2 || ty % 10 < 2) return { x: tx * TILE + TILE/2, y: ty * TILE + TILE/2 };
  }
  return { x: 20, y: 20 };
}

const cars = [];
const carColors = ['#ff8800','#ff44aa','#22ddff','#ffee22','#88ff44','#ff2222','#ffffff'];
for (let i = 0; i < 30; i++) {
  const pos = randRoad();
  cars.push({ id: i + 1, x: pos.x, y: pos.y, color: carColors[i % carColors.length], occupied: false });
}

const loots = [];
for (let i = 0; i < 20; i++) {
  const pos = randRoad();
  loots.push({ id: i + 1, x: pos.x, y: pos.y });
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
        hp: 100, kills: 0, deaths: 0, money: 0,
        weapon: 'pistol' // pistol, shotgun
      });
      ws.send(JSON.stringify({ type:'init', id, cars, loots, players: Array.from(players.values()) }));
      broadcast({ type:'playerJoin', player: players.get(id) }, id);
    } 
    else if (m.type === 'state') {
      const p = players.get(id); if (!p) return;
      p.x = m.x; p.y = m.y; p.inCar = m.inCar; p.carId = m.carId; p.dir = m.dir;
    } 
    else if (m.type === 'shoot') {
      broadcast({ type:'shoot', id, x: m.x, y: m.y, dx: m.dx, dy: m.dy, weapon: m.weapon }, id);
    } 
    else if (m.type === 'carUpdate') {
      const car = cars.find(c => c.id === m.carId);
      if (car) { car.x = m.x; car.y = m.y; car.occupied = m.occupied; }
    } 
    else if (m.type === 'hit') {
      const victim = players.get(m.victim);
      const attacker = players.get(id);
      if (victim && attacker && victim.hp > 0) {
        const dmg = m.weapon === 'shotgun' ? 40 : 25;
        victim.hp -= dmg;
        if (victim.hp <= 0) {
          victim.hp = 100;
          victim.deaths++;
          attacker.kills++;
          attacker.money += 50; // Награда за убийство
          const spawn = randRoad();
          victim.x = spawn.x; victim.y = spawn.y; victim.inCar = false; victim.carId = 0;
          broadcast({ type:'respawn', id: victim.id, x: victim.x, y: victim.y });
          broadcast({ type:'chat', name: 'СИСТЕМА', text: `${attacker.name} убил ${victim.name}`, color: '#f00' });
        }
        broadcast({ type:'syncStats', id: victim.id, hp: victim.hp, kills: victim.kills, deaths: victim.deaths, money: victim.money });
      }
    } 
    else if (m.type === 'collect') {
      const p = players.get(id);
      const lootIndex = loots.findIndex(l => l.id === m.lootId);
      if (p && lootIndex !== -1) {
        if (Math.hypot(p.x - loots[lootIndex].x, p.y - loots[lootIndex].y) < 50) {
          p.money += 100;
          const pos = randRoad();
          loots[lootIndex].x = pos.x; loots[lootIndex].y = pos.y;
          broadcast({ type:'syncLoot', id: loots[lootIndex].id, x: pos.x, y: pos.y });
          broadcast({ type:'syncStats', id: p.id, hp: p.hp, kills: p.kills, deaths: p.deaths, money: p.money });
        }
      }
    }
    else if (m.type === 'buy') {
      const p = players.get(id);
      if (!p) return;
      if (m.item === 'heal' && p.money >= 50) {
        p.money -= 50; p.hp = 100;
      } else if (m.item === 'shotgun' && p.money >= 200 && p.weapon !== 'shotgun') {
        p.money -= 200; p.weapon = 'shotgun';
      }
      broadcast({ type:'syncStats', id: p.id, hp: p.hp, kills: p.kills, deaths: p.deaths, money: p.money });
      ws.send(JSON.stringify({ type:'weaponSync', weapon: p.weapon }));
    }
    else if (m.type === 'chat') {
      const p = players.get(id);
      if (p) broadcast({ type:'chat', name: p.name, text: m.text, color: p.color });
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
