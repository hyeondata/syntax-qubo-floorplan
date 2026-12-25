// Iterative left-right planarity and face enumeration.
// Nodes are integers. Map iteration order == Python dict insertion order, including
// "delete then re-insert moves to the end".

export type Edge = [number, number];

// ---------------------------------------------------------------- Graph

export class Graph {
  adj: Map<number, Map<number, true>> = new Map();

  addNode(n: number): void {
    if (!this.adj.has(n)) this.adj.set(n, new Map());
  }

  addNodesFrom(ns: Iterable<number>): void {
    for (const n of ns) this.addNode(n);
  }

  addEdge(u: number, v: number): void {
    this.addNode(u);
    this.addNode(v);
    this.adj.get(u)!.set(v, true);
    this.adj.get(v)!.set(u, true);
  }

  addEdgesFrom(es: Iterable<readonly [number, number]>): void {
    for (const [u, v] of es) this.addEdge(u, v);
  }

  removeEdge(u: number, v: number): void {
    const au = this.adj.get(u);
    if (!au || !au.has(v)) throw new Error(`The edge ${u}-${v} is not in the graph`);
    au.delete(v);
    if (u !== v) this.adj.get(v)!.delete(u);
  }

  removeNode(n: number): void {
    const nbrs = this.adj.get(n);
    if (!nbrs) throw new Error(`The node ${n} is not in the graph.`);
    for (const u of [...nbrs.keys()]) this.adj.get(u)!.delete(n);
    this.adj.delete(n);
  }

  hasNode(n: number): boolean {
    return this.adj.has(n);
  }

  hasEdge(u: number, v: number): boolean {
    const a = this.adj.get(u);
    return a !== undefined && a.has(v);
  }

  neighbors(n: number): number[] {
    const a = this.adj.get(n);
    if (!a) throw new Error(`The node ${n} is not in the graph.`);
    return [...a.keys()];
  }

  nodes(): number[] {
    return [...this.adj.keys()];
  }

  order(): number {
    return this.adj.size;
  }

  // Graph.edges iteration: each undirected edge once, as (n, nbr) in first-seen order.
  edges(): Edge[] {
    const out: Edge[] = [];
    const seen = new Set<number>();
    for (const [n, nbrs] of this.adj) {
      for (const nbr of nbrs.keys()) if (!seen.has(nbr)) out.push([n, nbr]);
      seen.add(n);
    }
    return out;
  }

  size(): number {
    return this.edges().length;
  }

  // Graph.copy(): add_nodes_from then add_edges_from over (u, v) for every adjacency entry,
  // so the copy's neighbor orders can differ from the original's.
  copy(): Graph {
    const g = new Graph();
    g.addNodesFrom(this.adj.keys());
    for (const [u, nbrs] of this.adj) for (const v of nbrs.keys()) g.addEdge(u, v);
    return g;
  }
}

// ---------------------------------------------------------------- PlanarEmbedding

interface HalfEdge {
  cw: number;
  ccw: number;
}

function lastKey<T>(m: Map<number, T>): number | null {
  let last: number | null = null;
  for (const k of m.keys()) last = k;
  return last;
}

export class PlanarEmbedding {
  succ: Map<number, Map<number, HalfEdge>> = new Map();
  pred: Map<number, Map<number, HalfEdge>> = new Map();

  addNode(n: number): void {
    if (!this.succ.has(n)) {
      this.succ.set(n, new Map());
      this.pred.set(n, new Map());
    }
  }

  addNodesFrom(ns: Iterable<number>): void {
    for (const n of ns) this.addNode(n);
  }

  nodes(): number[] {
    return [...this.succ.keys()];
  }

  hasNode(n: number): boolean {
    return this.succ.has(n);
  }

  // DiGraph.add_edge(u, v, cw=, ccw=): adds missing nodes, keeps position of an existing edge.
  private rawAddEdge(u: number, v: number, cw: number, ccw: number): void {
    this.addNode(u);
    this.addNode(v);
    const prev = this.succ.get(u)!.get(v);
    const d: HalfEdge = prev ?? { cw, ccw };
    d.cw = cw;
    d.ccw = ccw;
    this.succ.get(u)!.set(v, d);
    this.pred.get(v)!.set(u, d);
  }

  // emb[a][b]: the {cw, ccw} attributes of the half-edge (KeyError if absent).
  halfEdge(a: number, b: number): HalfEdge {
    const s = this.succ.get(a);
    const d = s?.get(b);
    if (!d) throw new Error(`KeyError: half-edge (${a}, ${b})`);
    return d;
  }

