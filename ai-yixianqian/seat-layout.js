'use strict';

const SeatLayout = {
  isValid(rows, total) {
    return Array.isArray(rows) && rows.length > 0 && rows.length <= 30 &&
      rows.every(n => Number.isInteger(n) && n >= 1 && n <= 30) &&
      rows.reduce((sum, n) => sum + n, 0) === total;
  },

  rowsFor(total, saved) {
    if (this.isValid(saved, total)) return [...saved];
    if (total === 14) return [5, 4, 5];
    const rows = [];
    for (let left = total; left > 0; left -= 5) rows.push(Math.min(left, 5));
    return rows;
  },

  resize(rows, total) {
    const next = [];
    let left = total;
    for (const count of rows) {
      if (left <= 0) break;
      next.push(Math.min(count, left));
      left -= next[next.length - 1];
    }
    const width = Math.max(...rows);
    if (left > 0) {
      const last = next.length - 1;
      const extra = Math.min(left, width - next[last]);
      next[last] += extra;
      left -= extra;
    }
    while (left > 0) {
      const count = Math.min(left, width);
      next.push(count);
      left -= count;
    }
    return next;
  },

  place(grid, counts) {
    if (!counts.length) return;
    const width = Math.max(...counts);
    grid.style.gridTemplateColumns = 'repeat(' + (2 * width) + ', minmax(0, 1fr))';
    grid.style.minWidth = width > 5 ? (width * 58) + 'px' : '';
    let i = 0;
    counts.forEach((count, row) => {
      for (let pos = 0; pos < count; pos++) {
        const card = grid.children[i++];
        card.style.gridRow = String(row + 1);
        card.style.gridColumn = (width - count + 2 * pos + 1) + ' / span 2';
      }
    });
  }
};
