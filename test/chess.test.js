const test = require('node:test');
const assert = require('node:assert');
const { Game, START } = require('../public/chess');

// Standard perft positions from the Chess Programming Wiki
const PERFT = [
  ['start position', START, 4, 197281],
  ['kiwipete', 'r3k2r/p1ppqpb1/bn2pnp1/3PN3/1p2P3/2N2Q1p/PPPBBPPP/R3K2R w KQkq - 0 1', 3, 97862],
  ['position 3 (en passant, pins)', '8/2p5/3p4/KP5r/1R3p1k/8/4P1P1/8 w - - 0 1', 5, 674624],
  ['position 4 (promotions, castling)', 'r3k2r/Pppp1ppp/1b3nbN/nP6/BBP1P3/q4N2/Pp1P2PP/R2Q1RK1 w kq - 0 1', 4, 422333],
  ['position 5', 'rnbq1k1r/pp1Pbppp/2p5/8/2B5/8/PPP1NnPP/RNBQK2R w KQ - 1 8', 3, 62379],
];
for (const [label, fen, depth, nodes] of PERFT) test(`perft: ${label} depth ${depth} = ${nodes}`, () => assert.strictEqual(new Game(fen).perft(depth), nodes));

test('FEN round trip and validation', () => {
  for (const [, fen] of PERFT) assert.strictEqual(new Game(fen).fen(), fen);
  assert.throws(() => new Game('8/8/8/8 w - - 0 1'), /invalid FEN/);
  assert.throws(() => new Game('8/8/8/8/8/8/8/8 w - - 0 1'), /missing king/);
});

test('SAN: disambiguation, castling, en passant, promotion, check and mate', () => {
  const g = new Game('r3k2r/8/8/8/8/8/8/R3K2R w KQkq - 0 1');
  assert.ok(g.moves().includes('O-O') && g.moves().includes('O-O-O'));
  const n = new Game('7k/8/8/8/8/8/8/N3N2K w - - 0 1'); assert.ok(n.moves().includes('Nac2') && n.moves().includes('Nec2'));
  const ep = new Game('4k3/8/8/3pP3/8/8/8/4K3 w - d6 0 2'); const m = ep.move('exd6'); assert.strictEqual(m.flags, 'e'); assert.strictEqual(ep.get('d5'), null);
  const pr = new Game('8/P6k/8/8/8/8/8/K7 w - - 0 1'); assert.ok(pr.moves().includes('a8=Q')); pr.move('a7a8n'); assert.strictEqual(pr.get('a8'), 'N');
  const fool = new Game(); for (const s of ['f3', 'e5', 'g4']) fool.move(s); assert.strictEqual(fool.move('Qh4').san, 'Qh4#');
  assert.deepStrictEqual(fool.status(), { over: true, result: '0-1', reason: 'checkmate' });
  assert.strictEqual(new Game().move('e9e10'), null); assert.strictEqual(new Game().move('Ke2'), null);
});

test('draw rules: stalemate, insufficient material, threefold, 50-move', () => {
  assert.strictEqual(new Game('7k/5Q2/6K1/8/8/8/8/8 b - - 0 1').status().reason, 'stalemate');
  assert.strictEqual(new Game('8/8/4k3/8/8/2B5/4K3/8 w - - 0 1').status().reason, 'insufficient material');
  assert.strictEqual(new Game('8/8/4k3/8/8/2B5/4K3/1R6 w - - 0 1').status().over, false);
  const g = new Game(); for (let i = 0; i < 2; i++) for (const s of ['Nf3', 'Nf6', 'Ng1', 'Ng8']) g.move(s);
  assert.strictEqual(g.status().reason, 'threefold repetition');
  assert.strictEqual(new Game('8/8/4k3/8/8/4K3/8/R7 w - - 100 80').status().reason, '50-move rule');
});

test('PGN export and import round trip', () => {
  const g = new Game(); for (const s of ['e4', 'e5', 'Nf3', 'Nc6', 'Bb5', 'a6', 'Bxc6', 'dxc6', 'O-O']) g.move(s);
  const pgn = g.pgn({ White: 'A', Black: 'B' });
  assert.match(pgn, /1\. e4 e5 2\. Nf3 Nc6 3\. Bb5 a6 4\. Bxc6 dxc6 5\. O-O \*$/);
  const h = new Game().loadPgn(pgn + ' {comment}'); assert.strictEqual(h.fen(), g.fen());
  const fromFen = new Game('4k3/8/8/8/8/8/4P3/4K3 b - - 0 7'); fromFen.move('Kd7'); fromFen.move('e4');
  assert.match(fromFen.pgn(), /\[FEN "4k3\/8\/8\/8\/8\/8\/4P3\/4K3 b - - 0 7"\][\s\S]*7\.\.\. Kd7 8\. e4/);
  assert.strictEqual(new Game().loadPgn(fromFen.pgn()).fen(), fromFen.fen());
  assert.throws(() => new Game().loadPgn('1. e4 e4'), /illegal move/);
});

test('undo restores the exact position', () => {
  const g = new Game('r3k2r/p1ppqpb1/bn2pnp1/3PN3/1p2P3/2N2Q1p/PPPBBPPP/R3K2R w KQkq - 0 1'), before = g.fen();
  for (const m of g.moves({ verbose: true })) { g.move(m); g.undo(); assert.strictEqual(g.fen(), before); }
});