  // DiGraph.edges iteration: every half-edge in node order, then successor order.
  edges(): Edge[] {
    const out: Edge[] = [];
    for (const [n, nbrs] of this.succ) for (const nbr of nbrs.keys()) out.push([n, nbr]);
    return out;
  }

  neighborsCwOrder(v: number): number[] {
    const succs = this.succ.get(v);
    if (!succs) throw new Error(`KeyError: ${v}`);
    if (succs.size === 0) return [];
    const start = lastKey(succs)!;
    const out = [start];
    let cur = succs.get(start)!.cw;
    while (start !== cur) {
      out.push(cur);
      cur = succs.get(cur)!.cw;
    }
    return out;
  }

  addHalfEdge(
    start: number,
    end: number,
    opts: { cw?: number | null; ccw?: number | null } = {},
  ): void {
    const cw = opts.cw ?? null;
    const ccw = opts.ccw ?? null;
    const succs = this.succ.get(start);
    if (succs && succs.size > 0) {
      const leftmost = lastKey(succs)!;
      let moveLeftmostToEnd: boolean;
      if (cw !== null) {
        if (!succs.has(cw)) throw new Error("Invalid clockwise reference node.");
        if (ccw !== null) throw new Error("Only one of cw/ccw can be specified.");
        const refCcw = succs.get(cw)!.ccw;
        this.rawAddEdge(start, end, cw, refCcw);
        succs.get(refCcw)!.cw = end;
        succs.get(cw)!.ccw = end;
        moveLeftmostToEnd = cw !== leftmost;
      } else if (ccw !== null) {
        if (!succs.has(ccw)) throw new Error("Invalid counterclockwise reference node.");
        const refCw = succs.get(ccw)!.cw;
        this.rawAddEdge(start, end, refCw, ccw);
        succs.get(refCw)!.ccw = end;
        succs.get(ccw)!.cw = end;
        moveLeftmostToEnd = true;
      } else {
        throw new Error("Node already has out-half-edge(s), either cw or ccw reference node required.");
      }
      if (moveLeftmostToEnd) {
        const d = succs.get(leftmost)!;
        succs.delete(leftmost);
        succs.set(leftmost, d);
      }
    } else {
      if (cw !== null || ccw !== null) throw new Error("Invalid reference node.");
      this.rawAddEdge(start, end, end, end);
    }
  }

  addHalfEdgeFirst(start: number, end: number): void {
    const succs = this.succ.get(start);
    const leftmost = succs && succs.size > 0 ? lastKey(succs) : null;
    this.addHalfEdge(start, end, { cw: leftmost });
  }

  removeNode(n: number): void {
    const preds = this.pred.get(n);
    if (!preds) throw new Error(`The node ${n} is not in the planar embedding.`);
    for (const u of [...preds.keys()]) {
      const succsU = this.succ.get(u)!;
      const un = succsU.get(n);
      if (!un) throw new Error(`The node ${n} is not in the planar embedding.`);
      const unCw = un.cw;
      const unCcw = un.ccw;
      succsU.delete(n);
      this.pred.get(u)!.delete(n);
      if (n !== unCw) {
        succsU.get(unCw)!.ccw = unCcw;
        succsU.get(unCcw)!.cw = unCw;
      }
    }
    this.succ.delete(n);
    this.pred.delete(n);
  }

  nextFaceHalfEdge(v: number, w: number): Edge {
    return [w, this.halfEdge(w, v).ccw];
  }

  // markHalfEdges holds keys "u,v" (see heKey).
  traverseFace(v: number, w: number, markHalfEdges?: Set<string>): number[] {
    const mark = markHalfEdges ?? new Set<string>();
    const face = [v];
    mark.add(heKey(v, w));
    let prev = v;
    let cur = w;
    const incoming = this.halfEdge(v, w).cw;
    while (cur !== v || prev !== incoming) {
      face.push(cur);
      [prev, cur] = this.nextFaceHalfEdge(prev, cur);
      const k = heKey(prev, cur);
      if (mark.has(k)) throw new Error("Bad planar embedding. Impossible face.");
      mark.add(k);
    }
    return face;
  }
}

export function heKey(u: number, v: number): string {
  return `${u},${v}`;
}

export function facesOf(emb: PlanarEmbedding): number[][] {
  const seen = new Set<string>();
  const out: number[][] = [];
  for (const [u, v] of emb.edges()) {
    if (seen.has(heKey(u, v))) continue;
    out.push(emb.traverseFace(u, v, seen));
  }
  return out;
}

