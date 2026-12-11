/**
 * Safety-aware routing (presentation slide 35), pure and unit tested.
 *   cost = length x (1 + lambda x risk),  risk = 1 - score / 100
 *   lambda = 0 -> fastest (shortest),  lambda = 1 -> safer.
 * A* with the straight-line distance as heuristic: admissible because every edge costs at least its length.
 */
export type Edge = { id: number; from: number; to: number; lengthM: number; score: number | null; oneWay: boolean; coords: [number, number][] };
export type NodePos = Map<number, [number, number]>;              // node id -> [lat, lng]
export type Path = { edges: { edge: Edge; forward: boolean }[]; lengthM: number; cost: number };

export const DEFAULT_SCORE = 50;   // segments without a score yet count as "moderate", never as safe
export const risk = (score: number | null) => 1 - (score ?? DEFAULT_SCORE) / 100;
export const edgeCost = (e: Edge, lambda: number) => e.lengthM * (1 + lambda * risk(e.score));

export function haversineM(a: [number, number], b: [number, number]) {
  const R = 6371000; const t = (d: number) => (d * Math.PI) / 180;
  const h = Math.sin(t(b[0] - a[0]) / 2) ** 2 + Math.cos(t(a[0])) * Math.cos(t(b[0])) * Math.sin(t(b[1] - a[1]) / 2) ** 2;
  return 2 * R * Math.asin(Math.sqrt(h));
}

/** Small binary heap keyed by f-score. */
class Heap {
  private a: [number, number][] = [];
  get size() { return this.a.length; }
  push(k: number, v: number) {
    const a = this.a; a.push([k, v]); let i = a.length - 1;
    while (i > 0) { const p = (i - 1) >> 1; if (a[p][0] <= a[i][0]) break; [a[p], a[i]] = [a[i], a[p]]; i = p; }
  }
  pop(): [number, number] | undefined {
    const a = this.a; if (!a.length) return undefined; const top = a[0]; const last = a.pop()!;
    if (a.length) { a[0] = last; let i = 0; for (;;) { const l = 2 * i + 1, r = l + 1; let m = i;
      if (l < a.length && a[l][0] < a[m][0]) m = l; if (r < a.length && a[r][0] < a[m][0]) m = r; if (m === i) break; [a[m], a[i]] = [a[i], a[m]]; i = m; } }
    return top;
  }
}

export function buildAdjacency(edges: Edge[]) {
  const adj = new Map<number, { edge: Edge; next: number; forward: boolean }[]>();
  const add = (n: number, x: { edge: Edge; next: number; forward: boolean }) => { const l = adj.get(n); if (l) l.push(x); else adj.set(n, [x]); };
  for (const e of edges) {
    add(e.from, { edge: e, next: e.to, forward: true });
    if (!e.oneWay) add(e.to, { edge: e, next: e.from, forward: false });
  }
  return adj;
}

export function shortestPath(edges: Edge[], nodes: NodePos, start: number, goal: number, lambda: number, adj = buildAdjacency(edges)): Path | null {
  if (start === goal) return { edges: [], lengthM: 0, cost: 0 };
  const goalPos = nodes.get(goal); if (!goalPos) return null;
  const h = (n: number) => { const p = nodes.get(n); return p ? haversineM(p, goalPos) : 0; };
  const g = new Map<number, number>([[start, 0]]);
  const prev = new Map<number, { node: number; edge: Edge; forward: boolean }>();
  const open = new Heap(); open.push(h(start), start);
  const closed = new Set<number>();
  while (open.size) {
    const [, n] = open.pop()!;
    if (closed.has(n)) continue;
    if (n === goal) break;
    closed.add(n);
    for (const x of adj.get(n) ?? []) {
      if (closed.has(x.next)) continue;
      const cand = g.get(n)! + edgeCost(x.edge, lambda);
      if (cand < (g.get(x.next) ?? Infinity)) { g.set(x.next, cand); prev.set(x.next, { node: n, edge: x.edge, forward: x.forward }); open.push(cand + h(x.next), x.next); }
    }
  }
  if (!prev.has(goal)) return null;
  const out: Path['edges'] = []; let cur = goal;
  while (cur !== start) { const p = prev.get(cur)!; out.push({ edge: p.edge, forward: p.forward }); cur = p.node; }
  out.reverse();
  return { edges: out, lengthM: out.reduce((s, x) => s + x.edge.lengthM, 0), cost: g.get(goal)! };
}

/** Geometry of a path in travel order, without duplicated joints. */
export function pathCoords(p: Path): [number, number][] {
  const pts: [number, number][] = [];
  for (const { edge, forward } of p.edges) {
    const c = forward ? edge.coords : [...edge.coords].reverse();
    for (const q of c) { const l = pts[pts.length - 1]; if (!l || l[0] !== q[0] || l[1] !== q[1]) pts.push(q); }
  }
  return pts;
}

/** Length-weighted average score and the weakest segment; null when no segment has a score yet. */
export function pathSafety(p: Path) {
  const scored = p.edges.filter((x) => x.edge.score !== null);
  if (!scored.length) return { avg: null as number | null, min: null as number | null, coverage: 0 };
  const len = scored.reduce((s, x) => s + x.edge.lengthM, 0);
  return {
    avg: Math.round((scored.reduce((s, x) => s + (x.edge.score as number) * x.edge.lengthM, 0) / len) * 10) / 10,
    min: Math.min(...scored.map((x) => x.edge.score as number)),
    coverage: Math.round((len / Math.max(p.lengthM, 1)) * 100) / 100,
  };
}

export const WALK_MPS = 1.33;     // about 4.8 km/h, same pace the app already uses for "walk minutes"
