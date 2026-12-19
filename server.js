const express = require('express');
const path = require('path');
const crypto = require('crypto');
const { Game } = require('./public/chess');
const PUZZLES = require('./src/puzzles');
const { createStore } = require('./src/store');

class HttpError extends Error { constructor(s, m) { super(m); this.status = s; } }
const bad = m => { throw new HttpError(400, m); };
const rid = (n = 6) => crypto.randomBytes(n).toString('base64url');
const safeEq = (a, b) => typeof a === 'string' && typeof b === 'string' && a.length === b.length && crypto.timingSafeEqual(Buffer.from(a), Buffer.from(b));
const cleanName = (s, def) => (String(s || '').trim().replace(/\s+/g, ' ').slice(0, 24)) || def;
const UCI = /^[a-h][1-8][a-h][1-8][qrbn]?$/;

function createApp({ dataFile, now = () => Date.now(), tickMs = 500 } = {}) {
  const store = createStore(dataFile, () => ({ rooms: {}, archive: [], puzzleStats: {}, totals: { games: 0, moves: 0, puzzlesSolved: 0 } }));
  const db = store.data, streams = new Map(); // roomId -> Set(res)
  const app = express();
  app.disable('x-powered-by');
  app.use(express.json({ limit: '200kb' }));
  app.use(express.static(path.join(__dirname, 'public')));

  // ---------- helpers ----------
  const gameOf = room => { const g = new Game(room.startFen); for (const m of room.moves) g.move(m); return g; };
  function clockView(room) {
    const c = { white: room.clock.white, black: room.clock.black, running: null };
    if (room.status === 'playing' && room.moves.length >= 1 && room.tc.base) {
      const side = room.moves.length % 2 === 0 ? 'white' : 'black'; c[side] = Math.max(0, c[side] - (now() - room.clock.since)); c.running = side;
    }
    return c;
  }
  function view(room, seat) {
    const g = gameOf(room), st = g.status();
    return {
      id: room.id, status: room.status, result: room.result, reason: room.reason, white: room.white.name, black: room.black.name,
      waitingFor: !room.white.token ? 'white' : !room.black.token ? 'black' : null,
      timeControl: room.tc, clock: clockView(room), fen: g.fen(), startFen: room.startFen, moves: room.moves, san: g.sanHistory(),
      turn: g.turn === 'w' ? 'white' : 'black', check: !st.over && st.check, drawOffer: room.drawOffer, rematch: room.rematch, next: room.next || null,
      chat: room.chat.slice(-50), spectators: (streams.get(room.id) || new Set()).size, you: seat || 'spectator', createdAt: room.createdAt,
    };
  }
  function broadcast(room) { const set = streams.get(room.id); if (!set) return; for (const res of set) res.write(`event: state\ndata: ${JSON.stringify(view(room, res.seat))}\n\n`); }
  function seatOf(room, token) { if (safeEq(token, room.white.token)) return 'white'; if (safeEq(token, room.black.token)) return 'black'; return null; }
  function room404(id) { const r = db.rooms[id]; if (!r) throw new HttpError(404, 'room not found'); return r; }
  function finish(room, result, reason) {
    if (room.status === 'finished') return;
    room.status = 'finished'; room.result = result; room.reason = reason; room.drawOffer = null; room.finishedAt = new Date(now()).toISOString();
    const g = gameOf(room);
    const pgn = g.pgn({ Event: 'Knightfall online', White: room.white.name, Black: room.black.name, Result: result, Termination: reason, TimeControl: room.tc.base ? `${room.tc.base / 1000}+${room.tc.inc / 1000}` : '-' }).replace(/\n\n(.*)$/s, (m, body) => '\n\n' + body.replace(/(\*|1-0|0-1|1\/2-1\/2)$/, result));
    db.archive.unshift({ id: room.id, white: room.white.name, black: room.black.name, result, reason, moves: room.moves.length, tc: room.tc, finishedAt: room.finishedAt, pgn });
    if (db.archive.length > 500) db.archive.length = 500;
    db.totals.games++;
  }
  // ends games whose clock has run out
  function checkFlag(room) {
    if (room.status !== 'playing' || !room.tc.base) return false;
    const c = clockView(room); if (!c.running || c[c.running] > 0) return false;
    const g = gameOf(room), loser = c.running, winner = loser === 'white' ? 'b' : 'w';
    // a flag only wins if the other side could still mate
    const canMate = (() => { const t = new Game(g.fen()); for (let s = 0; s < 128; s++) { if (s & 0x88) continue; const p = t.b[s]; if (p && (p === p.toUpperCase() ? 'w' : 'b') !== winner && p.toLowerCase() !== 'k') t.b[s] = null; } return !t.isInsufficient(); })();
    room.clock[loser] = 0;
    finish(room, canMate ? (loser === 'white' ? '0-1' : '1-0') : '1/2-1/2', canMate ? 'timeout' : 'timeout vs insufficient material');
    return true;
  }
  const timer = setInterval(() => { for (const r of Object.values(db.rooms)) if (checkFlag(r)) { broadcast(r); store.save(); } }, tickMs);
  timer.unref?.();
  function newRoom({ tc, white, black, startFen }) {
    const id = rid(5);
    const room = { id, tc, startFen, moves: [], status: 'waiting', result: null, reason: null, white, black, clock: { white: tc.base, black: tc.base, since: 0 }, drawOffer: null, rematch: [], chat: [], createdAt: new Date(now()).toISOString() };
    db.rooms[id] = room; return room;
  }
  function cleanup() {
    const cutoff = now() - 24 * 3600e3;
    for (const [id, r] of Object.entries(db.rooms)) if (Date.parse(r.createdAt) < cutoff && (r.status !== 'playing')) delete db.rooms[id];
  }

  // ---------- API ----------
  app.get('/api/health', (req, res) => res.json({ status: 'ok', service: 'knightfall-chess', rooms: Object.keys(db.rooms).length }));
  app.get('/api/stats', (req, res) => res.json({ ...db.totals, activeRooms: Object.values(db.rooms).filter(r => r.status === 'playing').length, openRooms: Object.values(db.rooms).filter(r => r.status === 'waiting' && r.public).length }));

  app.post('/api/rooms', (req, res) => {
    cleanup();
    if (Object.keys(db.rooms).length > 5000) throw new HttpError(503, 'too many rooms');
    const { name, color = 'random', minutes = 5, increment = 3, public: isPublic = true, fen } = req.body || {};
    if (!['white', 'black', 'random'].includes(color)) bad('color must be white, black or random');
    const m = Number(minutes), inc = Number(increment);
    if (!(m >= 0 && m <= 180) || !(inc >= 0 && inc <= 60)) bad('invalid time control');
    let startFen = new Game().fen();
    if (fen) { try { const g = new Game(fen); if (g.status().over) bad('that position is already over'); startFen = g.fen(); } catch (e) { if (e instanceof HttpError) throw e; bad('invalid FEN'); } }
    const side = color === 'random' ? (crypto.randomInt(2) ? 'white' : 'black') : color, token = rid(18);
    const seats = { white: { name: 'Waiting…', token: null }, black: { name: 'Waiting…', token: null } };
    seats[side] = { name: cleanName(name, 'Anonymous'), token };
    const room = newRoom({ tc: { base: Math.round(m * 60000), inc: Math.round(inc * 1000) }, startFen, ...seats });
    room.public = !!isPublic;
    store.save();
    res.status(201).json({ roomId: room.id, token, color: side, room: view(room, side) });
  });
  app.get('/api/lobby', (req, res) => res.json(Object.values(db.rooms).filter(r => r.status === 'waiting' && r.public).sort((a, b) => b.createdAt.localeCompare(a.createdAt)).slice(0, 30).map(r => ({ id: r.id, host: r.white.token ? r.white.name : r.black.name, hostColor: r.white.token ? 'white' : 'black', timeControl: r.tc, createdAt: r.createdAt }))));
  app.get('/api/rooms/:id', (req, res) => { const r = room404(req.params.id); checkFlag(r); res.json(view(r, seatOf(r, req.query.token))); });
  app.post('/api/rooms/:id/join', (req, res) => {
    const r = room404(req.params.id);
    const existing = seatOf(r, req.body?.token); if (existing) return res.json({ token: req.body.token, color: existing, room: view(r, existing) });
    const free = !r.white.token ? 'white' : !r.black.token ? 'black' : null;
    if (!free || r.status !== 'waiting') throw new HttpError(409, 'room is full, you can watch as a spectator');
    const token = rid(18); r[free] = { name: cleanName(req.body?.name, 'Anonymous'), token };
    r.status = 'playing'; r.startedAt = new Date(now()).toISOString(); store.save(); broadcast(r);
    res.json({ token, color: free, room: view(r, free) });
  });
  const seatReq = req => { const r = room404(req.params.id); const seat = seatOf(r, req.body?.token); if (!seat) throw new HttpError(403, 'invalid player token'); return [r, seat]; };

  app.post('/api/rooms/:id/move', (req, res) => {
    const [r, seat] = seatReq(req);
    if (checkFlag(r)) { store.save(); broadcast(r); throw new HttpError(409, 'flag: your time ran out'); }
    if (r.status !== 'playing') throw new HttpError(409, 'game is not in progress');
    const g = gameOf(r); if ((g.turn === 'w' ? 'white' : 'black') !== seat) throw new HttpError(409, 'not your turn');
    const uci = String(req.body?.move || ''); if (!UCI.test(uci)) bad('move must be UCI, e.g. e2e4 or e7e8q');
    const m = g.move(uci); if (!m) throw new HttpError(422, 'illegal move');
    // clocks: the mover pays the time since the clock started, then gets the increment
    if (r.tc.base && r.moves.length >= 1) { r.clock[seat] = Math.max(0, r.clock[seat] - (now() - r.clock.since)) + r.tc.inc; }
    r.clock.since = now();
    const norm = m.from + m.to + (m.promotion || '');
    r.moves.push(norm); db.totals.moves++;
    if (r.drawOffer && r.drawOffer !== seat) r.drawOffer = null; // making a move declines a pending offer
    const st = g.status(); if (st.over) finish(r, st.result, st.reason);
    store.save(); broadcast(r);
    res.json({ ok: true, san: m.san, room: view(r, seat) });
  });
  app.post('/api/rooms/:id/resign', (req, res) => {
    const [r, seat] = seatReq(req); if (r.status !== 'playing') throw new HttpError(409, 'game is not in progress');
    finish(r, seat === 'white' ? '0-1' : '1-0', `${seat} resigned`); store.save(); broadcast(r); res.json(view(r, seat));
  });
  app.post('/api/rooms/:id/draw', (req, res) => {
    const [r, seat] = seatReq(req); if (r.status !== 'playing') throw new HttpError(409, 'game is not in progress');
    const action = req.body?.action;
    if (action === 'offer') { if (r.drawOffer && r.drawOffer !== seat) finish(r, '1/2-1/2', 'draw agreed'); else r.drawOffer = seat; }
    else if (action === 'accept') { if (!r.drawOffer || r.drawOffer === seat) throw new HttpError(409, 'no draw offer to accept'); finish(r, '1/2-1/2', 'draw agreed'); }
    else if (action === 'decline') { if (r.drawOffer && r.drawOffer !== seat) r.drawOffer = null; }
    else bad('action must be offer, accept or decline');
    store.save(); broadcast(r); res.json(view(r, seat));
  });
  app.post('/api/rooms/:id/rematch', (req, res) => {
    const [r, seat] = seatReq(req); if (r.status !== 'finished') throw new HttpError(409, 'game is not over');
    if (r.next) return res.json({ next: r.next, token: r.nextTokens?.[seat], color: r.nextColors?.[seat] });
    if (!r.rematch.includes(seat)) r.rematch.push(seat);
    if (r.rematch.length === 2) {
      // colours swap in the rematch
      const tw = rid(18), tb = rid(18);
      const nr = newRoom({ tc: r.tc, startFen: r.startFen, white: { name: r.black.name, token: tw }, black: { name: r.white.name, token: tb } });
      nr.status = 'playing'; nr.startedAt = new Date(now()).toISOString();
      r.next = nr.id; r.nextTokens = { black: tw, white: tb }; r.nextColors = { black: 'white', white: 'black' };
    }
    store.save(); broadcast(r);
    res.json({ next: r.next || null, token: r.nextTokens?.[seat], color: r.nextColors?.[seat], waiting: !r.next });
  });
  app.post('/api/rooms/:id/chat', (req, res) => {
    const r = room404(req.params.id); const seat = seatOf(r, req.body?.token); if (!seat) throw new HttpError(403, 'only players can chat');
    const text = String(req.body?.text || '').trim().slice(0, 200); if (!text) bad('empty message');
    r.chat.push({ from: r[seat].name, seat, text, at: new Date(now()).toISOString() }); if (r.chat.length > 200) r.chat.shift();
    store.save(); broadcast(r); res.status(201).json({ ok: true });
  });
  app.get('/api/rooms/:id/events', (req, res) => {
    const r = room404(req.params.id);
    res.writeHead(200, { 'Content-Type': 'text/event-stream', 'Cache-Control': 'no-cache', Connection: 'keep-alive', 'X-Accel-Buffering': 'no' });
    res.seat = seatOf(r, req.query.token);
    const set = streams.get(r.id) || new Set(); streams.set(r.id, set); set.add(res);
    res.write(`event: state\ndata: ${JSON.stringify(view(r, res.seat))}\n\n`); broadcast(r);
    const ping = setInterval(() => res.write(': ping\n\n'), 20000);
    req.on('close', () => { clearInterval(ping); set.delete(res); if (!set.size) streams.delete(r.id); else broadcast(r); });
  });

  // ---------- archive ----------
  app.get('/api/games', (req, res) => res.json(db.archive.slice(0, Math.min(100, Number(req.query.limit) || 30)).map(({ pgn, ...x }) => x)));
  app.get('/api/games/:id', (req, res) => { const a = db.archive.find(x => x.id === req.params.id); if (!a) throw new HttpError(404, 'game not found'); res.json(a); });
  app.get('/api/games/:id/pgn', (req, res) => { const a = db.archive.find(x => x.id === req.params.id); if (!a) throw new HttpError(404, 'game not found'); res.type('application/x-chess-pgn').attachment(`knightfall-${a.id}.pgn`).send(a.pgn); });

  // ---------- puzzles ----------
  const pview = p => ({ id: p.id, title: p.title, theme: p.theme, rating: p.rating, fen: p.fen, length: Math.ceil(p.moves.length / 2), solved: db.puzzleStats[p.id]?.solved || 0, attempts: db.puzzleStats[p.id]?.attempts || 0 });
  app.get('/api/puzzles', (req, res) => res.json(PUZZLES.map(pview)));
  app.get('/api/puzzles/daily', (req, res) => { const day = Math.floor(now() / 86400e3); res.json(pview(PUZZLES[day % PUZZLES.length])); });
  // Check the solver's moves so far. Returns the opponent's scripted reply when the line continues.
  app.post('/api/puzzles/:id/check', (req, res) => {
    const p = PUZZLES.find(x => x.id === req.params.id); if (!p) throw new HttpError(404, 'puzzle not found');
    const moves = req.body?.moves; if (!Array.isArray(moves) || !moves.length || moves.length > p.moves.length || !moves.every(m => UCI.test(m))) bad('moves must be a list of UCI moves');
    const g = new Game(p.fen); const stats = db.puzzleStats[p.id] ||= { solved: 0, attempts: 0 };
    for (let i = 0; i < moves.length; i++) {
      const m = g.move(moves[i]); if (!m) bad('illegal move');
      const solverMove = i % 2 === 0, last = i === p.moves.length - 1;
      const expected = p.moves[i];
      const ok = !solverMove ? true : last ? g.isCheckmate() : (moves[i] === expected || (expected === null));
      if (!ok) { if (i === moves.length - 1) { stats.attempts++; store.save(); } return res.json({ correct: false, solved: false, hint: i === 0 ? 'Look for a forcing move: a check, a capture or a threat.' : 'Not the best follow-up.' }); }
    }
    const done = moves.length === p.moves.length || g.isCheckmate();
    if (done) { stats.solved++; stats.attempts++; db.totals.puzzlesSolved++; store.save(); return res.json({ correct: true, solved: true, fen: g.fen() }); }
    // scripted opponent reply (or the engine-chosen defence when the stored reply is null)
    let reply = p.moves[moves.length];
    if (!reply) { const legal = g.moves({ verbose: true }); reply = legal[0].from + legal[0].to + (legal[0].promotion || ''); }
    const rm = g.move(reply);
    res.json({ correct: true, solved: false, reply, replySan: rm.san, fen: g.fen() });
  });

  app.use('/api', (req, res) => res.status(404).json({ error: 'not found' }));
  app.use((err, req, res, next) => {
    if (err.type === 'entity.parse.failed') return res.status(400).json({ error: 'invalid JSON' });
    if (!err.status) console.error(err);
    res.status(err.status || 500).json({ error: err.status ? err.message : 'internal error' });
  });
  app.locals.db = db; app.locals.flush = () => store.flush(); app.locals.stop = () => clearInterval(timer);
  return app;
}

if (require.main === module) {
  const PORT = process.env.PORT || 3000;
  createApp({ dataFile: process.env.DATA_FILE || path.join(__dirname, 'data', 'db.json') }).listen(PORT, () => console.log(`Knightfall Chess running at http://localhost:${PORT}`));
}
module.exports = { createApp };