// ---------------------------------------------------------------- LRPlanarity

// Python edge tuples / None used as dict keys.
function ek(e: Edge | null): string {
  return e === null ? "null" : `${e[0]},${e[1]}`;
}

function edgeEq(a: Edge | null, b: Edge | null): boolean {
  if (a === null || b === null) return a === b;
  return a[0] === b[0] && a[1] === b[1];
}

class Interval {
  low: Edge | null;
  high: Edge | null;
  constructor(low: Edge | null = null, high: Edge | null = null) {
    this.low = low;
    this.high = high;
  }
  empty(): boolean {
    return this.low === null && this.high === null;
  }
  copy(): Interval {
    return new Interval(this.low, this.high);
  }
  conflicting(b: Edge, st: LRPlanarity): boolean {
    return !this.empty() && st.lp(this.high) > st.lp(b);
  }
}

// networkx declares ConflictPair(left=Interval(), right=Interval()): the default Interval
// objects are created once and SHARED by every ConflictPair built without that argument
// (and may be mutated in place). Reproduce that exactly.
const DEFAULT_LEFT = new Interval();
const DEFAULT_RIGHT = new Interval();

class ConflictPair {
  left: Interval;
  right: Interval;
  constructor(left?: Interval, right?: Interval) {
    this.left = left === undefined ? DEFAULT_LEFT : left;
    this.right = right === undefined ? DEFAULT_RIGHT : right;
  }
  swap(): void {
    const t = this.left;
    this.left = this.right;
    this.right = t;
  }
  lowest(st: LRPlanarity): number {
    if (this.left.empty()) return st.lp(this.right.low);
    if (this.right.empty()) return st.lp(this.left.low);
    return Math.min(st.lp(this.left.low), st.lp(this.right.low));
  }
}

function top(l: ConflictPair[]): ConflictPair | null {
  return l.length === 0 ? null : l[l.length - 1];
}

class LRPlanarity {
  G: Graph;
  roots: number[] = [];
  height = new Map<number, number | null>();
  lowpt = new Map<string, number>();
  lowpt2 = new Map<string, number>();
  nestingDepth = new Map<string, number>();
  parentEdge = new Map<number, Edge | null>();
  // oriented DFS graph: successor dicts in insertion order
  dgNodes: number[];
  dg = new Map<number, Map<number, true>>();
  adjs = new Map<number, number[]>();
  orderedAdjs = new Map<number, number[]>();
  ref = new Map<string, Edge | null>();
  side = new Map<string, number>();
  S: ConflictPair[] = [];
  stackBottom = new Map<string, ConflictPair | null>();
  lowptEdge = new Map<string, Edge>();
  leftRef = new Map<number, number>();
  rightRef = new Map<number, number>();
  embedding = new PlanarEmbedding();

  constructor(G: Graph) {
    this.G = new Graph();
    this.G.addNodesFrom(G.nodes());
    for (const e of G.edges()) if (e[0] !== e[1]) this.G.addEdge(e[0], e[1]);
    this.dgNodes = G.nodes();
    for (const n of this.dgNodes) this.dg.set(n, new Map());
  }

  lp(e: Edge | null): number {
    const v = this.lowpt.get(ek(e));
    if (v === undefined) throw new Error(`KeyError lowpt ${ek(e)}`);
    return v;
  }

  h(v: number): number | null {
    return this.height.get(v) ?? null;
  }
  hh(v: number): number {
    return this.height.get(v) as number;
  }
  pe(v: number): Edge | null {
    return this.parentEdge.get(v) ?? null;
  }
  getRef(e: Edge | null): Edge | null {
    return this.ref.get(ek(e)) ?? null;
  }
  getSide(e: Edge | null): number {
    return this.side.get(ek(e)) ?? 1;
  }
  inDG(v: number, w: number): boolean {
    return this.dg.get(v)!.has(w);
  }
  nd(v: number, x: number): number {
    return this.nestingDepth.get(`${v},${x}`)!;
  }

  dgEdges(): Edge[] {
    const out: Edge[] = [];
    for (const n of this.dgNodes) for (const w of this.dg.get(n)!.keys()) out.push([n, w]);
    return out;
  }

