// The measurements quoted on /compare/<slug>, and the claims written round them.
import { existsSync } from 'node:fs';
import { checker } from '../lib/harness.mjs';
import { createRng } from '../../lib/random.js';
import { COMPARISONS } from '../../data/comparisons.js';
import { kruskal, mergeSort, prim, quickSort, randomGraph, runComparison, traverse } from '../../lib/comparisonRuns.js';

const { ok, clean, done } = checker('comparisons');
const rng = createRng(2);

for (let t = 0; t < 400; t++) {
    const a = Array.from({ length: rng.int(0, 60) }, () => rng.int(0, 40));
    const want = [...a].sort((x, y) => x - y).join();
    ok(quickSort(a, 'last', rng.next).sorted.join() === want, 'quick sort, last pivot');
    ok(quickSort(a, 'random', rng.next).sorted.join() === want, 'quick sort, random pivot');
    ok(mergeSort(a).sorted.join() === want, 'merge sort');
}
// Both spanning trees against exhaustive search over edge subsets.
for (let t = 0; t < 60; t++) {
    const n = rng.int(2, 6), edges = randomGraph(n, rng.int(0, 5), rng.next);
    let best = Infinity;
    for (let m = 0; m < 1 << edges.length; m++) {
        const pick = edges.filter((_, i) => (m >> i) & 1);
        if (pick.length !== n - 1) continue;
        const seen = new Set([0]);
        for (let grew = true; grew;) { grew = false; for (const [u, v] of pick) if (seen.has(u) !== seen.has(v)) { seen.add(u).add(v); grew = true; } }
        if (seen.size === n) best = Math.min(best, pick.reduce((s, e) => s + e[2], 0));
    }
    ok(prim(n, edges).weight === best && kruskal(n, edges).weight === best, `spanning tree ${best}`);
}
const line = (i) => [i - 1, i + 1].filter((j) => j >= 0 && j < 9);
ok(traverse(line, 0, 8, 'bfs').length === 8 && traverse(line, 0, 8, 'dfs').length === 8, 'a line has one path');

const slugs = new Set();
for (const c of COMPARISONS) {
    ok(!slugs.has(c.slug), 'unique slug'); slugs.add(c.slug);
    ok(c.heading.length <= 62, `${c.slug}: heading ${c.heading.length}`);
    ok(c.description.length >= 100 && c.description.length <= 165, `${c.slug}: description ${c.description.length}`);
    for (const side of [c.a, c.b]) { ok(existsSync(`app${side.route}/page.js`), side.route); ok(side.when.length === 3, 'three uses'); }
    ok(c.rows.every((r) => r.length === 3 && r.every(clean)), `${c.slug}: rows`);
    const run = runComparison(c.run);
    if (run) { ok(run.rows.every((r) => r.length === run.head.length && r.every(clean)), `${c.slug}: run`); ok(clean(run.reading) && clean(run.setup), run.reading); }
}
const rows = (id) => runComparison(id).rows, num = (s) => Number(s.replace(/[^\d.]/g, ''));
const [length] = rows('bfs-dfs'); ok(num(length[1]) < num(length[2]), 'BFS paths are shorter');
const [random, sorted] = rows('quick-merge'); ok(num(random[3]) < num(random[1]) && num(sorted[3]) < num(random[3]) && sorted[1] === '499,500', 'merge sort compares least');
const [expanded, cost] = rows('dijkstra-astar'); ok(num(expanded[2]) < num(expanded[1]) && num(expanded[3]) < num(expanded[2]) && cost[1] === cost[2] && num(cost[3]) > num(cost[2]), 'A* order');
ok(runComparison('dijkstra-astar').reading.includes('all 100 maps'), 'A* always matches Dijkstra');
const mst = rows('prim-kruskal'); ok(num(mst[0][2]) < num(mst[0][1]) && num(mst[2][2]) > num(mst[2][1]) && mst.every((r) => r[3].startsWith('Both')), 'Kruskal sparse, Prim dense');
done();
