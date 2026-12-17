// CPython 3.13 set(정수)의 반복 순서 흉내(setobject.c set_add_entry·set_table_resize·set_insert_clean).
// 음이 아닌 작은 정수만(hash(i) = i). 삭제는 쓰지 않는다.
const LINEAR_PROBES = 9;
const PERTURB_SHIFT = 5;

export function pySetOrder(items: Iterable<number>): number[] {
  let mask = 7;
  let table: (number | null)[] = new Array(8).fill(null);
  let fill = 0;
  let used = 0;
  const insertClean = (tab: (number | null)[], m: number, h: number) => {
    let perturb = h;
    let i = h & m;
    for (;;) {
      if (tab[i] === null) { tab[i] = h; return; }
      if (i + LINEAR_PROBES <= m) {
        for (let j = 1; j <= LINEAR_PROBES; j++) if (tab[i + j] === null) { tab[i + j] = h; return; }
      }
      perturb = Math.floor(perturb / 2 ** PERTURB_SHIFT);
      i = (i * 5 + 1 + perturb) & m;
    }
  };
  const resize = (minused: number) => {
    let size = 8;
    while (size <= minused) size <<= 1;
    const old = table;
    table = new Array(size).fill(null);
    mask = size - 1;
    for (const h of old) if (h !== null) insertClean(table, mask, h);
    fill = used;
  };
  for (const h of items) {
    if (!(Number.isInteger(h) && h >= 0)) throw new Error('pySetOrder: 음이 아닌 정수만');
    let perturb = h;
    let i = h & mask;
    let found = false;
    let slot = -1;
    for (;;) {
      let probes = i + LINEAR_PROBES <= mask ? LINEAR_PROBES : 0;
      let k = i;
      for (;;) {
        if (table[k] === null) { slot = k; break; }
        if (table[k] === h) { found = true; break; }
        if (probes-- <= 0) break;
        k++;
      }
      if (found || slot >= 0) break;
      perturb = Math.floor(perturb / 2 ** PERTURB_SHIFT);
      i = (i * 5 + 1 + perturb) & mask;
    }
    if (found) continue;
    table[slot] = h;
    fill++;
    used++;
    if (fill * 5 >= mask * 3) resize(used > 50000 ? used * 2 : used * 4);
  }
  return table.filter((h): h is number => h !== null);
}
