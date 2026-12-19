# ♞ Knightfall Chess

A complete chess platform with no chess libraries: a rules engine checked against standard perft counts, a search engine running in a Web Worker, and **online games where the server checks every move and runs the clocks**. It also has puzzles, an analysis board and a PGN archive.

![js](https://img.shields.io/badge/Vanilla-JS-e8b04b) ![node](https://img.shields.io/badge/Node.js-Express-3c873a) ![sse](https://img.shields.io/badge/realtime-SSE-5fb4ff) ![tests](https://img.shields.io/badge/tests-22%20passing-brightgreen)

## Features

**Rules core** (`public/chess.js`, shared by the browser and the server)
- 0x88 board, full legal move generation: castling, en passant, promotion, pins and checks
- **Perft-verified** on 5 standard positions (start position, Kiwipete, positions 3–5)
- FEN load/export, SAN with disambiguation, check (`+`) and mate (`#`), UCI input
- Checkmate, stalemate, insufficient material, threefold repetition, 50-move rule
- PGN export (including custom start positions) and PGN import with comments stripped

**Engine** (`public/engine.js`, runs in a Web Worker)
- Iterative-deepening negamax alpha-beta, quiescence search with delta pruning
- Transposition table, MVV-LVA and killer-move ordering, late-move reductions, check extensions
- Tapered middlegame/endgame piece-square tables, bishop-pair bonus, repetition awareness
- **6 levels**, from Pawn (~400) to Grandmaster (~2000+), with time limits and controlled randomness on easier levels
- Live info: depth, nodes, nodes per second, mate distance

**Play modes**
- 🤖 **Vs Computer**: eval bar, hints, take back, resign
- 👥 **Pass & Play** on one device, with optional auto-flip
- 🌐 **Online**: create a game, share the link, live updates over SSE, spectators, chat, draw offers, resign, **rematch with colours swapped**, lobby of open challenges
- 🧩 **Puzzles**: 13 checkmate puzzles (mate in 1 and mate in 2), each checked by brute force to have exactly one winning first move. The server checks your answers, and there is a puzzle of the day and solve stats
- 🔬 **Analysis board**: paste a FEN or PGN, step through the moves, see the engine's best move and evaluation, play the best move
- 📚 **Archive**: finished online games with PGN download and replay in the analysis board

**Board UI**: drag & drop or click-to-move, animated pieces, legal-move dots, last-move and check highlights, promotion picker, coordinates, 5 board themes, keyboard navigation (← → ↑ ↓, `f` to flip), synthesised sounds, responsive mobile layout.

**Server**
- Secret per-seat tokens (compared in constant time). Only the player whose turn it is can move, and only legal UCI moves are accepted
- Server clocks with increment. An interval timer ends a game when a clock runs out, and a flag only wins if the opponent still has mating material
- JSON file storage with atomic writes, and cleanup of stale rooms

## Run it

```bash
git clone https://github.com/RaximjonRaximov/knightfall-chess.git
cd knightfall-chess
npm install
npm start          # http://localhost:3000
npm test           # 22 tests: perft, rules, engine, puzzles, API
```

Docker:

```bash
docker build -t knightfall-chess .
docker run -p 3000:3000 -v knightfall-data:/data knightfall-chess
```

Environment: `PORT` (default 3000), `DATA_FILE` (default `./data/db.json`).

## API

| Method | Path | Description |
| --- | --- | --- |
| GET | `/api/health`, `/api/stats` | Health and totals |
| POST | `/api/rooms` | `{ name, color: white\|black\|random, minutes, increment, public, fen? }` → `{ roomId, token, color }` |
| GET | `/api/lobby` | Open public challenges |
| GET | `/api/rooms/:id?token=` | Room state (`you` = white / black / spectator) |
| POST | `/api/rooms/:id/join` | `{ name }` → seat token |
| POST | `/api/rooms/:id/move` | `{ token, move: "e2e4" }` (UCI, checked on the server) |
| POST | `/api/rooms/:id/draw` | `{ token, action: offer\|accept\|decline }` |
| POST | `/api/rooms/:id/resign` · `/rematch` · `/chat` | Game actions |
| GET | `/api/rooms/:id/events?token=` | Server-Sent Events stream of room state |
| GET | `/api/games`, `/api/games/:id`, `/api/games/:id/pgn` | Archive |
| GET | `/api/puzzles`, `/api/puzzles/daily` | Puzzles (solutions are not sent) |
| POST | `/api/puzzles/:id/check` | `{ moves: [uci...] }` → correct / solved / opponent's reply |

## Project layout

```
server.js           Express API: rooms, clocks, SSE, archive, puzzles
src/puzzles.js      Puzzle set (unique solutions checked in the tests)
src/store.js        JSON persistence
public/chess.js     Rules core (UMD; also used by the server)
public/engine.js    Alpha-beta engine (Web Worker / Node)
public/board.js     Board component
public/app.js       Modes, routing, clocks, sounds
test/               node:test suites
```

## License
MIT
