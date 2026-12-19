// Checkmate puzzles. Each one was checked by brute force to have exactly one winning first move.
// moves: the solution in UCI, alternating solver / opponent. Any mating move is accepted as the final move.
module.exports = [
  { id: 'back-rank', title: 'Back-rank weakness', theme: 'Back rank', rating: 600, fen: '6k1/5ppp/8/8/8/8/5PPP/R5K1 w - - 0 1', moves: ['a1a8'] },
  { id: 'scholar', title: "Scholar's mate", theme: 'Opening trap', rating: 500, fen: 'r1bqkb1r/pppp1ppp/2n2n2/4p2Q/2B1P3/8/PPPP1PPP/RNB1K1NR w KQkq - 4 4', moves: ['h5f7'] },
  { id: 'smothered', title: 'Smothered king', theme: 'Smothered mate', rating: 800, fen: 'r5rk/6pp/8/6N1/8/8/8/6K1 w - - 0 1', moves: ['g5f7'] },
  { id: 'lone-rook', title: 'King and rook', theme: 'Endgame', rating: 650, fen: '5k2/8/5K2/8/8/8/8/R7 w - - 0 1', moves: ['a1a8'] },
  { id: 'open-file', title: 'Open file', theme: 'Back rank', rating: 700, fen: '4r1k1/5ppp/8/8/1Q6/8/5PPP/4R1K1 w - - 0 1', moves: ['e1e8'] },
  { id: 'battery', title: 'Queen and rook battery', theme: 'Back rank', rating: 750, fen: '2r3k1/5ppp/8/8/8/8/2Q2PPP/2R3K1 w - - 0 1', moves: ['c2c8'] },
  { id: 'two-rooks', title: 'Rook on the eighth', theme: 'Back rank', rating: 700, fen: '1k6/ppp5/8/8/8/8/8/R3R1K1 w - - 0 1', moves: ['e1e8'] },
  { id: 'dark-squares', title: 'Dark-square bind', theme: 'Mate in 2', rating: 1300, fen: '6k1/5p1p/6pQ/8/8/8/5PPP/2B3K1 w - - 0 1', moves: ['c1a3', null, null] },
  { id: 'queen-swing', title: 'Queen swing', theme: 'Mate in 2', rating: 1400, fen: 'rn2kb1r/3p1pp1/bq3n2/pNp1p2p/6P1/3KPP1P/PPPPN3/R1B1QB1R b kq - 2 14', moves: ['b6b5', 'd3c3', 'f6d5'] },
  { id: 'king-hunt', title: 'King hunt', theme: 'Mate in 2', rating: 1500, fen: 'rn6/r1kbn3/P5p1/1qPpp3/1P1P1P2/2R1PKPP/6RQ/8 b - - 1 53', moves: ['b5f1', 'g2f2', 'e5e4'] },
  { id: 'h-file', title: 'Down the h-file', theme: 'Mate in 2', rating: 1450, fen: '1rq4k/p1p2B2/npnBPp2/1b4Nr/3pP3/1R1P3P/P7/RN1QK3 w - - 3 44', moves: ['d1h5', 'h8g7', 'h5h7'] },
  { id: 'corner-queen', title: 'Corner queen', theme: 'Mate in 2', rating: 1550, fen: '8/p2Rb2r/kq2p1Bn/2R3pp/4PNPP/1P2K3/1Q1P4/r7 w - - 6 45', moves: ['b2a1', 'b6a5', 'a1a5'] },
  { id: 'queen-dive', title: 'Queen dive', theme: 'Mate in 2', rating: 1350, fen: '5k2/rb4p1/n4n2/2p2p2/pb1p1Pp1/2q5/P2NKRB1/4R3 b - - 5 38', moves: ['c3d2', 'e2f1', 'd2e1'] },
];
