/* Board UI: squares and animated pieces, click-to-move and drag & drop, legal-move dots,
 * last-move and check highlights, promotion picker, coordinates, flip. */
(function () {
  const GLYPH = { k: '♚', q: '♛', r: '♜', b: '♝', n: '♞', p: '♟\uFE0E' };
  const FILES = 'abcdefgh';
  function createBoard(root, opts = {}) {
    const o = { orientation: 'white', interactive: true, onMove: null, canMove: () => true, legalTargets: () => [], ...opts };
    root.innerHTML = ''; root.classList.add('cb');
    const sqLayer = document.createElement('div'); sqLayer.className = 'squares'; root.appendChild(sqLayer);
    const pcLayer = document.createElement('div'); pcLayer.className = 'pieces'; root.appendChild(pcLayer);
    const squares = {};
    for (let i = 0; i < 64; i++) { const d = document.createElement('div'); d.className = 'sq'; sqLayer.appendChild(d); }
    let pieces = [], state = { board: [], last: null, check: null }, selected = null, drag = null;
    const coords = (s, orient = o.orientation) => { const f = FILES.indexOf(s[0]), r = Number(s[1]) - 1; return orient === 'white' ? [f, 7 - r] : [7 - f, r]; };
    const squareAt = (x, y) => { const rect = root.getBoundingClientRect(), c = Math.floor((x - rect.left) / rect.width * 8), r = Math.floor((y - rect.top) / rect.height * 8); if (c < 0 || c > 7 || r < 0 || r > 7) return null; return o.orientation === 'white' ? FILES[c] + (8 - r) : FILES[7 - c] + (r + 1); };
    function layoutSquares() {
      [...sqLayer.children].forEach((d, i) => {
        const c = i % 8, r = Math.floor(i / 8), s = o.orientation === 'white' ? FILES[c] + (8 - r) : FILES[7 - c] + (r + 1);
        d.dataset.sq = s; d.className = 'sq ' + ((c + r) % 2 ? 'dark' : 'light'); squares[s] = d;
        d.innerHTML = (c === 0 ? `<i class="rk">${s[1]}</i>` : '') + (r === 7 ? `<i class="fl">${s[0]}</i>` : '');
      });
      paintMarks();
    }
    const place = (el, s) => { const [c, r] = coords(s); el.style.transform = `translate(${c * 100}%, ${r * 100}%)`; };
    function paintMarks() {
      for (const s in squares) squares[s].classList.remove('last', 'sel', 'check', 'dot', 'cap', 'hover');
      if (state.last) { squares[state.last.from]?.classList.add('last'); squares[state.last.to]?.classList.add('last'); }
      if (state.check) squares[state.check]?.classList.add('check');
      if (selected) { squares[selected].classList.add('sel'); for (const t of o.legalTargets(selected)) squares[t]?.classList.add(pieceAt(t) || (state.epTarget === t) ? 'cap' : 'dot'); }
    }
    const pieceAt = s => { const [f, r] = [FILES.indexOf(s[0]), 8 - Number(s[1])]; return state.board[r]?.[f] || null; };
    // board: 8×8 array from rank 8 (as Chess.board()); diff against current piece elements so moves animate
    function set(board, { last = null, check = null, animate = true } = {}) {
      state = { board, last, check }; selected = null;
      const want = []; board.forEach((row, r) => row.forEach((p, f) => { if (p) want.push({ p, s: FILES[f] + (8 - r) }); }));
      const pool = pieces.slice(), next = [];
      const take = pred => { const i = pool.findIndex(pred); return i < 0 ? null : pool.splice(i, 1)[0]; };
      const rest = [];
      for (const w of want) { const e = take(x => x.p === w.p && x.s === w.s); if (e) next.push(e); else rest.push(w); }
      for (const w of rest) {
        let e = null, best = 99; const [wc, wr] = coords(w.s);
        pool.forEach(x => { if (x.p !== w.p) return; const [xc, xr] = coords(x.s), d = Math.abs(xc - wc) + Math.abs(xr - wr); if (d < best) { best = d; e = x; } });
        if (e) pool.splice(pool.indexOf(e), 1);
        if (!e) { const el = document.createElement('div'); el.className = 'pc ' + (w.p === w.p.toUpperCase() ? 'w' : 'b'); el.textContent = GLYPH[w.p.toLowerCase()]; e = { el, p: w.p, s: w.s }; el.style.transition = 'none'; place(el, w.s); pcLayer.appendChild(el); el.classList.add('appear'); requestAnimationFrame(() => el.style.transition = ''); }
        if (!animate) e.el.style.transition = 'none';
        e.s = w.s; place(e.el, w.s); if (!animate) requestAnimationFrame(() => e.el.style.transition = '');
        next.push(e);
      }
      for (const x of pool) { x.el.classList.add('gone'); setTimeout(() => x.el.remove(), 200); }
      pieces = next; paintMarks();
    }
    const myPiece = s => { const p = pieceAt(s); return p && o.canMove(p === p.toUpperCase() ? 'white' : 'black'); };
    async function attempt(from, to) { selected = null; paintMarks(); if (o.legalTargets(from).includes(to) && o.onMove) await o.onMove(from, to); }
    root.addEventListener('pointerdown', e => {
      if (!o.interactive) return; const s = squareAt(e.clientX, e.clientY); if (!s) return;
      if (selected && selected !== s && o.legalTargets(selected).includes(s)) { attempt(selected, s); return; }
      if (myPiece(s)) {
        selected = s; paintMarks();
        const pe = pieces.find(x => x.s === s); if (!pe) return;
        drag = { el: pe.el, from: s, sx: e.clientX, sy: e.clientY, moved: false }; root.setPointerCapture(e.pointerId); e.preventDefault();
      } else { selected = null; paintMarks(); }
    });
    root.addEventListener('pointermove', e => {
      if (!drag) return; const dx = e.clientX - drag.sx, dy = e.clientY - drag.sy;
      if (!drag.moved && Math.hypot(dx, dy) < 4) return; drag.moved = true;
      const [c, r] = coords(drag.from); drag.el.classList.add('dragging');
      const sz = root.getBoundingClientRect().width / 8;
      drag.el.style.transform = `translate(${c * sz + dx}px, ${r * sz + dy}px) scale(1.12)`;
      const h = squareAt(e.clientX, e.clientY); for (const s in squares) squares[s].classList.toggle('hover', s === h);
    });
    root.addEventListener('pointerup', e => {
      if (!drag) return; const d = drag; drag = null; d.el.classList.remove('dragging');
      const to = squareAt(e.clientX, e.clientY);
      if (d.moved) { place(d.el, d.from); if (to && to !== d.from && o.legalTargets(d.from).includes(to)) { d.el.style.transition = 'none'; place(d.el, to); requestAnimationFrame(() => d.el.style.transition = ''); attempt(d.from, to); } else paintMarks(); }
    });
    // promotion picker: resolves with 'q' | 'r' | 'b' | 'n' or null
    function pickPromotion(promoEl, color) {
      return new Promise(res => {
        promoEl.innerHTML = ['q', 'r', 'b', 'n'].map(p => `<button data-p="${p}" class="pc-btn ${color === 'white' ? 'w' : 'b'}">${GLYPH[p]}</button>`).join('') + '<button data-p="" class="x">✕</button>';
        promoEl.classList.remove('hidden');
        promoEl.onclick = e => { const b = e.target.closest('button'); if (!b) return; promoEl.classList.add('hidden'); res(b.dataset.p || null); };
      });
    }
    layoutSquares();
    return {
      set, pickPromotion,
      flip() { o.orientation = o.orientation === 'white' ? 'black' : 'white'; layoutSquares(); for (const p of pieces) { p.el.style.transition = 'none'; place(p.el, p.s); } requestAnimationFrame(() => pieces.forEach(p => p.el.style.transition = '')); },
      setOrientation(c) { if (c !== o.orientation) this.flip(); },
      get orientation() { return o.orientation; },
      configure(x) { Object.assign(o, x); selected = null; paintMarks(); },
    };
  }
  window.Board = { createBoard, GLYPH };
})();
