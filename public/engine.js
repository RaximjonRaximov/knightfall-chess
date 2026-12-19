/* Knightfall engine: iterative-deepening alpha-beta (negamax) with quiescence search,
 * a transposition table, MVV-LVA + killer move ordering, PeSTO-style tapered piece-square
 * tables and a time limit. Runs in a Web Worker in the browser and under Node in the tests. */
if (typeof importScripts === 'function' && typeof self !== 'undefined' && !self.Chess && typeof window === 'undefined') importScripts('chess.js');
(function (root, f) { if (typeof module === 'object' && module.exports) module.exports = f(require('./chess')); else root.Engine = f(root.Chess); })(typeof self !== 'undefined' ? self : this, function (C) {
  'use strict';
  const VAL = { p: 100, n: 320, b: 330, r: 500, q: 900, k: 0 };
  const PHASE = { p: 0, n: 1, b: 1, r: 2, q: 4, k: 0 };
  // Piece-square tables, from white's point of view, a8 first (simplified PeSTO-like values)
  const T = s => s.trim().split(/\s+/).map(Number);
  const PST = {
    p: T(`0 0 0 0 0 0 0 0  50 50 50 50 50 50 50 50  10 10 20 30 30 20 10 10  5 5 10 25 25 10 5 5  0 0 0 20 20 0 0 0  5 -5 -10 0 0 -10 -5 5  5 10 10 -20 -20 10 10 5  0 0 0 0 0 0 0 0`),
    n: T(`-50 -40 -30 -30 -30 -30 -40 -50  -40 -20 0 0 0 0 -20 -40  -30 0 10 15 15 10 0 -30  -30 5 15 20 20 15 5 -30  -30 0 15 20 20 15 0 -30  -30 5 10 15 15 10 5 -30  -40 -20 0 5 5 0 -20 -40  -50 -40 -30 -30 -30 -30 -40 -50`),
    b: T(`-20 -10 -10 -10 -10 -10 -10 -20  -10 0 0 0 0 0 0 -10  -10 0 5 10 10 5 0 -10  -10 5 5 10 10 5 5 -10  -10 0 10 10 10 10 0 -10  -10 10 10 10 10 10 10 -10  -10 5 0 0 0 0 5 -10  -20 -10 -10 -10 -10 -10 -10 -20`),
    r: T(`0 0 0 0 0 0 0 0  5 10 10 10 10 10 10 5  -5 0 0 0 0 0 0 -5  -5 0 0 0 0 0 0 -5  -5 0 0 0 0 0 0 -5  -5 0 0 0 0 0 0 -5  -5 0 0 0 0 0 0 -5  0 0 0 5 5 0 0 0`),
    q: T(`-20 -10 -10 -5 -5 -10 -10 -20  -10 0 0 0 0 0 0 -10  -10 0 5 5 5 5 0 -10  -5 0 5 5 5 5 0 -5  0 0 5 5 5 5 0 -5  -10 5 5 5 5 5 0 -10  -10 0 5 0 0 0 0 -10  -20 -10 -10 -5 -5 -10 -10 -20`),
    k: T(`-30 -40 -40 -50 -50 -40 -40 -30  -30 -40 -40 -50 -50 -40 -40 -30  -30 -40 -40 -50 -50 -40 -40 -30  -30 -40 -40 -50 -50 -40 -40 -30  -20 -30 -30 -40 -40 -30 -30 -20  -10 -20 -20 -20 -20 -20 -20 -10  20 20 0 0 0 0 20 20  20 30 10 0 0 10 30 20`),
    ke: T(`-50 -40 -30 -20 -20 -30 -40 -50  -30 -20 -10 0 0 -10 -20 -30  -30 -10 20 30 30 20 -10 -30  -30 -10 30 40 40 30 -10 -30  -30 -10 30 40 40 30 -10 -30  -30 -10 20 30 30 20 -10 -30  -30 -30 0 0 0 0 -30 -30  -50 -30 -30 -30 -30 -30 -30 -50`),
  };
  const MATE = 100000;
  // static evaluation from the side to move's point of view
  function evaluate(g) {
    let mg = 0, eg = 0, phase = 0; const b = g.b; let bw = 0, bb = 0;
    for (let s = 0; s < 128; s++) {
      if (s & 0x88) { s += 7; continue; } const p = b[s]; if (!p) continue;
      const t = p.toLowerCase(), white = p !== t, idx = white ? (s >> 4) * 8 + (s & 7) : (7 - (s >> 4)) * 8 + (s & 7), sign = white ? 1 : -1;
      phase += PHASE[t]; if (t === 'b') white ? bw++ : bb++;
      if (t === 'k') { mg += sign * PST.k[idx]; eg += sign * PST.ke[idx]; }
      else { const v = VAL[t] + PST[t][idx]; mg += sign * v; eg += sign * (VAL[t] * (t === 'p' ? 1.2 : 1) + PST[t][idx] * 0.5); }
    }
    if (bw >= 2) { mg += 30; eg += 50; } if (bb >= 2) { mg -= 30; eg -= 50; }
    const ph = Math.min(24, phase), score = (mg * ph + eg * (24 - ph)) / 24;
    return Math.round(g.turn === 'w' ? score : -score) + 10; // tempo
  }

  function search(fen, { maxDepth = 6, timeMs = 1500, history = [], onInfo, randomness = 0 } = {}) {
    const g = new C.Game(fen); const t0 = Date.now(); let nodes = 0, stop = false;
    const tt = new Map(), killers = [], hist = new Set(history);
    const keyOf = () => g.key();
    const order = (moves, ttMove, ply) => {
      for (const m of moves) {
        m.s = 0;
        if (ttMove && m.from === ttMove.from && m.to === ttMove.to && m.promotion === ttMove.promotion) m.s = 1e6;
        else if (m.captured) m.s = 1e5 + VAL[m.captured] * 10 - VAL[m.piece];
        else if (m.promotion) m.s = 9e4 + VAL[m.promotion];
        else if (killers[ply] && killers[ply].some(k => k && k.from === m.from && k.to === m.to)) m.s = 8e4;
      }
      return moves.sort((a, b) => b.s - a.s);
    };
    function quiesce(alpha, beta, ply) {
      nodes++;
      const stand = evaluate(g); if (stand >= beta) return beta; if (stand > alpha) alpha = stand;
      const us = g.turn; const caps = order(g.pseudo().filter(m => m.captured || m.promotion === 'q'), null, ply);
      for (const m of caps) {
        if (stand + VAL[m.captured || 'p'] + 200 < alpha && !m.promotion) continue; // delta pruning
        const u = g._make(m); if (g.attacked(g.kings[us], g.turn)) { g._unmake(u); continue; }
        const sc = -quiesce(-beta, -alpha, ply + 1); g._unmake(u);
        if (sc >= beta) return beta; if (sc > alpha) alpha = sc;
      }
      return alpha;
    }
    function negamax(depth, alpha, beta, ply, path) {
      if ((nodes & 2047) === 0 && Date.now() - t0 > timeMs) stop = true;
      if (stop) return 0;
      const key = keyOf();
      if (ply > 0 && (g.half >= 100 || path.includes(key) || hist.has(key))) return 0;
      const ent = tt.get(key);
      if (ent && ent.depth >= depth && ply > 0) { if (ent.flag === 0) return ent.score; if (ent.flag === 1 && ent.score >= beta) return ent.score; if (ent.flag === 2 && ent.score <= alpha) return ent.score; }
      const check = g.inCheck(); if (check) depth++;
      if (depth <= 0) return quiesce(alpha, beta, ply);
      nodes++;
      const us = g.turn, a0 = alpha; let best = -Infinity, bestMove = null, legal = 0;
      const moves = order(g.pseudo(), ent && ent.move, ply);
      path.push(key);
      for (const m of moves) {
        const u = g._make(m); if (g.attacked(g.kings[us], g.turn)) { g._unmake(u); continue; }
        legal++;
        let sc;
        // late move reduction for quiet moves
        if (legal > 4 && depth >= 3 && !m.captured && !m.promotion && !check) { sc = -negamax(depth - 2, -alpha - 1, -alpha, ply + 1, path); if (sc > alpha) sc = -negamax(depth - 1, -beta, -alpha, ply + 1, path); }
        else sc = -negamax(depth - 1, -beta, -alpha, ply + 1, path);
        g._unmake(u);
        if (stop) { path.pop(); return 0; }
        if (sc > best) { best = sc; bestMove = m; }
        if (sc > alpha) alpha = sc;
        if (alpha >= beta) { if (!m.captured) { killers[ply] = [m, (killers[ply] || [])[0]]; } break; }
      }
      path.pop();
      if (!legal) return check ? -MATE + ply : 0;
      tt.set(key, { depth, score: best, flag: best <= a0 ? 2 : best >= beta ? 1 : 0, move: bestMove });
      if (tt.size > 400000) tt.clear();
      return best;
    }
    const root = g.legal(); if (!root.length) return null; const rootKey = keyOf();
    let best = root[0], bestScore = 0, depthDone = 0, pv = [];
    for (let d = 1; d <= maxDepth; d++) {
      let alpha = -Infinity, iterBest = null, iterScore = -Infinity;
      const moves = order(root.slice(), (iterBest || best) && { from: best.from, to: best.to, promotion: best.promotion }, 0);
      const scored = [];
      for (const m of moves) {
        const u = g._make(m); const sc = -negamax(d - 1, -Infinity, -alpha, 1, [rootKey]); g._unmake(u);
        if (stop) break;
        scored.push([m, sc]);
        if (sc > iterScore) { iterScore = sc; iterBest = m; } if (sc > alpha) alpha = sc;
      }
      if (stop && !iterBest) break;
      if (iterBest) { best = iterBest; bestScore = iterScore; depthDone = d; }
      // optional weakening for easier levels: choose among near-best root moves
      if (randomness && scored.length && !stop) {
        const pool = scored.filter(([, s]) => s >= iterScore - randomness);
        if (pool.length > 1) best = pool[Math.floor(Math.random() * pool.length)][0];
      }
      onInfo && onInfo({ depth: d, score: bestScore, nodes, ms: Date.now() - t0, move: C.name(best.from) + C.name(best.to) });
      if (stop || Math.abs(bestScore) > MATE - 100) break;
    }
    const san = g.san(best);
    return { from: C.name(best.from), to: C.name(best.to), promotion: best.promotion, san, score: bestScore, depth: depthDone, nodes, ms: Date.now() - t0, mate: Math.abs(bestScore) > MATE - 200 ? Math.sign(bestScore) * Math.ceil((MATE - Math.abs(bestScore)) / 2) : null };
  }
  const LEVELS = [
    { name: 'Pawn', depth: 1, time: 200, randomness: 150 },
    { name: 'Knight', depth: 2, time: 400, randomness: 60 },
    { name: 'Bishop', depth: 3, time: 700, randomness: 25 },
    { name: 'Rook', depth: 4, time: 1200, randomness: 0 },
    { name: 'Queen', depth: 6, time: 2000, randomness: 0 },
    { name: 'Grandmaster', depth: 12, time: 4000, randomness: 0 },
  ];
  // Web Worker entry point
  if (typeof self !== 'undefined' && typeof window === 'undefined' && typeof module === 'undefined') {
    self.onmessage = e => { const { id, fen, level, history } = e.data; const L = LEVELS[level] || LEVELS[3]; const r = search(fen, { maxDepth: L.depth, timeMs: L.time, history, randomness: L.randomness, onInfo: info => self.postMessage({ id, info }) }); self.postMessage({ id, result: r }); };
  }
  return { search, evaluate, LEVELS, MATE };
});
