const test = require('node:test');
const assert = require('node:assert');
const fs = require('fs'), os = require('os'), path = require('path');
const { createApp } = require('../server');

let clock = Date.parse('2026-12-19T07:00:00Z');
const dataFile = path.join(fs.mkdtempSync(path.join(os.tmpdir(), 'kc-')), 'db.json');
let app, server, base;
test.before(async () => { app = createApp({ dataFile, now: () => clock, tickMs: 50 }); server = app.listen(0); await new Promise(r => server.once('listening', r)); base = `http://127.0.0.1:${server.address().port}`; });
test.after(() => { app.locals.stop(); server.close(); });
const call = async (m, url, body) => { const r = await fetch(base + url, { method: m, headers: { 'Content-Type': 'application/json' }, body: body ? JSON.stringify(body) : undefined }); return { status: r.status, body: await r.json().catch(() => null) }; };
async function newGame(opts = {}) {
  const c = await call('POST', '/api/rooms', { name: 'Alice', color: 'white', minutes: 5, increment: 2, ...opts });
  const j = await call('POST', `/api/rooms/${c.body.roomId}/join`, { name: 'Bob' });
  return { id: c.body.roomId, w: c.body.token, b: j.body.token };
}

test('health and static files', async () => {
  assert.strictEqual((await call('GET', '/api/health')).body.status, 'ok');
  assert.match(await (await fetch(base + '/')).text(), /KNIGHTFALL/);
  for (const f of ['/chess.js', '/engine.js', '/board.js', '/app.js']) assert.strictEqual((await fetch(base + f)).status, 200);
});