  lrPlanarity(): PlanarEmbedding | null {
    const order = this.G.order();
    if (order > 2 && this.G.size() > 3 * order - 6) return null;

    for (const v of this.G.nodes()) this.adjs.set(v, this.G.neighbors(v));

    for (const v of this.G.nodes()) {
      if (this.h(v) === null) {
        this.height.set(v, 0);
        this.roots.push(v);
        this.dfsOrientation(v);
      }
    }

    for (const v of this.dgNodes) {
      this.orderedAdjs.set(
        v,
        [...this.dg.get(v)!.keys()].sort((a, b) => this.nd(v, a) - this.nd(v, b)),
      );
    }
    for (const v of this.roots) if (!this.dfsTesting(v)) return null;

    for (const e of this.dgEdges()) {
      this.nestingDepth.set(ek(e), this.sign(e) * this.nestingDepth.get(ek(e))!);
    }

    this.embedding.addNodesFrom(this.dgNodes);
    for (const v of this.dgNodes) {
      const oa = [...this.dg.get(v)!.keys()].sort((a, b) => this.nd(v, a) - this.nd(v, b));
      this.orderedAdjs.set(v, oa);
      let previous: number | null = null;
      for (const w of oa) {
        this.embedding.addHalfEdge(v, w, { ccw: previous });
        previous = w;
      }
    }

    for (const v of this.roots) this.dfsEmbedding(v);
    return this.embedding;
  }

  dfsOrientation(v0: number): void {
    const stack = [v0];
    const ind = new Map<number, number>();
    const skipInit = new Set<string>();
    while (stack.length) {
      const v = stack.pop()!;
      const e = this.pe(v);
      const start = ind.get(v) ?? 0;
      const lst = this.adjs.get(v)!.slice(start);
      for (const w of lst) {
        const vw: Edge = [v, w];
        const kvw = ek(vw);
        if (!skipInit.has(kvw)) {
          if (this.inDG(v, w) || this.inDG(w, v)) {
            ind.set(v, (ind.get(v) ?? 0) + 1);
            continue;
          }
          this.dg.get(v)!.set(w, true);
          this.lowpt.set(kvw, this.hh(v));
          this.lowpt2.set(kvw, this.hh(v));
          if (this.h(w) === null) {
            this.parentEdge.set(w, vw);
            this.height.set(w, this.hh(v) + 1);
            stack.push(v);
            stack.push(w);
            skipInit.add(kvw);
            break;
          } else {
            this.lowpt.set(kvw, this.hh(w));
          }
        }
        this.nestingDepth.set(kvw, 2 * this.lowpt.get(kvw)!);
        if (this.lowpt2.get(kvw)! < this.hh(v)) this.nestingDepth.set(kvw, this.nestingDepth.get(kvw)! + 1);

        if (e !== null) {
          const ke = ek(e);
          const lvw = this.lowpt.get(kvw)!;
          const le = this.lowpt.get(ke)!;
          if (lvw < le) {
            this.lowpt2.set(ke, Math.min(le, this.lowpt2.get(kvw)!));
            this.lowpt.set(ke, lvw);
          } else if (lvw > le) {
            this.lowpt2.set(ke, Math.min(this.lowpt2.get(ke)!, lvw));
          } else {
            this.lowpt2.set(ke, Math.min(this.lowpt2.get(ke)!, this.lowpt2.get(kvw)!));
          }
        }
        ind.set(v, (ind.get(v) ?? 0) + 1);
      }
    }
  }

  dfsTesting(v0: number): boolean {
    const stack = [v0];
    const ind = new Map<number, number>();
    const skipInit = new Set<string>();
    while (stack.length) {
      const v = stack.pop()!;
      const e = this.pe(v);
      let skipFinal = false;
      const oa = this.orderedAdjs.get(v)!;
      const lst = oa.slice(ind.get(v) ?? 0);
      for (const w of lst) {
        const ei: Edge = [v, w];
        const kei = ek(ei);
        if (!skipInit.has(kei)) {
          this.stackBottom.set(kei, top(this.S));
          if (edgeEq(ei, this.pe(w))) {
            stack.push(v);
            stack.push(w);
            skipInit.add(kei);
            skipFinal = true;
            break;
          } else {
            this.lowptEdge.set(kei, ei);
            this.S.push(new ConflictPair(undefined, new Interval(ei, ei)));
          }
        }
        if (this.lowpt.get(kei)! < this.hh(v)) {
          if (w === oa[0]) {
            this.lowptEdge.set(ek(e), this.lowptEdge.get(kei)!);
          } else if (!this.addConstraints(ei, e)) {
            return false;
          }
        }
        ind.set(v, (ind.get(v) ?? 0) + 1);
      }
      if (!skipFinal) {
        if (e !== null) this.removeBackEdges(e);
      }
    }
    return true;
  }

