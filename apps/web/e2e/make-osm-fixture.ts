/** Writes e2e/fixtures/osm-sample.json: an Overpass answer around the demo site (crossroads, T, roundabout, dual carriageway). */
import { writeFileSync } from 'node:fs';
import { localToLonLat } from '../src/map/geo';

const site = { lat: 52.2297, lon: 21.0122 };
let id = 1;
const els: unknown[] = [];
const way = (tags: Record<string, string>, pts: Array<[number, number]>) =>
  els.push({ type: 'way', id: id++, tags, geometry: pts.map(([x, y]) => localToLonLat(site, x, y)) });
const arcPts = (cx: number, cy: number, r: number, angs: number[]): Array<[number, number]> => angs.map((a) => [cx + r * Math.cos((a * Math.PI) / 180), cy + r * Math.sin((a * Math.PI) / 180)]);

// main street west–east through the scene, crossing a side street at the origin
way({ highway: 'tertiary', name: 'Długa', maxspeed: '50' }, [[-200, 0], [-60, 0], [0, 0]]);
way({ highway: 'tertiary', name: 'Długa', maxspeed: '50' }, [[0, 0], [50, 0], [85, 0]]);
way({ highway: 'residential', name: 'Krótka' }, [[0, -150], [0, -40], [0, 0], [3, 40], [10, 90], [20, 150]]);
// a T junction further west, skewed
way({ highway: 'residential', name: 'Kwiatowa' }, [[-90, 0], [-100, 40], [-115, 120]]);
// roundabout east of the crossroads: centre (110, 0), ring centre line radius 15
const s3 = (Math.asin(3.5 / 15) * 180) / Math.PI;
way({ highway: 'secondary', junction: 'roundabout' }, arcPts(110, 0, 15, [180, 210, 240, 270 - s3, 270, 270 + s3, 300, 330, 360]));
way({ highway: 'secondary', junction: 'roundabout' }, arcPts(110, 0, 15, [0, 30, 60, 90, 120, 150, 180]));
way({ highway: 'tertiary', name: 'Długa', maxspeed: '50' }, [[85, 0], [95, 0]]);
way({ highway: 'secondary', name: 'Okrężna' }, [[125, 0], [200, 5], [300, 10]]);
way({ highway: 'secondary', name: 'Okrężna' }, [[110, 15], [110, 120], [115, 220]]);
const [lx, ly] = arcPts(110, 0, 15, [270 - s3])[0];
const [rx, ry] = arcPts(110, 0, 15, [270 + s3])[0];
way({ highway: 'secondary', name: 'Okrężna', oneway: 'yes', lanes: '1' }, [[106.5, -200], [106.5, -40], [lx, ly]]);
way({ highway: 'secondary', name: 'Okrężna', oneway: 'yes', lanes: '1' }, [[rx, ry], [113.5, -40], [113.5, -200]]);
way({ highway: 'footway' }, [[20, 20], [60, 30]]);
writeFileSync(new URL('./fixtures/osm-sample.json', import.meta.url), JSON.stringify({ version: 0.6, elements: els }));
console.log('ways', els.length);