test('room flow: create, lobby, join, legal moves only, turn order, checkmate archived with PGN', async () => {
  const c = await call('POST', '/api/rooms', { name: 'Alice', color: 'white', minutes: 5, increment: 2 });
  assert.strictEqual(c.status, 201); assert.strictEqual(c.body.color, 'white');
  assert.ok((await call('GET', '/api/lobby')).body.some(l => l.id === c.body.roomId));
  const id = c.body.roomId, w = c.body.token;
  assert.strictEqual((await call('POST', `/api/rooms/${id}/move`, { token: w, move: 'e2e4' })).status, 409, 'cannot move before an opponent joins');
  const j = await call('POST', `/api/rooms/${id}/join`, { name: 'Bob' }); const b = j.body.token; assert.strictEqual(j.body.color, 'black');
  assert.strictEqual((await call('POST', `/api/rooms/${id}/join`, { name: 'Eve' })).status, 409, 'room is full');
  assert.strictEqual((await call('POST', `/api/rooms/${id}/move`, { token: b, move: 'e7e5' })).status, 409, 'not your turn');
  assert.strictEqual((await call('POST', `/api/rooms/${id}/move`, { token: w, move: 'e2e5' })).status, 422, 'illegal');
  assert.strictEqual((await call('POST', `/api/rooms/${id}/move`, { token: 'nope', move: 'e2e4' })).status, 403);
  assert.strictEqual((await call('POST', `/api/rooms/${id}/move`, { token: w, move: 'Nf3' })).status, 400, 'UCI only');
  for (const [t, m] of [[w, 'f2f3'], [b, 'e7e5'], [w, 'g2g4']]) assert.strictEqual((await call('POST', `/api/rooms/${id}/move`, { token: t, move: m })).status, 200);
  const last = await call('POST', `/api/rooms/${id}/move`, { token: b, move: 'd8h4' });
  assert.strictEqual(last.body.san, 'Qh4#'); assert.strictEqual(last.body.room.status, 'finished'); assert.strictEqual(last.body.room.result, '0-1');
  const arc = await call('GET', `/api/games/${id}`); assert.strictEqual(arc.body.reason, 'checkmate'); assert.match(arc.body.pgn, /1\. f3 e5 2\. g4 Qh4# 0-1/);
  const pgn = await fetch(`${base}/api/games/${id}/pgn`); assert.match(pgn.headers.get('content-type'), /pgn/);
});

test('server clocks: time is charged, increments added, and a flag ends the game', async () => {
  const { id, w, b } = await newGame({ minutes: 1, increment: 2 });
  await call('POST', `/api/rooms/${id}/move`, { token: w, move: 'e2e4' }); // white's first move: clock starts
  clock += 10000; await call('POST', `/api/rooms/${id}/move`, { token: b, move: 'e7e5' });
  let r = (await call('GET', `/api/rooms/${id}`)).body; assert.strictEqual(r.clock.black, 60000 - 10000 + 2000); assert.strictEqual(r.clock.running, 'white');
  clock += 61000; await new Promise(res => setTimeout(res, 120));
  r = (await call('GET', `/api/rooms/${id}`)).body; assert.strictEqual(r.status, 'finished'); assert.strictEqual(r.result, '0-1'); assert.strictEqual(r.reason, 'timeout');
});

test('draw offers, resign and a rematch with colours swapped', async () => {
  const { id, w, b } = await newGame();
  await call('POST', `/api/rooms/${id}/draw`, { token: w, action: 'offer' });
  assert.strictEqual((await call('GET', `/api/rooms/${id}`)).body.drawOffer, 'white');
  assert.strictEqual((await call('POST', `/api/rooms/${id}/draw`, { token: w, action: 'accept' })).status, 409, 'cannot accept your own offer');
  await call('POST', `/api/rooms/${id}/draw`, { token: b, action: 'decline' });
  assert.strictEqual((await call('GET', `/api/rooms/${id}`)).body.drawOffer, null);
  await call('POST', `/api/rooms/${id}/draw`, { token: b, action: 'offer' });
  const acc = await call('POST', `/api/rooms/${id}/draw`, { token: w, action: 'accept' }); assert.strictEqual(acc.body.result, '1/2-1/2');
  const r1 = await call('POST', `/api/rooms/${id}/rematch`, { token: w }); assert.strictEqual(r1.body.waiting, true);
  const r2 = await call('POST', `/api/rooms/${id}/rematch`, { token: b }); assert.ok(r2.body.next); assert.strictEqual(r2.body.color, 'white');
  const nr = (await call('GET', `/api/rooms/${r2.body.next}?token=${r2.body.token}`)).body;
  assert.strictEqual(nr.white, 'Bob'); assert.strictEqual(nr.you, 'white'); assert.strictEqual(nr.status, 'playing');
  const res = await call('POST', `/api/rooms/${r2.body.next}/resign`, { token: r2.body.token }); assert.strictEqual(res.body.result, '0-1');
});

test('chat and live updates over Server-Sent Events', async () => {
  const { id, w, b } = await newGame();
  const ctrl = new AbortController(); const resp = await fetch(`${base}/api/rooms/${id}/events?token=${b}`, { signal: ctrl.signal });
  const reader = resp.body.getReader(); let buf = '';
  const waitFor = async pred => { for (let i = 0; i < 50; i++) { const { value } = await reader.read(); buf += new TextDecoder().decode(value); const states = buf.split('\n\n').filter(x => x.startsWith('event: state')).map(x => JSON.parse(x.split('data: ')[1])); const hit = states.find(pred); if (hit) return hit; } throw new Error('no event'); };
  assert.strictEqual((await waitFor(s => true)).you, 'black');
  await call('POST', `/api/rooms/${id}/move`, { token: w, move: 'd2d4' });
  assert.deepStrictEqual((await waitFor(s => s.moves.length === 1)).san, ['d4']);
  assert.strictEqual((await call('POST', `/api/rooms/${id}/chat`, { token: 'x', text: 'hi' })).status, 403);
  await call('POST', `/api/rooms/${id}/chat`, { token: w, text: 'good luck <3' });
  assert.strictEqual((await waitFor(s => s.chat.length === 1)).chat[0].from, 'Alice');
  ctrl.abort();
});

test('custom start position and validation', async () => {
  assert.strictEqual((await call('POST', '/api/rooms', { fen: 'garbage' })).status, 400);
  assert.strictEqual((await call('POST', '/api/rooms', { minutes: 999 })).status, 400);
  assert.strictEqual((await call('POST', '/api/rooms', { color: 'green' })).status, 400);
  const c = await call('POST', '/api/rooms', { fen: '4k3/8/8/8/8/8/4P3/4K3 w - - 0 1', color: 'black' }); assert.strictEqual(c.body.room.fen, '4k3/8/8/8/8/8/4P3/4K3 w - - 0 1');
  assert.strictEqual((await call('GET', '/api/rooms/zzzz')).status, 404);
});

test('puzzles: hidden solution, wrong move, scripted reply, solved stats', async () => {
  const list = (await call('GET', '/api/puzzles')).body; assert.ok(list.length >= 10); assert.ok(!('moves' in list[0]));
  assert.ok((await call('GET', '/api/puzzles/daily')).body.id);
  const wrong = await call('POST', '/api/puzzles/back-rank/check', { moves: ['a1a7'] }); assert.strictEqual(wrong.body.correct, false);
  const right = await call('POST', '/api/puzzles/back-rank/check', { moves: ['a1a8'] }); assert.strictEqual(right.body.solved, true);
  const step1 = await call('POST', '/api/puzzles/h-file/check', { moves: ['d1h5'] }); assert.strictEqual(step1.body.correct, true); assert.strictEqual(step1.body.reply, 'h8g7');
  const step2 = await call('POST', '/api/puzzles/h-file/check', { moves: ['d1h5', 'h8g7', 'h5h7'] }); assert.strictEqual(step2.body.solved, true);
  // the defence is chosen by the server when the stored reply is open
  const d1 = await call('POST', '/api/puzzles/dark-squares/check', { moves: ['c1a3'] }); assert.ok(d1.body.reply);
  assert.strictEqual((await call('POST', '/api/puzzles/back-rank/check', { moves: ['zz'] })).status, 400);
  const st = (await call('GET', '/api/puzzles')).body.find(p => p.id === 'back-rank'); assert.strictEqual(st.solved, 1); assert.strictEqual(st.attempts, 2);
  assert.ok((await call('GET', '/api/stats')).body.puzzlesSolved >= 2);
});

test('data persists across restarts', async () => {
  app.locals.flush();
  const app2 = createApp({ dataFile, now: () => clock }); app2.locals.stop();
  assert.ok(app2.locals.db.archive.length >= 3); assert.ok(Object.keys(app2.locals.db.rooms).length >= 5);
});
