// A* and Dijkstra against Bellman-Ford costs on random maps.
import { checker } from '../lib/harness.mjs';
import { createRng } from '../../lib/random.js';
import { ALGORITHMS, generateSteps, heuristic, neighbours, randomGrid, search } from '../../lib/visualizers/gridSearch.js';

const { ok, clean, done } = checker('a-star-search');

/** Cheapest cost from every cell to the goal, by relaxation. */
function costsToGoal(g) {
    const d = g.cost.map(() => Infinity);
    d[g.goal] = 0;
    for (let changed = true; changed;) {
        changed = false;
        for (let i = 0; i < d.length; i++) {
            if (g.cost[i] === Infinity) continue;
            for (const j of neighbours(g, i)) if (g.cost[j] + d[j] < d[i]) { d[i] = g.cost[j] + d[j]; changed = true; }
        }
    }
    return d;
}

const rng = createRng(9);
let fewer = 0, greedyWorse = 0;
const N = 400;
for (let t = 0; t < N; t++) {
    const g = randomGrid(rng.next);
    const d = costsToGoal(g);
    d.forEach((c, i) => c < Infinity && ok(heuristic(g, i) <= c, 'the heuristic never overestimates'));
    const r = Object.fromEntries(Object.keys(ALGORITHMS).map((k) => [k, search(g, k)]));
    ok(r.astar.cost === d[g.start], `A* cost ${r.astar.cost} want ${d[g.start]}`);
    ok(r.dijkstra.cost === d[g.start], 'Dijkstra cost');
    ok(r.greedy.cost >= d[g.start], 'greedy is never cheaper');
    ok(r.astar.expanded <= r.dijkstra.expanded, () => `A* expanded ${r.astar.expanded} > ${r.dijkstra.expanded}`);
    if (r.astar.expanded < r.dijkstra.expanded) fewer++;
    if (r.greedy.cost > r.astar.cost) greedyWorse++;
    for (const k of Object.keys(ALGORITHMS)) {
        const { path, cost } = r[k];
        ok(path[0] === g.start && path.at(-1) === g.goal, 'path ends');
        ok(path.slice(1).every((c, i) => neighbours(g, path[i]).includes(c)), 'path is connected');
        ok(path.slice(1).reduce((s, c) => s + g.cost[c], 0) === cost, `${k} path adds up to its cost`);
        const steps = generateSteps(g, k);
        ok(steps.every((s) => clean(s.explanation)), 'clean text');
        ok(steps.at(-1).path.length === path.length && steps.at(-1).explanation.includes(`${r[k].expanded} cells`), 'final step');
    }
}
ok(fewer > N * 0.9, `A* does less work on nearly every map (${fewer})`);
ok(greedyWorse > N * 0.2, `greedy often pays more (${greedyWorse})`);
const walled = { rows: 1, cols: 3, cost: [1, Infinity, 1], start: 0, goal: 2 };
ok(generateSteps(walled, 'astar').at(-1).explanation.includes('cannot be reached'), 'no route');
done(`A* smaller on ${fewer}/${N}`);
