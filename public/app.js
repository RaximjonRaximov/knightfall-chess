/* Knightfall Chess app: routing, game modes (engine, local, online, puzzle, analysis), clocks, sounds. */
(function () {
  const { Game } = window.Chess, $ = s => document.querySelector(s), $$ = s => [...document.querySelectorAll(s)];
  const esc = s => String(s ?? '').replace(/[&<>"]/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c]));
  const toast = m => { const t = $('#toast'); t.textContent = m; t.classList.add('show'); clearTimeout(t._h); t._h = setTimeout(() => t.classList.remove('show'), 2600); };
  const api = async (url, body) => { const r = await fetch(url, body ? { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) } : {}); const j = await r.json().catch(() => ({})); if (!r.ok) throw Object.assign(new Error(j.error || r.statusText), { status: r.status }); return j; };
  const LEVELS = [['Pawn', '~400'], ['Knight', '~800'], ['Bishop', '~1200'], ['Rook', '~1500'], ['Queen', '~1800'], ['Grandmaster', '~2000+']];
  const myName = () => ($('#name').value.trim() || localStorage.kfName || 'Anonymous');

  // ---------- sound ----------
  let actx = null, muted = localStorage.kfMute === '1';
  const tone = (f, d, type = 'sine', g = 0.2, w = 0) => { if (muted) return; actx ||= new (window.AudioContext || window.webkitAudioContext)(); const t = actx.currentTime + w, o = actx.createOscillator(), a = actx.createGain(); o.type = type; o.frequency.setValueAtTime(f, t); o.frequency.exponentialRampToValueAtTime(f * 0.6, t + d); a.gain.setValueAtTime(g, t); a.gain.exponentialRampToValueAtTime(0.0001, t + d); o.connect(a); a.connect(actx.destination); o.start(t); o.stop(t + d + 0.02); };
  const SND = { move: () => tone(420, 0.07, 'triangle', 0.25), capture: () => { tone(180, 0.12, 'square', 0.12); tone(320, 0.06, 'triangle', 0.2, 0.02); }, check: () => { tone(880, 0.1, 'sawtooth', 0.08); tone(660, 0.12, 'sawtooth', 0.08, 0.08); }, end: () => [523, 659, 784, 1046].forEach((f, i) => tone(f, 0.25, 'triangle', 0.15, i * 0.1)), wrong: () => tone(160, 0.25, 'sawtooth', 0.1), low: () => tone(1200, 0.05, 'square', 0.05) };
  const playSnd = (san, over) => { if (over) SND.end(); else if (/[+#]/.test(san)) SND.check(); else if (san.includes('x')) SND.capture(); else SND.move(); };
  $('#mute-btn').onclick = () => { muted = !muted; localStorage.kfMute = muted ? '1' : '0'; $('#mute-btn').textContent = muted ? '🔇' : '🔊'; };
  $('#mute-btn').textContent = muted ? '🔇' : '🔊';
  const THEMES = ['walnut', 'emerald', 'ocean', 'slate', 'rose'];
  const setTheme = t => { document.body.dataset.board = t; localStorage.kfTheme = t; };
  setTheme(localStorage.kfTheme || 'walnut');
  $('#theme-btn').onclick = () => setTheme(THEMES[(THEMES.indexOf(document.body.dataset.board) + 1) % THEMES.length]);

  // ---------- engine workers ----------
  function makeEngine() {
    let w = null, id = 0, pending = new Map();
    const spawn = () => { w = new Worker('/engine.js'); w.onmessage = e => { const p = pending.get(e.data.id); if (!p) return; if (e.data.info) p.onInfo && p.onInfo(e.data.info); else { pending.delete(e.data.id); p.res(e.data.result); } }; };
    return {
      think(fen, level, history = [], onInfo) { if (!w) spawn(); const i = ++id; return new Promise(res => { pending.set(i, { res, onInfo }); w.postMessage({ id: i, fen, level, history }); }); },
      stop() { if (w) { w.terminate(); w = null; } for (const p of pending.values()) p.res(null); pending.clear(); },
    };
  }
  const player = makeEngine(), analyst = makeEngine(), heroEngine = makeEngine();

  // ---------- state ----------
  let G = null; // current game session
  const board = window.Board.createBoard($('#board'), {
    canMove: color => G && canMove(color),
    legalTargets: sq => { if (!G || !atLive()) return []; return liveGame().moves({ verbose: true, square: sq }).map(m => m.to); },
    onMove: (from, to) => userMove(from, to),
  });
  const liveGame = () => G.game;
  const atLive = () => G.view === G.game.history.length;
  function canMove(color) {
    if (!atLive() || G.over || G.busy) return false;
    const turn = G.game.turn === 'w' ? 'white' : 'black'; if (color !== turn) return false;
    if (G.mode === 'local' || G.mode === 'analysis') return true;
    if (G.mode === 'ai' || G.mode === 'puzzle') return color === G.me;
    if (G.mode === 'online') return G.room && G.room.status === 'playing' && color === G.me;
    return false;
  }
  function newSession(mode, extra = {}) {
    player.stop(); analyst.stop(); stopSSE();
    G = { mode, game: new Game(extra.fen || undefined), view: 0, me: 'white', over: null, busy: false, uci: [], evalScore: null, ...extra };
    if (extra.fen) G.game = new Game(extra.fen);
    $('#share').classList.add('hidden'); $('#chat').classList.add('hidden'); $('#draw-offer').classList.add('hidden'); $('#banner').classList.add('hidden'); $('#engine-info').textContent = '';
    $('#evalbar').classList.toggle('off', !(mode === 'ai' || mode === 'analysis'));
  }

  // ---------- rendering ----------
  function positionAt(ply) { const g = new Game(G.game.startFen); for (let i = 0; i < ply; i++) g.move(G.uci[i]); return g; }
  function material(g) {
    const start = { p: 8, n: 2, b: 2, r: 2, q: 1 }, V = { p: 1, n: 3, b: 3, r: 5, q: 9 }, have = { w: { p: 0, n: 0, b: 0, r: 0, q: 0 }, b: { p: 0, n: 0, b: 0, r: 0, q: 0 } };
    for (const row of g.board()) for (const p of row) if (p && p.toLowerCase() !== 'k') have[p === p.toUpperCase() ? 'w' : 'b'][p.toLowerCase()]++;
    const capturedBy = c => { const o = c === 'w' ? 'b' : 'w'; let s = ''; for (const t of ['q', 'r', 'b', 'n', 'p']) s += window.Board.GLYPH[t].repeat(Math.max(0, start[t] - have[o][t])); return s; };
    const score = c => Object.entries(have[c]).reduce((a, [t, n]) => a + V[t] * n, 0);
    return { w: capturedBy('w'), b: capturedBy('b'), diff: score('w') - score('b') };
  }
  function render(animate = true) {
    const g = positionAt(G.view), last = G.view ? { from: G.uci[G.view - 1].slice(0, 2), to: G.uci[G.view - 1].slice(2, 4) } : null;
    let check = null; if (g.inCheck()) check = window.Chess.name(g.kings[g.turn]);
    board.set(g.board(), { last, check, animate });
    // move list
    const sans = G.game.sanHistory(), startBlack = G.game.startFen.split(' ')[1] === 'b', no0 = Number(G.game.startFen.split(' ')[5] || 1);
    let html = '', idx = 0; const cells = startBlack ? [null, ...sans] : sans;
    for (let i = 0; i < cells.length; i += 2) {
      html += `<div class="mrow"><span class="no">${no0 + i / 2}.</span>`;
      for (const k of [0, 1]) { const s = cells[i + k]; if (s === undefined) { html += '<span></span>'; continue; } if (s === null) { html += '<span class="m">…</span>'; continue; } idx = (startBlack ? i + k - 1 : i + k) + 1; html += `<span class="m ${idx === G.view ? 'cur' : ''}" data-ply="${idx}">${esc(s)}</span>`; }
      html += '</div>';
    }
    if (G.over) html += `<div class="result">${esc(G.over.result)} <span>${esc(G.over.reason)}</span></div>`;
    $('#moves').innerHTML = html || '<p class="muted small">No moves yet.</p>';
    const cur = $('#moves .cur'); if (cur) cur.scrollIntoView({ block: 'nearest' });
    // players & material
    const mat = material(g), bottom = board.orientation, top = bottom === 'white' ? 'black' : 'white';
    for (const [el, c] of [['#p-top', top], ['#p-bottom', bottom]]) {
      const k = c === 'white' ? 'w' : 'b', d = k === 'w' ? mat.diff : -mat.diff;
      $(el + ' .pname').innerHTML = `<i class="dotc ${k}"></i>${esc(names()[c])}`;
      $(el + ' .caps').textContent = mat[k] + (d > 0 ? ` +${d}` : '');
      $(el).classList.toggle('turn', !G.over && atLive() && (G.game.turn === 'w') === (c === 'white'));
    }
    $('#fen-out').value = g.fen(); $('#pgn-out').value = pgn();
    renderActions(); renderClocks();
  }
  function names() {
    if (G.mode === 'ai') { const ai = `🤖 ${LEVELS[G.level][0]} (${LEVELS[G.level][1]})`; return G.me === 'white' ? { white: myName(), black: ai } : { white: ai, black: myName() }; }
    if (G.mode === 'online' && G.room) return { white: G.room.white, black: G.room.black };
    if (G.mode === 'puzzle') return { white: G.me === 'white' ? 'You' : 'Puzzle', black: G.me === 'black' ? 'You' : 'Puzzle' };
    return { white: 'White', black: 'Black' };
  }
  function pgn() { const n = names(); return G.game.pgn({ White: n.white, Black: n.black, ...(G.over ? { Result: G.over.result } : {}) }); }
  function renderActions() {
    const a = $('#actions'); let h = '';
    if (G.mode === 'ai') h = G.over ? '<button class="btn primary" data-act="again">↻ New game</button>' : '<button class="btn" data-act="hint">💡 Hint</button><button class="btn" data-act="takeback">↶ Take back</button><button class="btn danger" data-act="resign">🏳 Resign</button>';
    else if (G.mode === 'local') h = '<button class="btn" data-act="takeback">↶ Undo</button><button class="btn" data-act="again">↻ New game</button>';
    else if (G.mode === 'online' && G.room) {
      if (G.room.status === 'playing' && G.me !== 'spectator') h = `<button class="btn" data-act="draw" ${G.room.drawOffer === G.me ? 'disabled' : ''}>${G.room.drawOffer === G.me ? 'Draw offered' : '½ Offer draw'}</button><button class="btn danger" data-act="resign">🏳 Resign</button>`;
      else if (G.room.status === 'finished' && G.me !== 'spectator') h = `<button class="btn primary" data-act="rematch" ${G.room.rematch.includes(G.me) ? 'disabled' : ''}>${G.room.rematch.includes(G.me) ? 'Waiting for opponent…' : G.room.rematch.length ? '↻ Accept rematch' : '↻ Rematch'}</button><a class="btn" href="/api/games/${G.room.id}/pgn">⬇ PGN</a>`;
      else if (G.me === 'spectator') h = '<span class="muted small">👁 Watching as a spectator</span>';
    } else if (G.mode === 'puzzle') h = '<button class="btn" data-act="retry">↻ Retry</button><button class="btn" data-act="nextpz">Next puzzle →</button>';
    else if (G.mode === 'analysis') h = '<button class="btn" data-act="takeback">↶ Undo</button><button class="btn" data-act="best">⚡ Play best move</button>';
    a.innerHTML = h;
  }
  $('#actions').onclick = e => { const b = e.target.closest('[data-act]'); if (b && !b.disabled) action(b.dataset.act); };
  $('#moves').onclick = e => { const m = e.target.closest('[data-ply]'); if (m) { G.view = Number(m.dataset.ply); render(); analyse(); } };
  $$('[data-navm]').forEach(b => b.onclick = () => nav(b.dataset.navm));
  function nav(k) { if (!G) return; const n = G.game.history.length; G.view = k === 'first' ? 0 : k === 'prev' ? Math.max(0, G.view - 1) : k === 'next' ? Math.min(n, G.view + 1) : n; render(); analyse(); }
  addEventListener('keydown', e => { if (!G || $('#view-game').classList.contains('hidden') || e.target.tagName === 'INPUT' || e.target.tagName === 'TEXTAREA') return; const k = { ArrowLeft: 'prev', ArrowRight: 'next', ArrowUp: 'first', ArrowDown: 'last' }[e.key]; if (k) { e.preventDefault(); nav(k); } if (e.key === 'f') $('#flip').click(); });
  $('#flip').onclick = () => { board.flip(); render(false); };
  $('#dl-pgn').onclick = () => { const b = new Blob([pgn()], { type: 'application/x-chess-pgn' }); const a = document.createElement('a'); a.href = URL.createObjectURL(b); a.download = 'knightfall.pgn'; a.click(); };

  function showBanner(title, sub) { const b = $('#banner'); b.innerHTML = `<b>${esc(title)}</b><span>${esc(sub || '')}</span>`; b.classList.remove('hidden'); setTimeout(() => b.classList.add('hidden'), 3500); }
  function setOver(result, reason) {
    G.over = { result, reason }; player.stop();
    const mine = G.me === 'white' ? '1-0' : '0-1';
    const title = result === '1/2-1/2' ? 'Draw' : (G.mode === 'ai' || G.mode === 'online') && G.me !== 'spectator' ? (result === mine ? 'You win! 🎉' : 'You lost') : result === '1-0' ? 'White wins' : 'Black wins';
    showBanner(title, reason); SND.end();
  }
  function checkStatus() { const st = G.game.status(); if (st.over) setOver(st.result, st.reason); return st.over; }

  // ---------- moves ----------
  async function userMove(from, to) {
    const g = G.game; const cands = g.moves({ verbose: true, square: from }).filter(m => m.to === to); if (!cands.length) return;
    let promo; if (cands[0].promotion) { promo = await board.pickPromotion($('#promo'), g.turn === 'w' ? 'white' : 'black'); if (!promo) return render(false); }
    const uci = from + to + (promo || '');
    if (G.mode === 'puzzle') return puzzleMove(uci);
    if (G.mode === 'online') return onlineMove(uci);
    applyMove(uci);
    if (G.mode === 'local' && $('#auto-flip').checked && !G.over) setTimeout(() => { board.setOrientation(G.game.turn === 'w' ? 'white' : 'black'); render(false); }, 450);
    if (G.mode === 'ai' && !G.over) aiMove();
    if (G.mode === 'analysis') analyse();
  }
  function applyMove(uci, sound = true) {
    // a move made while reviewing older positions in local/analysis mode drops the later moves
    if (!atLive()) { while (G.game.history.length > G.view) { G.game.undo(); G.uci.pop(); } }
    const m = G.game.move(uci); if (!m) return null;
    G.uci.push(m.from + m.to + (m.promotion || '')); G.view = G.uci.length;
    const over = G.mode !== 'online' && G.mode !== 'puzzle' && checkStatus();
    if (sound) playSnd(m.san, over && !G.over); render();
    return m;
  }
  async function aiMove() {
    G.busy = true; const session = G; $('#engine-info').textContent = '🤖 thinking…';
    const t0 = Date.now();
    const r = await player.think(G.game.fen(), G.level, G.game.positions.slice(0, -1), info => { if (session === G) { $('#engine-info').textContent = `🤖 depth ${info.depth} · ${info.nodes.toLocaleString()} nodes · ${(info.nodes / Math.max(1, info.ms)).toFixed(0)}k nps`; setEval(G.me === 'white' ? -info.score : info.score, null, true); } });
    if (session !== G || !r) return;
    const wait = Math.max(0, 350 - (Date.now() - t0)); await new Promise(res => setTimeout(res, wait)); if (session !== G) return;
    G.busy = false; applyMove(r.from + r.to + (r.promotion || ''));
    // r.score is from the engine's side; the bar shows white's view
    const whiteScore = G.me === 'white' ? -r.score : r.score; setEval(whiteScore, r.mate === null ? null : (G.me === 'white' ? -r.mate : r.mate));
    $('#engine-info').textContent = `🤖 ${r.san} · depth ${r.depth} · ${r.nodes.toLocaleString()} nodes in ${r.ms} ms`;
  }
  function setEval(cp, mate, white = false) {
    const fill = $('#eval-fill'), txt = $('#eval-txt');
    if (mate !== null && mate !== undefined) { fill.style.height = mate > 0 ? '100%' : '0%'; txt.textContent = 'M' + Math.abs(mate); return; }
    if (Math.abs(cp) > 90000) { fill.style.height = cp > 0 ? '100%' : '0%'; txt.textContent = 'M'; return; }
    const pct = 50 + 50 * (2 / (1 + Math.exp(-cp / 400)) - 1); fill.style.height = pct + '%'; txt.textContent = (cp > 0 ? '+' : '') + (cp / 100).toFixed(1);
  }
  async function analyse() {
    if (!G || G.mode !== 'analysis') return; analyst.stop(); const session = G, ply = G.view, g = positionAt(ply);
    if (g.status().over) { const st = g.status(); $('#engine-info').textContent = `${st.result} · ${st.reason}`; return; }
    const sign = g.turn === 'w' ? 1 : -1;
    const r = await analyst.think(g.fen(), 4, [], info => { if (session === G && G.view === ply) { setEval(sign * info.score); $('#engine-info').textContent = `⚙ depth ${info.depth} · best ${info.move} · ${info.nodes.toLocaleString()} nodes`; } });
    if (!r || session !== G || G.view !== ply) return;
    G.best = r; setEval(sign * r.score, r.mate === null ? null : sign * r.mate);
    $('#engine-info').textContent = `⚙ Best: ${r.san} · eval ${r.mate ? 'mate in ' + Math.abs(r.mate) : ((sign * r.score) / 100).toFixed(2)} · depth ${r.depth}`;
  }
  async function action(k) {
    if (k === 'again') { if (G.mode === 'ai') startAI(G.level, G.me); else startLocal(); }
    if (k === 'takeback') { if (G.busy) return; const n = G.mode === 'ai' ? (G.game.turn === (G.me === 'white' ? 'w' : 'b') ? 2 : 1) : 1; for (let i = 0; i < n && G.game.history.length; i++) { G.game.undo(); G.uci.pop(); } G.over = null; G.view = G.uci.length; render(); analyse(); }
    if (k === 'resign') { if (G.mode === 'online') { if (confirm('Resign this game?')) await api(`/api/rooms/${G.room.id}/resign`, { token: G.token }).catch(e => toast(e.message)); } else setOver(G.me === 'white' ? '0-1' : '1-0', 'resignation'); render(); }
    if (k === 'hint') { $('#engine-info').textContent = '💡 thinking…'; const r = await analyst.think(G.game.fen(), 3); if (r) { $('#engine-info').textContent = `💡 Try ${r.san}`; board.configure({}); document.querySelector(`.sq[data-sq="${r.from}"]`)?.classList.add('hint'); document.querySelector(`.sq[data-sq="${r.to}"]`)?.classList.add('hint'); } }
    if (k === 'best') { if (G.best && atLive()) { applyMove(G.best.from + G.best.to + (G.best.promotion || '')); analyse(); } }
    if (k === 'draw') await api(`/api/rooms/${G.room.id}/draw`, { token: G.token, action: 'offer' }).then(() => toast('Draw offered')).catch(e => toast(e.message));
    if (k === 'rematch') { const r = await api(`/api/rooms/${G.room.id}/rematch`, { token: G.token }).catch(e => toast(e.message)); if (r && r.next) goRematch(r); }
    if (k === 'retry') openPuzzle(G.puzzle.id);
    if (k === 'nextpz') { const i = PUZZLES.findIndex(p => p.id === G.puzzle.id); openPuzzle(PUZZLES[(i + 1) % PUZZLES.length].id); }
  }

  // ---------- engine & local games ----------
  function startAI(level, color) {
    if (color === 'random') color = Math.random() < 0.5 ? 'white' : 'black';
    newSession('ai', { level, me: color }); board.setOrientation(color); show('game');
    $('#g-title').textContent = `Vs ${LEVELS[level][0]}`; $('#g-sub').textContent = `Engine level ${level + 1}/6`; setEval(0);
    render(false); if (color === 'black') aiMove();
  }
  function startLocal() { newSession('local'); board.setOrientation('white'); show('game'); $('#g-title').textContent = 'Pass & Play'; $('#g-sub').textContent = 'Two players on one device'; render(false); }
  function startAnalysis(input) {
    newSession('analysis'); const txt = (input || '').trim();
    try {
      if (txt && /^\s*\[|\d+\.\s/.test(txt)) { const tmp = new Game().loadPgn(txt); G.game = new Game(tmp.startFen); for (const u of tmp.history) { const m = G.game.move({ from: window.Chess.name(u.m.from), to: window.Chess.name(u.m.to), promotion: u.m.promotion }); G.uci.push(m.from + m.to + (m.promotion || '')); } }
      else if (txt) G.game = new Game(txt);
    } catch (e) { toast('Could not read that: ' + e.message); return false; }
    G.view = G.uci.length; board.setOrientation('white'); show('game'); $('#g-title').textContent = 'Analysis'; $('#g-sub').textContent = 'Arrow keys move through the game'; render(false); analyse(); return true;
  }

  // ---------- online ----------
  let es = null, clockTimer = null;
  function stopSSE() { if (es) { es.close(); es = null; } }
  async function openRoom(id) {
    newSession('online', { room: null, me: 'spectator' }); show('game'); $('#g-title').textContent = 'Online game'; $('#g-sub').textContent = 'Connecting…'; render(false);
    let token = localStorage['kf-token-' + id];
    try {
      const r = await api(`/api/rooms/${id}` + (token ? `?token=${encodeURIComponent(token)}` : ''));
      if (r.you === 'spectator' && r.status === 'waiting') { const j = await api(`/api/rooms/${id}/join`, { name: myName(), token }); token = j.token; localStorage['kf-token-' + id] = token; }
    } catch (e) { toast(e.message); return go('#/'); }
    G.token = token;
    es = new EventSource(`/api/rooms/${id}/events` + (token ? `?token=${encodeURIComponent(token)}` : ''));
    es.addEventListener('state', e => onRoom(JSON.parse(e.data)));
  }
  function onRoom(r) {
    if (!G || G.mode !== 'online') return;
    const first = !G.room; const prevLen = G.uci.length; G.room = r; G.me = r.you; G.clockAt = Date.now();
    if (first) board.setOrientation(r.you === 'black' ? 'black' : 'white');
    // rebuild from the server's move list when it is not what we have locally
    if (r.moves.join() !== G.uci.join()) {
      const g = new Game(r.startFen); for (const u of r.moves) g.move(u); const wasLive = atLive();
      G.game = g; G.uci = r.moves.slice(); if (wasLive || first) G.view = G.uci.length;
      if (!first && r.moves.length > prevLen) { const s = g.sanHistory().slice(-1)[0]; playSnd(s, false); }
    }
    if (r.status === 'finished' && !G.over) { G.over = { result: r.result, reason: r.reason }; if (!first) setOver(r.result, r.reason); }
    if (r.next && G.room.rematch.length === 2 && G.me !== 'spectator') { api(`/api/rooms/${r.id}/rematch`, { token: G.token }).then(goRematch).catch(() => {}); }
    $('#g-title').textContent = `${r.white} vs ${r.black}`;
    const tc = r.timeControl.base ? `${r.timeControl.base / 60000}+${r.timeControl.inc / 1000}` : 'unlimited';
    $('#g-sub').textContent = `${tc} · ${r.status === 'waiting' ? 'waiting for opponent' : r.status} · 👁 ${r.spectators}`;
    $('#share').classList.toggle('hidden', r.status !== 'waiting'); $('#share-url').value = location.origin + '/#/room/' + r.id;
    $('#chat').classList.toggle('hidden', r.you === 'spectator' && !r.chat.length);
    $('#chat-log').innerHTML = r.chat.map(c => `<div><b class="${c.seat}">${esc(c.from)}:</b> ${esc(c.text)}</div>`).join(''); $('#chat-log').scrollTop = 1e9;
    $('#draw-offer').classList.toggle('hidden', !(r.drawOffer && r.drawOffer !== r.you && r.you !== 'spectator' && r.status === 'playing'));
    render();
  }
  function goRematch(r) { if (!r.next) return; localStorage['kf-token-' + r.next] = r.token; go('#/room/' + r.next); }
  async function onlineMove(uci) {
    // optimistic: show the move right away; the server's state overrides it
    const m = applyMove(uci); if (!m) return;
    try { await api(`/api/rooms/${G.room.id}/move`, { token: G.token, move: uci }); } catch (e) { toast(e.message); SND.wrong(); G.game.undo(); G.uci.pop(); G.view = G.uci.length; render(); }
  }
  $('#copy-link').onclick = () => { navigator.clipboard?.writeText($('#share-url').value); toast('Link copied'); };
  $('#draw-accept').onclick = () => api(`/api/rooms/${G.room.id}/draw`, { token: G.token, action: 'accept' }).catch(e => toast(e.message));
  $('#draw-decline').onclick = () => api(`/api/rooms/${G.room.id}/draw`, { token: G.token, action: 'decline' }).catch(e => toast(e.message));
  $('#chat-form').onsubmit = e => { e.preventDefault(); const t = $('#chat-in').value.trim(); if (!t) return; $('#chat-in').value = ''; api(`/api/rooms/${G.room.id}/chat`, { token: G.token, text: t }).catch(er => toast(er.message)); };
  const fmt = ms => { if (ms == null) return ''; const s = Math.max(0, ms) / 1000; if (s < 10) return s.toFixed(1); const m = Math.floor(s / 60); return `${m}:${String(Math.floor(s % 60)).padStart(2, '0')}`; };
  function renderClocks() {
    const on = G && G.mode === 'online' && G.room && G.room.timeControl.base;
    for (const [el, c] of [['#p-top', board.orientation === 'white' ? 'black' : 'white'], ['#p-bottom', board.orientation]]) {
      const ce = $(el + ' .clock'); if (!on) { ce.textContent = ''; ce.className = 'clock'; continue; }
      let ms = G.room.clock[c]; const running = G.room.status === 'playing' && G.room.clock.running === c;
      if (running) ms -= Date.now() - G.clockAt;
      ce.textContent = fmt(ms); ce.className = 'clock' + (running ? ' run' : '') + (ms < 20000 ? ' low' : '');
    }
  }
  clockTimer = setInterval(() => { if (G && G.mode === 'online') renderClocks(); }, 100);

  // ---------- puzzles ----------
  let PUZZLES = [];
  async function loadPuzzles() {
    PUZZLES = await api('/api/puzzles'); const daily = await api('/api/puzzles/daily');
    $('#daily').innerHTML = `<div class="daily-card" data-pz="${daily.id}"><span class="tag">⭐ Puzzle of the day</span><b>${esc(daily.title)}</b><span class="muted">${esc(daily.theme)} · rating ${daily.rating}</span></div>`;
    $('#puzzle-grid').innerHTML = PUZZLES.map(p => `<div class="pz" data-pz="${p.id}"><div class="mini" data-fen="${esc(p.fen)}"></div><b>${esc(p.title)}</b><span class="muted small">${esc(p.theme)} · ★${p.rating} · solved ${p.solved}× ${solvedSet().has(p.id) ? '✅' : ''}</span></div>`).join('');
    $$('.mini').forEach(m => miniBoard(m, m.dataset.fen));
    $$('[data-pz]').forEach(e => e.onclick = () => go('#/puzzle/' + e.dataset.pz));
  }
  const solvedSet = () => new Set(JSON.parse(localStorage.kfSolved || '[]'));
  function miniBoard(el, fen) { const g = new Game(fen), flip = g.turn === 'b'; let h = ''; const rows = g.board(); for (let r = 0; r < 8; r++) for (let c = 0; c < 8; c++) { const rr = flip ? 7 - r : r, cc = flip ? 7 - c : c, p = rows[rr][cc]; h += `<i class="${(r + c) % 2 ? 'd' : 'l'}">${p ? `<span class="${p === p.toUpperCase() ? 'w' : 'b'}">${window.Board.GLYPH[p.toLowerCase()]}</span>` : ''}</i>`; } el.innerHTML = h; }
  async function openPuzzle(id) {
    if (!PUZZLES.length) PUZZLES = await api('/api/puzzles');
    const p = PUZZLES.find(x => x.id === id); if (!p) return go('#/puzzles');
    newSession('puzzle', { puzzle: p, fen: p.fen }); G.me = G.game.turn === 'w' ? 'white' : 'black'; board.setOrientation(G.me); show('game');
    $('#g-title').textContent = `🧩 ${p.title}`; $('#g-sub').textContent = `${p.theme} · ★${p.rating} · ${G.me} to move, mate in ${p.length}`;
    $('#engine-info').textContent = `Find the checkmate for ${G.me}.`; render(false);
  }
  async function puzzleMove(uci) {
    const m = applyMove(uci); if (!m) return; G.busy = true; const session = G;
    try {
      const r = await api(`/api/puzzles/${G.puzzle.id}/check`, { moves: G.uci });
      if (session !== G) return;
      if (!r.correct) { SND.wrong(); $('#engine-info').innerHTML = `❌ ${esc(r.hint)}`; setTimeout(() => { if (session !== G) return; G.game.undo(); G.uci.pop(); G.view = G.uci.length; G.busy = false; render(); }, 700); return; }
      if (r.solved) { G.over = { result: '✓', reason: 'puzzle solved' }; const s = solvedSet(); s.add(G.puzzle.id); localStorage.kfSolved = JSON.stringify([...s]); showBanner('Solved! 🎉', G.puzzle.title); SND.end(); $('#engine-info').textContent = '✅ Checkmate! Puzzle solved.'; G.busy = false; render(); return; }
      $('#engine-info').textContent = '✔ Correct, keep going…';
      setTimeout(() => { if (session !== G) return; applyMove(r.reply); G.busy = false; render(); }, 450);
    } catch (e) { toast(e.message); G.busy = false; }
  }

  // ---------- home: hero board, lobby, archive ----------
  const hero = window.Board.createBoard($('#hero-board'), { interactive: false });
  let heroGame = new Game(), heroOn = false;
  async function heroLoop() {
    if (heroOn) return; heroOn = true;
    while (heroOn) {
      if (heroGame.status().over || heroGame.history.length > 160) { await new Promise(r => setTimeout(r, 2000)); heroGame = new Game(); }
      const r = await heroEngine.think(heroGame.fen(), 1); if (!heroOn || !r) break;
      const m = heroGame.move(r.from + r.to + (r.promotion || '')); hero.set(heroGame.board(), { last: m && { from: m.from, to: m.to }, check: heroGame.inCheck() ? window.Chess.name(heroGame.kings[heroGame.turn]) : null });
      await new Promise(res => setTimeout(res, 900));
    }
  }
  hero.set(heroGame.board(), { animate: false });
  async function loadHome() {
    try {
      const [lobby, stats] = await Promise.all([api('/api/lobby'), api('/api/stats')]);
      $('#stats').textContent = `· ${stats.activeRooms} live · ${stats.games} played · ${stats.puzzlesSolved} puzzles solved`;
      $('#lobby').innerHTML = lobby.length ? lobby.map(l => `<div class="li"><span><b>${esc(l.host)}</b> <span class="muted small">plays ${l.hostColor}</span></span><span class="tcb">${l.timeControl.base ? l.timeControl.base / 60000 + '+' + l.timeControl.inc / 1000 : '∞'}</span><a class="btn sm primary" href="#/room/${l.id}">Join</a></div>`).join('') : '<p class="muted small">No open challenges. Create one with the Online card.</p>';
    } catch (_) { $('#lobby').innerHTML = '<p class="muted small">Server offline.</p>'; }
  }
  async function loadArchive() {
    const list = await api('/api/games').catch(() => []);
    $('#archive').innerHTML = list.length ? list.map(a => `<div class="li"><span><b>${esc(a.white)}</b> vs <b>${esc(a.black)}</b> <span class="muted small">${a.moves} plies · ${esc(a.reason)}</span></span><span class="tcb">${a.result}</span><span><a class="btn sm" href="#/review/${a.id}">Review</a> <a class="btn sm" href="/api/games/${a.id}/pgn">PGN</a></span></div>`).join('') : '<p class="muted">No finished online games yet.</p>';
  }

  // ---------- routing ----------
  function show(v) { $$('.view').forEach(e => e.classList.toggle('hidden', e.id !== 'view-' + v)); $$('[data-nav]').forEach(a => a.classList.toggle('on', a.dataset.nav === v)); if (v !== 'home') heroOn = false, heroEngine.stop(); }
  const go = h => { if (location.hash === h) route(); else location.hash = h; };
  async function route() {
    const h = location.hash.slice(1) || '/', [, a, b] = h.split('/');
    if (!a) { if (G && G.mode === 'online') stopSSE(); show('home'); loadHome(); heroLoop(); return; }
    if (a === 'room' && b) return openRoom(b);
    if (a === 'puzzles') { show('puzzles'); return loadPuzzles(); }
    if (a === 'puzzle' && b) return openPuzzle(b);
    if (a === 'analysis') { show('analysis'); return; }
    if (a === 'archive') { show('archive'); return loadArchive(); }
    if (a === 'review' && b) { const g = await api('/api/games/' + b).catch(() => null); if (g) startAnalysis(g.pgn); else go('#/archive'); return; }
    if (a === 'game') { if (G) show('game'); else go('#/'); return; }
    go('#/');
  }
  addEventListener('hashchange', route);

  // ---------- home controls ----------
  $('#name').value = localStorage.kfName || ''; $('#name').oninput = () => localStorage.kfName = $('#name').value.trim();
  $('#ai-level').innerHTML = LEVELS.map(([n, e], i) => `<option value="${i}" ${i === 2 ? 'selected' : ''}>${i + 1}. ${n} (${e})</option>`).join('');
  const seg = id => { $$(`#${id} button`).forEach(b => b.onclick = () => $$(`#${id} button`).forEach(x => x.classList.toggle('on', x === b))); return () => $(`#${id} .on`).dataset.v; };
  const aiColor = seg('ai-color'), onColor = seg('on-color');
  $('#start-ai').onclick = () => { startAI(Number($('#ai-level').value), aiColor()); history.replaceState(null, '', '#/game'); };
  $('#start-local').onclick = () => { startLocal(); history.replaceState(null, '', '#/game'); };
  $('#start-online').onclick = async () => {
    const [m, i] = $('#tc').value.split('+').map(Number);
    try { const r = await api('/api/rooms', { name: myName(), color: onColor(), minutes: m, increment: i }); localStorage['kf-token-' + r.roomId] = r.token; go('#/room/' + r.roomId); } catch (e) { toast(e.message); }
  };
  $('#an-load').onclick = () => { if (startAnalysis($('#an-in').value)) history.replaceState(null, '', '#/game'); };
  $('#an-new').onclick = () => { startAnalysis(''); history.replaceState(null, '', '#/game'); };
  setInterval(() => { if (!$('#view-home').classList.contains('hidden')) loadHome(); }, 8000);
  window.__kf = { get G() { return G; }, board };
  route();
})();