  addConstraints(ei: Edge, e: Edge | null): boolean {
    const P = new ConflictPair();
    const le = this.lp(e);
    for (;;) {
      const Q = this.S.pop()!;
      if (!Q.left.empty()) Q.swap();
      if (!Q.left.empty()) return false;
      if (this.lp(Q.right.low) > le) {
        if (P.right.empty()) {
          P.right = Q.right.copy();
        } else {
          this.ref.set(ek(P.right.low), Q.right.high);
        }
        P.right.low = Q.right.low;
      } else {
        const lte = this.lowptEdge.get(ek(e));
        if (lte === undefined) throw new Error("KeyError lowpt_edge");
        this.ref.set(ek(Q.right.low), lte);
      }
      if (top(this.S) === this.stackBottom.get(ek(ei))) break;
    }
    for (;;) {
      const t = top(this.S)!;
      if (!(t.left.conflicting(ei, this) || t.right.conflicting(ei, this))) break;
      const Q = this.S.pop()!;
      if (Q.right.conflicting(ei, this)) Q.swap();
      if (Q.right.conflicting(ei, this)) return false;
      this.ref.set(ek(P.right.low), Q.right.high);
      if (Q.right.low !== null) P.right.low = Q.right.low;
      if (P.left.empty()) {
        P.left = Q.left.copy();
      } else {
        this.ref.set(ek(P.left.low), Q.left.high);
      }
      P.left.low = Q.left.low;
    }
    if (!(P.left.empty() && P.right.empty())) this.S.push(P);
    return true;
  }

  removeBackEdges(e: Edge): void {
    const u = e[0];
    while (this.S.length > 0 && top(this.S)!.lowest(this) === this.hh(u)) {
      const P = this.S.pop()!;
      if (P.left.low !== null) this.side.set(ek(P.left.low), -1);
    }
    if (this.S.length > 0) {
      const P = this.S.pop()!;
      while (P.left.high !== null && P.left.high[1] === u) P.left.high = this.getRef(P.left.high);
      if (P.left.high === null && P.left.low !== null) {
        this.ref.set(ek(P.left.low), P.right.low);
        this.side.set(ek(P.left.low), -1);
        P.left.low = null;
      }
      while (P.right.high !== null && P.right.high[1] === u) P.right.high = this.getRef(P.right.high);
      if (P.right.high === null && P.right.low !== null) {
        this.ref.set(ek(P.right.low), P.left.low);
        this.side.set(ek(P.right.low), -1);
        P.right.low = null;
      }
      this.S.push(P);
    }
    if (this.lp(e) < this.hh(u)) {
      const t = top(this.S)!;
      const hl = t.left.high;
      const hr = t.right.high;
      if (hl !== null && (hr === null || this.lp(hl) > this.lp(hr))) this.ref.set(ek(e), hl);
      else this.ref.set(ek(e), hr);
    }
  }

  dfsEmbedding(v0: number): void {
    const stack = [v0];
    const ind = new Map<number, number>();
    while (stack.length) {
      const v = stack.pop()!;
      const lst = this.orderedAdjs.get(v)!.slice(ind.get(v) ?? 0);
      for (const w of lst) {
        ind.set(v, (ind.get(v) ?? 0) + 1);
        const ei: Edge = [v, w];
        if (edgeEq(ei, this.pe(w))) {
          this.embedding.addHalfEdgeFirst(w, v);
          this.leftRef.set(v, w);
          this.rightRef.set(v, w);
          stack.push(v);
          stack.push(w);
          break;
        } else if (this.getSide(ei) === 1) {
          this.embedding.addHalfEdge(w, v, { ccw: this.rightRef.get(w) });
        } else {
          this.embedding.addHalfEdge(w, v, { cw: this.leftRef.get(w) });
          this.leftRef.set(w, v);
        }
      }
    }
  }

  sign(e0: Edge): number {
    const stack: Edge[] = [e0];
    const oldRef = new Map<string, Edge | null>();
    let e: Edge = e0;
    while (stack.length) {
      e = stack.pop()!;
      const r = this.getRef(e);
      if (r !== null) {
        stack.push(e);
        stack.push(r);
        oldRef.set(ek(e), r);
        this.ref.set(ek(e), null);
      } else {
        const k = ek(e);
        this.side.set(k, this.getSide(e) * this.getSide(oldRef.get(k) ?? null));
      }
    }
    return this.getSide(e);
  }
}

export function checkPlanarity(G: Graph): [boolean, PlanarEmbedding | null] {
  const emb = new LRPlanarity(G).lrPlanarity();
  return emb === null ? [false, null] : [true, emb];
}
