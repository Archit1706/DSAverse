/* Dijkstra, A* and greedy best-first search on a grid: one loop, three ways to
   order the frontier. Entering a cell costs 1, or MUD on a muddy cell. */

export const MUD = 4;
export const ALGORITHMS = {
    astar: { name: 'A*', priority: (g, h) => g + h, rule: 'f = g + h' },
    dijkstra: { name: 'Dijkstra', priority: (g) => g, rule: 'g only' },
    greedy: { name: 'Greedy best-first', priority: (_g, h) => h, rule: 'h only' },
};

/** Rows of text: '#' wall, '~' mud, 'S' start, 'G' goal, anything else open. */
export function parseGrid(rows) {
    const grid = { rows: rows.length, cols: rows[0].length, cost: [], start: 0, goal: 0 };
    rows.join('').split('').forEach((c, i) => {
        grid.cost.push(c === '#' ? Infinity : c === '~' ? MUD : 1);
        if (c === 'S') grid.start = i;
        if (c === 'G') grid.goal = i;
    });
    return grid;
}

/** A random grid whose goal can be reached. `rand` returns numbers in [0, 1). */
export function randomGrid(rand, rows = 9, cols = 14, walls = 0.24, mud = 0.16) {
    for (;;) {
        const grid = { rows, cols, start: cols * (rows >> 1) + 1, goal: cols * (rows >> 1) + cols - 2, cost: [] };
        for (let i = 0; i < rows * cols; i++) {
            const r = rand();
            grid.cost.push(i === grid.start || i === grid.goal ? 1 : r < walls ? Infinity : r < walls + mud ? MUD : 1);
        }
        if (search(grid, 'dijkstra').path) return grid;
    }
}

export function neighbours(grid, i) {
    const r = Math.floor(i / grid.cols), c = i % grid.cols, out = [];
    if (r > 0) out.push(i - grid.cols);
    if (c < grid.cols - 1) out.push(i + 1);
    if (r < grid.rows - 1) out.push(i + grid.cols);
    if (c > 0) out.push(i - 1);
    return out.filter((j) => grid.cost[j] !== Infinity);
}

/** Manhattan distance: never more than the true cost, since a step costs at least 1. */
export const heuristic = (grid, i) =>
    Math.abs(Math.floor(i / grid.cols) - Math.floor(grid.goal / grid.cols)) + Math.abs((i % grid.cols) - (grid.goal % grid.cols));

/** Runs a search. `onExpand` sees each cell as it is taken off the frontier. */
export function search(grid, algorithm, onExpand = null) {
    const { priority } = ALGORITHMS[algorithm];
    const g = new Map([[grid.start, 0]]);
    const parent = new Map();
    const closed = new Set();
    const open = new Set([grid.start]);
    const p = (i) => priority(g.get(i), heuristic(grid, i));
    while (open.size) {
        let cur = null;
        // Lowest priority first; ties go to the cell nearer the goal, then to the lower index.
        for (const i of open) {
            if (cur === null) { cur = i; continue; }
            const d = p(i) - p(cur) || heuristic(grid, i) - heuristic(grid, cur) || i - cur;
            if (d < 0) cur = i;
        }
        open.delete(cur);
        closed.add(cur);
        if (cur !== grid.goal) {
            for (const j of neighbours(grid, cur)) {
                const ng = g.get(cur) + grid.cost[j];
                // Greedy never revisits; the other two reopen a cell if a cheaper way appears.
                if (g.has(j) && (algorithm === 'greedy' || ng >= g.get(j))) continue;
                g.set(j, ng);
                parent.set(j, cur);
                closed.delete(j);
                open.add(j);
            }
        }
        onExpand?.({ cur, g, open, closed });
        if (cur === grid.goal) {
            const path = [cur];
            while (parent.has(path[0])) path.unshift(parent.get(path[0]));
            return { path, cost: g.get(cur), expanded: closed.size };
        }
    }
    return { path: null, cost: Infinity, expanded: closed.size };
}

export function generateSteps(grid, algorithm) {
    const { name, rule } = ALGORITHMS[algorithm];
    const steps = [{
        phase: 'start', current: null, g: {}, open: [grid.start], closed: [], path: [],
        explanation: `${name} repeatedly takes the most promising cell off the frontier, judged by ${rule}. Here g is the cost paid so far and h is the straight count of rows and columns left to the goal.`,
    }];
    const result = search(grid, algorithm, ({ cur, g, open, closed }) => {
        const gc = g.get(cur), h = heuristic(grid, cur);
        const why = { astar: `f = ${gc} + ${h} = ${gc + h} is the lowest on the frontier`, dijkstra: `g = ${gc} is the lowest on the frontier`, greedy: `h = ${h} is the lowest on the frontier` }[algorithm];
        steps.push({
            phase: cur === grid.goal ? 'goal' : 'expand', current: cur, g: Object.fromEntries(g), open: [...open], closed: [...closed], path: [],
            explanation: cur === grid.goal
                ? `The goal itself comes off the frontier, with cost ${gc}. ${algorithm === 'greedy' ? 'Greedy stops here, but nothing guarantees this route is the cheapest.' : 'Everything still waiting has at least this priority, so no cheaper route is left to find.'}`
                : `Expand the cell in row ${Math.floor(cur / grid.cols) + 1}, column ${(cur % grid.cols) + 1}: ${why}.`,
        });
    });
    const last = steps[steps.length - 1];
    steps.push({
        ...last, phase: 'done', current: null, path: result.path ?? [],
        explanation: result.path
            ? `${name} expanded ${result.expanded} cells and found a route of cost ${result.cost}. Switch algorithm on the same map to compare.`
            : `The frontier is empty: the goal cannot be reached after ${result.expanded} cells.`,
    });
    return steps;
}
