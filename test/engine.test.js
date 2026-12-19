const test = require('node:test');
const assert = require('node:assert');
const E = require('../public/engine');
const { Game } = require('../public/chess');
const PUZZLES = require('../src/puzzles');

test('engine finds mate in one', () => {
  for (const [fen, san] of [['6k1/5ppp/8/8/8/8/5PPP/R5K1 w - - 0 1', 'Ra8#'], ['r1bqkb1r/pppp1ppp/2n2n2/4p2Q/2B1P3/8/PPPP1PPP/RNB1K1NR w KQkq - 4 4', 'Qxf7#'], ['r5rk/6pp/8/6N1/8/8/8/6K1 w - - 0 1', 'Nf7#']]) {
    const r = E.search(fen, { maxDepth: 4, timeMs: 3000 }); assert.strictEqual(r.san, san); assert.strictEqual(r.mate, 1);
  }
});
test('engine finds mate in two and wins hanging material', () => {
  const r = E.search('6k1/5p1p/6pQ/8/8/8/5PPP/2B3K1 w - - 0 1', { maxDepth: 5, timeMs: 5000 }); assert.strictEqual(r.mate, 2);
  const q = E.search('4k3/8/8/3q4/8/8/8/3RK3 w - - 0 1', { maxDepth: 4, timeMs: 3000 }); assert.strictEqual(q.san, 'Rxd5');
});
test('engine always returns a legal move and respects the time limit', () => {
  const g = new Game(); const t0 = Date.now();
  for (let i = 0; i < 12 && !g.status().over; i++) { const r = E.search(g.fen(), { maxDepth: 30, timeMs: 150 }); assert.ok(g.move({ from: r.from, to: r.to, promotion: r.promotion }), 'legal'); }
  assert.ok(Date.now() - t0 < 12 * 600);
  assert.strictEqual(E.search('7k/5Q2/6K1/8/8/8/8/8 b - - 0 1'), null, 'no move in stalemate');
});
test('every puzzle line is legal, has a unique first move and ends in mate', () => {
  const mates1 = g => g.moves({ verbose: true }).filter(m => { g.move(m); const r = g.isCheckmate(); g.undo(); return r; });
  for (const p of PUZZLES) {
    const g = new Game(p.fen);
    if (p.moves.length === 1) { assert.strictEqual(mates1(g).length, 1, p.id); continue; }
    // mate in 2: exactly one first move after which every defence allows mate in 1
    const winners = g.moves({ verbose: true }).filter(m => { g.move(m); let ok = !g.status().over; if (ok) for (const r of g.moves({ verbose: true })) { g.move(r); const k = mates1(g).length; g.undo(); if (!k) { ok = false; break; } } g.undo(); return ok; });
    assert.strictEqual(winners.length, 1, p.id);
    if (p.moves[0]) assert.strictEqual(winners[0].from + winners[0].to, p.moves[0].slice(0, 4), p.id);
  }
});
