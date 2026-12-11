// eslint-disable-next-line @typescript-eslint/no-var-requires
const osm = require('../../scripts/import-osm.js');

describe('OpenStreetMap importer helpers', () => {
  it('maps tags to categories; only public emergency services are pre-verified', () => {
    expect(osm.placeCategory({ amenity: 'police' })).toEqual({ code: 'POLICE', verified: true, kind: 'HELP' });
    expect(osm.placeCategory({ amenity: 'pharmacy' })).toEqual({ code: 'PHARMACY', verified: false, kind: 'HELP' });
    expect(osm.placeCategory({ shop: 'bakery' }).kind).toBe('ACTIVITY');
    expect(osm.placeCategory({ highway: 'bus_stop' }).code).toBe('BUS_STOP');
    expect(osm.placeCategory({ amenity: 'bench' })).toBeNull();
  });
  it('reads the simple opening_hours forms and refuses the rest', () => {
    expect(osm.parseHours('24/7')).toEqual({ is24h: true, rows: [] });
    expect(osm.parseHours('08:00-22:00').rows).toHaveLength(7);
    const r = osm.parseHours('Mo-Sa 09:00-21:00; Su 10:00-18:00').rows;
    expect(r).toHaveLength(7); expect(r.find((x: any) => x[0] === 0)).toEqual([0, '10:00', '18:00']);
    expect(osm.parseHours('Fr-Mo 9:00-17:00').rows.map((x: any) => x[0])).toEqual([5, 6, 0, 1]);
    expect(osm.parseHours('Mo-Fr 20:00-02:00')).toBeNull();
    expect(osm.parseHours('sunrise-sunset')).toBeNull();
  });
  it('splits ways at junctions and never makes a segment that starts and ends at one node', () => {
    const pos = new Map([[1, [0, 0]], [2, [0, 1]], [3, [0, 2]], [4, [1, 1]], [5, [2, 2]]]);
    const ways = [{ id: 1, nodes: [1, 2, 3], tags: {} }, { id: 2, nodes: [2, 4, 5], tags: {} }, { id: 3, nodes: [4, 5, 4], tags: {} }];
    const p = osm.splitWays(ways, pos).map((x: any) => x.nodes);
    expect(p).toEqual(expect.arrayContaining([[1, 2], [2, 3], [2, 4], [4, 5]]));
    expect(p.every((n: number[]) => n[0] !== n[n.length - 1])).toBe(true);
  });
  it('walkability and lighting', () => {
    expect(osm.walkable({ highway: 'footway' })).toBeTruthy(); expect(osm.walkable({ highway: 'motorway' })).toBeFalsy();
    expect(osm.walkable({ highway: 'service', access: 'private' })).toBeFalsy();
    expect(osm.lit({ lit: 'yes' })).toBe(true); expect(osm.lit({ lit: 'no' })).toBe(false); expect(osm.lit({})).toBeNull();
  });
});
