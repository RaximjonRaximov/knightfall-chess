/* Knightfall chess core (UMD): 0x88 board, full legal move generation (castling, en passant,
 * promotion), FEN, SAN, PGN, draw rules (50-move, threefold, insufficient material), perft.
 * The browser and the server use this same file; the server checks every online move with it. */
(function (root, f) { if (typeof module === 'object' && module.exports) module.exports = f(); else root.Chess = f(); })(typeof self !== 'undefined' ? self : this, function () {
  'use strict';
  const START = 'rnbqkbnr/pppppppp/8/8/8/8/PPPPPPPP/RNBQKBNR w KQkq - 0 1';
  const N = -16, S = 16, E = 1, W = -1;
  const DIRS = { n: [-33, -31, -18, -14, 14, 18, 31, 33], b: [-17, -15, 15, 17], r: [-16, -1, 1, 16], q: [-17, -16, -15, -1, 1, 15, 16, 17], k: [-17, -16, -15, -1, 1, 15, 16, 17] };
  const sq = name => (8 - Number(name[1])) * 16 + (name.charCodeAt(0) - 97);
  const name = s => 'abcdefgh'[s & 7] + (8 - (s >> 4));
  const color = p => p ? (p === p.toUpperCase() ? 'w' : 'b') : null;
  const type = p => p.toLowerCase();
  const CR = { K: 1, Q: 2, k: 4, q: 8 };

  class Game {
    constructor(fen = START) { this.load(fen); }
    load(fen) {
      const parts = fen.trim().split(/\s+/); if (parts.length < 4) throw new Error('invalid FEN');
      const rows = parts[0].split('/'); if (rows.length !== 8) throw new Error('invalid FEN');
      this.b = new Array(128).fill(null);
      rows.forEach((row, r) => { let c = 0; for (const ch of row) { if (/\d/.test(ch)) c += Number(ch); else { if (!/[pnbrqkPNBRQK]/.test(ch) || c > 7) throw new Error('invalid FEN'); this.b[r * 16 + c] = ch; c++; } } if (c !== 8) throw new Error('invalid FEN'); });
      if (!/^[wb]$/.test(parts[1])) throw new Error('invalid FEN');
      this.turn = parts[1];
      this.castle = 0; if (parts[2] !== '-') for (const ch of parts[2]) { if (!CR[ch]) throw new Error('invalid FEN'); this.castle |= CR[ch]; }
      this.ep = parts[3] === '-' ? -1 : sq(parts[3]);
      this.half = Number(parts[4] || 0); this.full = Number(parts[5] || 1);
      this.kings = { w: -1, b: -1 }; for (let s = 0; s < 128; s++) if (!(s & 0x88) && this.b[s] && type(this.b[s]) === 'k') this.kings[color(this.b[s])] = s;
      if (this.kings.w < 0 || this.kings.b < 0) throw new Error('invalid FEN: missing king');
      this.history = []; this.startFen = this.fen(); this.positions = [this.key()];
      return this;
    }
    fen() {
      let out = ''; for (let r = 0; r < 8; r++) { let e = 0; for (let c = 0; c < 8; c++) { const p = this.b[r * 16 + c]; if (!p) e++; else { if (e) out += e; e = 0; out += p; } } if (e) out += e; if (r < 7) out += '/'; }
      const cr = (this.castle & 1 ? 'K' : '') + (this.castle & 2 ? 'Q' : '') + (this.castle & 4 ? 'k' : '') + (this.castle & 8 ? 'q' : '') || '-';
      return `${out} ${this.turn} ${cr} ${this.ep >= 0 ? name(this.ep) : '-'} ${this.half} ${this.full}`;
    }
    key() { return this.fen().split(' ').slice(0, 4).join(' '); }
    get(s) { return this.b[typeof s === 'string' ? sq(s) : s]; }
    attacked(s, by) {
      const b = this.b;
      // pawns
      const pd = by === 'w' ? [15, 17] : [-15, -17], pawn = by === 'w' ? 'P' : 'p';
      for (const d of pd) { const t = s + d; if (!(t & 0x88) && b[t] === pawn) return true; }
      for (const d of DIRS.n) { const t = s + d; if (!(t & 0x88) && b[t] && color(b[t]) === by && type(b[t]) === 'n') return true; }
      for (const d of DIRS.k) { const t = s + d; if (!(t & 0x88) && b[t] && color(b[t]) === by && type(b[t]) === 'k') return true; }
      for (const d of DIRS.q) {
        let t = s + d; const diag = DIRS.b.includes(d);
        while (!(t & 0x88)) { const p = b[t]; if (p) { if (color(p) === by) { const ty = type(p); if (ty === 'q' || (diag ? ty === 'b' : ty === 'r')) return true; } break; } t += d; }
      }
      return false;
    }
    inCheck(c = this.turn) { return this.attacked(this.kings[c], c === 'w' ? 'b' : 'w'); }
    pseudo() {
      const moves = [], us = this.turn, them = us === 'w' ? 'b' : 'w', b = this.b;
      const add = (from, to, flags = '', promo) => {
        if (b[from].toLowerCase() === 'p' && ((to >> 4) === 0 || (to >> 4) === 7)) for (const p of ['q', 'r', 'b', 'n']) moves.push({ from, to, piece: 'p', captured: b[to] ? type(b[to]) : undefined, promotion: p, flags: flags + 'p' });
        else moves.push({ from, to, piece: type(b[from]), captured: flags.includes('e') ? 'p' : b[to] ? type(b[to]) : undefined, flags });
      };
      for (let s = 0; s < 128; s++) {
        if (s & 0x88) { s += 7; continue; }
        const p = b[s]; if (!p || color(p) !== us) continue; const t = type(p);
        if (t === 'p') {
          const f = us === 'w' ? N : S, start = us === 'w' ? 6 : 1;
          if (!b[s + f]) { add(s, s + f); if ((s >> 4) === start && !b[s + 2 * f]) add(s, s + 2 * f, 'd'); }
          for (const d of [f + W, f + E]) { const to = s + d; if (to & 0x88) continue; if (b[to] && color(b[to]) === them) add(s, to, 'c'); else if (to === this.ep) add(s, to, 'e'); }
        } else {
          const slide = t === 'b' || t === 'r' || t === 'q';
          for (const d of DIRS[t]) { let to = s + d; while (!(to & 0x88)) { if (b[to]) { if (color(b[to]) === them) add(s, to, 'c'); break; } add(s, to); if (!slide) break; to += d; } }
          if (t === 'k') {
            const r = us === 'w' ? 7 : 0, ks = us === 'w' ? 1 : 4, qs = us === 'w' ? 2 : 8, ksq = r * 16 + 4;
            if (s === ksq && !this.attacked(ksq, them)) {
              if ((this.castle & ks) && !b[ksq + 1] && !b[ksq + 2] && b[ksq + 3] === (us === 'w' ? 'R' : 'r') && !this.attacked(ksq + 1, them) && !this.attacked(ksq + 2, them)) add(ksq, ksq + 2, 'k');
              if ((this.castle & qs) && !b[ksq - 1] && !b[ksq - 2] && !b[ksq - 3] && b[ksq - 4] === (us === 'w' ? 'R' : 'r') && !this.attacked(ksq - 1, them) && !this.attacked(ksq - 2, them)) add(ksq, ksq - 2, 'q');
            }
          }
        }
      }
      return moves;
    }
    _make(m) {
      const b = this.b, us = this.turn, them = us === 'w' ? 'b' : 'w';
      const undo = { m, castle: this.castle, ep: this.ep, half: this.half, full: this.full, captured: b[m.to], kings: { ...this.kings } };
      let piece = b[m.from];
      b[m.to] = m.promotion ? (us === 'w' ? m.promotion.toUpperCase() : m.promotion) : piece; b[m.from] = null;
      if (m.flags.includes('e')) { const cs = m.to + (us === 'w' ? 16 : -16); undo.epSq = cs; undo.captured = b[cs]; b[cs] = null; }
      if (m.flags.includes('k')) { b[m.to - 1] = b[m.to + 1]; b[m.to + 1] = null; }
      if (m.flags.includes('q')) { b[m.to + 1] = b[m.to - 2]; b[m.to - 2] = null; }
      if (type(piece) === 'k') { this.kings[us] = m.to; this.castle &= us === 'w' ? ~3 : ~12; }
      const rookSq = { 119: 1, 112: 2, 7: 4, 0: 8 };
      if (rookSq[m.from]) this.castle &= ~rookSq[m.from]; if (rookSq[m.to]) this.castle &= ~rookSq[m.to];
      this.ep = m.flags.includes('d') ? m.from + (us === 'w' ? -16 : 16) : -1;
      this.half = type(piece) === 'p' || undo.captured ? 0 : this.half + 1;
      if (us === 'b') this.full++;
      this.turn = them;
      return undo;
    }
    _unmake(u) {
      const b = this.b, m = u.m; this.turn = this.turn === 'w' ? 'b' : 'w'; const us = this.turn;
      b[m.from] = m.promotion ? (us === 'w' ? 'P' : 'p') : b[m.to];
      if (u.epSq !== undefined) { b[m.to] = null; b[u.epSq] = u.captured; } else b[m.to] = u.captured;
      if (m.flags.includes('k')) { b[m.to + 1] = b[m.to - 1]; b[m.to - 1] = null; }
      if (m.flags.includes('q')) { b[m.to - 2] = b[m.to + 1]; b[m.to + 1] = null; }
      this.castle = u.castle; this.ep = u.ep; this.half = u.half; this.full = u.full; this.kings = u.kings;
    }
    legal() {
      const us = this.turn, out = [];
      for (const m of this.pseudo()) { const u = this._make(m); if (!this.attacked(this.kings[us], this.turn)) out.push(m); this._unmake(u); }
      return out;
    }
    san(m, legal = this.legal()) {
      let s;
      if (m.flags.includes('k')) s = 'O-O'; else if (m.flags.includes('q')) s = 'O-O-O';
      else {
        const P = m.piece.toUpperCase(), cap = m.captured ? 'x' : '';
        if (m.piece === 'p') s = (cap ? name(m.from)[0] : '') + cap + name(m.to) + (m.promotion ? '=' + m.promotion.toUpperCase() : '');
        else {
          const amb = legal.filter(o => o.piece === m.piece && o.to === m.to && o.from !== m.from);
          let dis = '';
          if (amb.length) { const sameFile = amb.some(o => (o.from & 7) === (m.from & 7)), sameRank = amb.some(o => (o.from >> 4) === (m.from >> 4)); dis = !sameFile ? name(m.from)[0] : !sameRank ? name(m.from)[1] : name(m.from); }
          s = P + dis + cap + name(m.to);
        }
      }
      const u = this._make(m); const check = this.inCheck(); const mate = check && this.legal().length === 0; this._unmake(u);
      return s + (mate ? '#' : check ? '+' : '');
    }
    moves({ verbose = false, square } = {}) {
      const legal = this.legal().filter(m => square === undefined || m.from === sq(square));
      return legal.map(m => verbose ? this._out(m, this.legal()) : this.san(m));
    }
    _out(m, legal) { return { from: name(m.from), to: name(m.to), piece: m.piece, color: this.turn, captured: m.captured, promotion: m.promotion, flags: m.flags, san: this.san(m, legal) }; }
    // Accepts SAN ("Nf3", "exd8=Q+"), {from,to,promotion}, or UCI ("e2e4", "e7e8q").
    move(input) {
      const legal = this.legal(); let m = null;
      if (typeof input === 'string') {
        const uci = /^([a-h][1-8])([a-h][1-8])([qrbn])?$/.exec(input);
        if (uci) input = { from: uci[1], to: uci[2], promotion: uci[3] };
        else { const clean = s => s.replace(/[+#?!]+$/, '').replace(/0/g, 'O'); m = legal.find(x => clean(this.san(x, legal)) === clean(input)); }
      }
      if (!m && typeof input === 'object' && input) {
        const f = sq(input.from), t = sq(input.to);
        m = legal.find(x => x.from === f && x.to === t && (!x.promotion || x.promotion === (input.promotion || 'q')));
      }
      if (!m) return null;
      const out = this._out(m, legal); const u = this._make(m); u.san = out.san; this.history.push(u); this.positions.push(this.key());
      return out;
    }
    undo() { const u = this.history.pop(); if (!u) return null; this.positions.pop(); this._unmake(u); return { from: name(u.m.from), to: name(u.m.to), san: u.san }; }
    isCheckmate() { return this.inCheck() && this.legal().length === 0; }
    isStalemate() { return !this.inCheck() && this.legal().length === 0; }
    isThreefold() { const k = this.key(); return this.positions.filter(p => p === k).length >= 3; }
    isInsufficient() {
      const pcs = []; for (let s = 0; s < 128; s++) if (!(s & 0x88) && this.b[s] && type(this.b[s]) !== 'k') pcs.push({ t: type(this.b[s]), sqc: ((s >> 4) + (s & 7)) % 2 });
      if (!pcs.length) return true;
      if (pcs.length === 1 && (pcs[0].t === 'n' || pcs[0].t === 'b')) return true;
      if (pcs.every(p => p.t === 'b') && pcs.every(p => p.sqc === pcs[0].sqc)) return true;
      return false;
    }
    status() {
      if (this.isCheckmate()) return { over: true, result: this.turn === 'w' ? '0-1' : '1-0', reason: 'checkmate' };
      if (this.isStalemate()) return { over: true, result: '1/2-1/2', reason: 'stalemate' };
      if (this.isInsufficient()) return { over: true, result: '1/2-1/2', reason: 'insufficient material' };
      if (this.half >= 100) return { over: true, result: '1/2-1/2', reason: '50-move rule' };
      if (this.isThreefold()) return { over: true, result: '1/2-1/2', reason: 'threefold repetition' };
      return { over: false, check: this.inCheck() };
    }
    sanHistory() { return this.history.map(u => u.san); }
    pgn(headers = {}) {
      const st = this.status(), h = { Event: 'Knightfall game', Site: 'Knightfall Chess', Date: new Date().toISOString().slice(0, 10).replace(/-/g, '.'), White: '?', Black: '?', Result: st.over ? st.result : '*', ...headers };
      if (this.startFen !== START) { h.SetUp = '1'; h.FEN = this.startFen; }
      const sans = this.sanHistory(), startBlack = this.startFen.split(' ')[1] === 'b', startNo = Number(this.startFen.split(' ')[5] || 1);
      let body = '', no = startNo;
      sans.forEach((s, i) => { const white = startBlack ? i % 2 === 1 : i % 2 === 0; if (white) body += `${no}. `; else if (i === 0) body += `${no}... `; body += s + ' '; if (!white) no++; });
      return Object.entries(h).map(([k, v]) => `[${k} "${String(v).replace(/"/g, "'")}"]`).join('\n') + '\n\n' + (body + h.Result).trim();
    }
    loadPgn(pgn) {
      const fen = /\[FEN "([^"]+)"\]/.exec(pgn); this.load(fen ? fen[1] : START);
      const body = pgn.replace(/\[[^\]]*\]/g, '').replace(/\{[^}]*\}/g, '').replace(/\([^)]*\)/g, '').replace(/\$\d+/g, '');
      for (const tok of body.split(/\s+/)) { if (!tok || /^\d+\.+$/.test(tok) || /^(1-0|0-1|1\/2-1\/2|\*)$/.test(tok)) continue; const t = tok.replace(/^\d+\.+/, ''); if (!t) continue; if (!this.move(t)) throw new Error('illegal move in PGN: ' + t); }
      return this;
    }
    perft(depth) {
      if (depth === 0) return 1; const ms = this.legal(); if (depth === 1) return ms.length;
      let n = 0; for (const m of ms) { const u = this._make(m); n += this.perft(depth - 1); this._unmake(u); } return n;
    }
    board() { const out = []; for (let r = 0; r < 8; r++) { const row = []; for (let c = 0; c < 8; c++) row.push(this.b[r * 16 + c]); out.push(row); } return out; }
  }
  return { Game, START, sq, name, color };
});
