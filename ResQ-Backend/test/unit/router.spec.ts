import { Edge, NodePos, edgeCost, pathCoords, pathSafety, shortestPath } from '../../src/routes/router';
import { chunk, isExpoToken } from '../../src/alerts/push.service';
import { alertText } from '../../src/alerts/dispatch.service';

// A square: 1 -> 2 -> 4 is short but scored 20; 1 -> 3 -> 4 is 30 % longer but scored 90.
const nodes: NodePos = new Map([[1, [23.7450, 90.3740]], [2, [23.7450, 90.3760]], [3, [23.7440, 90.3750]], [4, [23.7470, 90.3760]]]);
const E = (id: number, from: number, to: number, lengthM: number, score: number | null, oneWay = false): Edge =>
  ({ id, from, to, lengthM, score, oneWay, coords: [nodes.get(from)!, nodes.get(to)!] });
const edges = [E(1, 1, 2, 200, 20), E(2, 2, 4, 220, 20), E(3, 1, 3, 280, 90), E(4, 3, 4, 270, 90)];

describe('safety-aware routing (cost = length x (1 + lambda x risk))', () => {
  it('cost formula matches the slide example (1000 m score 45 -> 1550; 1300 m score 82 -> 1534)', () => {
    expect(edgeCost(E(9, 1, 2, 1000, 45), 1)).toBeCloseTo(1550); expect(edgeCost(E(9, 1, 2, 1300, 82), 1)).toBeCloseTo(1534);
    expect(edgeCost(E(9, 1, 2, 1000, 45), 0)).toBe(1000);
  });
  it('lambda 0 takes the shortest, lambda 1 the better-scored detour', () => {
    expect(shortestPath(edges, nodes, 1, 4, 0)!.edges.map((x) => x.edge.id)).toEqual([1, 2]);
    expect(shortestPath(edges, nodes, 1, 4, 1)!.edges.map((x) => x.edge.id)).toEqual([3, 4]);
  });
  it('unscored segments count as moderate (50), never as safe', () => {
    const p = shortestPath([E(1, 1, 2, 100, null), E(2, 2, 4, 100, null)], nodes, 1, 4, 1)!;
    expect(p.cost).toBeCloseTo(300); expect(pathSafety(p)).toEqual({ avg: null, min: null, coverage: 0 });
  });
  it('walks edges backwards and orients the geometry; respects one-way edges', () => {
    const p = shortestPath(edges, nodes, 4, 1, 0)!;
    expect(p.edges.map((x) => [x.edge.id, x.forward])).toEqual([[2, false], [1, false]]);
    expect(pathCoords(p)).toEqual([nodes.get(4), nodes.get(2), nodes.get(1)]);
    expect(shortestPath([E(1, 1, 2, 100, 50, true)], nodes, 2, 1, 0)).toBeNull();
  });
  it('length-weighted average score and the weakest stretch', () => {
    const p = shortestPath(edges, nodes, 1, 4, 0)!;
    expect(pathSafety(p)).toEqual({ avg: 20, min: 20, coverage: 1 });
  });
});

describe('alert delivery helpers', () => {
  it('recognises Expo push tokens and batches by 100', () => {
    expect(isExpoToken('ExponentPushToken[abc]')).toBe(true); expect(isExpoToken('ExpoPushToken[abc]')).toBe(true); expect(isExpoToken('fcm-raw-token')).toBe(false);
    expect(chunk(Array.from({ length: 250 }, (_, i) => i)).map((c) => c.length)).toEqual([100, 100, 50]);
  });
  it('alert text always names the person and points to 999', () => {
    expect(alertText.sosTitle('Nusrat')).toBe('SOS from Nusrat'); expect(alertText.sosBody('Nusrat')).toMatch(/999/);
  });
});
