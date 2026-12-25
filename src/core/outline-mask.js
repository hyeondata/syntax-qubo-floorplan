export const CELL = 0.3;

export function trim(m) {
  let x0 = m.nx;
  let y0 = m.ny;
  let x1 = -1;
  let y1 = -1;
  for (let j = 0; j < m.ny; j++)
    for (let i = 0; i < m.nx; i++)
      if (m.cells[j * m.nx + i]) {
        x0 = Math.min(x0, i);
        x1 = Math.max(x1, i);
        y0 = Math.min(y0, j);
        y1 = Math.max(y1, j);
      }
  if (x1 < 0) return { nx: 0, ny: 0, cells: new Uint8Array(0), n: 0 };
  const nx = x1 - x0 + 1;
  const ny = y1 - y0 + 1;
  const cells = new Uint8Array(nx * ny);
  let n = 0;
  for (let j = 0; j < ny; j++) for (let i = 0; i < nx; i++) if (m.cells[(j + y0) * m.nx + i + x0]) ((cells[j * nx + i] = 1), n++);
  return { nx, ny, cells, n };
}

/** 가장 큰 한 덩어리만 남긴다(실외기실 등을 빼고 떨어져 남은 조각 제거). share = 남긴 칸 / 원래 칸. */
export function largest(m) {
  const lab = new Int32Array(m.cells.length).fill(-1);
  let best = -1;
  let bestN = 0;
  let total = 0;
  for (let s = 0; s < m.cells.length; s++) {
    if (!m.cells[s] || lab[s] >= 0) continue;
    const q = [s];
    lab[s] = s;
    for (let h = 0; h < q.length; h++) {
      const i = q[h] % m.nx;
      const j = Math.floor(q[h] / m.nx);
      for (const [di, dj] of [[1, 0], [-1, 0], [0, 1], [0, -1]]) {
        const ii = i + di;
        const jj = j + dj;
        const k = jj * m.nx + ii;
        if (ii >= 0 && jj >= 0 && ii < m.nx && jj < m.ny && m.cells[k] && lab[k] < 0) ((lab[k] = s), q.push(k));
      }
    }
    total += q.length;
    if (q.length > bestN) ((bestN = q.length), (best = s));
  }
  const out = trim({ nx: m.nx, ny: m.ny, cells: Uint8Array.from(lab, (v) => (v === best ? 1 : 0)) });
  return { ...out, share: total ? bestN / total : 0 };
}

/** 칸이 한 덩어리인지(그리기 검사). */
export function maskConnected(m) {
  const start = m.cells.indexOf(1);
  if (start < 0) return false;
  const seen = new Uint8Array(m.cells.length);
  const q = [start];
  seen[start] = 1;
  let cnt = 1;
  while (q.length) {
    const k = q.pop();
    const i = k % m.nx;
    const j = Math.floor(k / m.nx);
    for (const [di, dj] of [[1, 0], [-1, 0], [0, 1], [0, -1]]) {
      const ii = i + di;
      const jj = j + dj;
      if (ii < 0 || jj < 0 || ii >= m.nx || jj >= m.ny) continue;
      const kk = jj * m.nx + ii;
      if (m.cells[kk] && !seen[kk]) ((seen[kk] = 1), q.push(kk), cnt++);
    }
  }
  return cnt === m.cells.reduce((s, v) => s + v, 0);
}
