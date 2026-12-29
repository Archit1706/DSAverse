"use client";

import React, { useMemo, useState } from 'react';
import StepPage, { Choices, Panel } from '@/components/StepPage';
import { ALGORITHMS, MUD, generateSteps, heuristic, parseGrid, randomGrid, search } from '@/lib/visualizers/gridSearch';

const DEFAULT_GRID = parseGrid([
    '..............',
    '..............',
    '....~~~~~#....',
    '....~~~~~#....',
    '.S..~~~~~#..G.',
    '....~~~~~#....',
    '....######....',
    '..............',
    '..............',
]);

const quizQuestions = [
    {
        question: 'In f = g + h, what do g and h stand for?',
        options: ['g is the goal cost, h is the number of hops', 'g is cost so far, h is estimated cost to go', 'g is the graph size, h is the heap position', 'g is estimated cost to go, h is cost so far'],
        correct: 1,
        explanation: 'g is what has really been paid from the start. h is a guess at what remains. Their sum estimates the full route through that cell.',
    },
    {
        question: 'What must be true of h for A* to be sure of the cheapest route?',
        options: ['It never overestimates the remaining cost', 'It is always larger than the cost so far', 'It is exactly right for every single cell', 'It is zero for the cells next to a wall'],
        correct: 0,
        explanation: 'Such a heuristic is called admissible. If h could overestimate, A* might put off the best route and return a worse one first.',
    },
    {
        question: 'What does A* turn into when h is 0 everywhere?',
        options: ['Depth-first search', 'Greedy best-first search', 'Dijkstra\'s algorithm', 'Bellman-Ford algorithm'],
        correct: 2,
        explanation: 'With h = 0 the order depends on g alone, which is exactly Dijkstra. A better heuristic only narrows where A* looks; it does not change the answer.',
    },
];

const codeExample = `import heapq

def a_star(grid, start, goal):
    """grid[r][c] is the cost of entering a cell, or None for a wall."""
    def h(cell):                               # Manhattan distance
        return abs(cell[0] - goal[0]) + abs(cell[1] - goal[1])

    g = {start: 0}
    parent = {start: None}
    frontier = [(h(start), start)]
    done = set()

    while frontier:
        _, cell = heapq.heappop(frontier)
        if cell == goal:
            path = []
            while cell is not None:
                path.append(cell)
                cell = parent[cell]
            return g[goal], path[::-1]
        if cell in done:
            continue                           # an older, dearer entry
        done.add(cell)
        r, c = cell
        for nr, nc in ((r - 1, c), (r, c + 1), (r + 1, c), (r, c - 1)):
            if not (0 <= nr < len(grid) and 0 <= nc < len(grid[0])):
                continue
            if grid[nr][nc] is None:
                continue
            new_g = g[cell] + grid[nr][nc]
            if new_g < g.get((nr, nc), float("inf")):
                g[(nr, nc)] = new_g
                parent[(nr, nc)] = cell
                heapq.heappush(frontier, (new_g + h((nr, nc)), (nr, nc)))
    return None`;

const LEGEND = [['#facc15', 'Expanding now'], ['#0e7490', 'Expanded'], ['#7c3aed', 'Frontier'], ['#22c55e', 'Route'], ['#78350f', `Mud, costs ${MUD}`], ['#020617', 'Wall']];

function Grid({ grid, step }) {
    const S = 44;
    const open = new Set(step.open), closed = new Set(step.closed), path = new Set(step.path);
    const fill = (i) => {
        if (grid.cost[i] === Infinity) return '#020617';
        if (path.has(i)) return '#22c55e';
        if (i === step.current) return '#facc15';
        if (closed.has(i)) return '#0e7490';
        if (open.has(i)) return '#7c3aed';
        return grid.cost[i] > 1 ? '#78350f' : '#334155';
    };
    return (
        <div>
            <svg viewBox={`0 0 ${grid.cols * S} ${grid.rows * S}`} width="100%" role="img" aria-label="Search grid">
                {grid.cost.map((_, i) => {
                    const x = (i % grid.cols) * S, y = Math.floor(i / grid.cols) * S;
                    const dark = i === step.current || path.has(i);
                    const muddy = grid.cost[i] > 1 && grid.cost[i] !== Infinity;
                    return (
                        <g key={i}>
                            <rect x={x + 1.5} y={y + 1.5} width={S - 3} height={S - 3} rx="6" fill={fill(i)} stroke={muddy ? '#d97706' : 'none'} strokeWidth="2" style={{ transition: 'fill .25s ease' }} />
                            {i === grid.start || i === grid.goal
                                ? <text x={x + S / 2} y={y + S / 2 + 7} textAnchor="middle" fontSize="20" fontWeight="700" fill={dark ? '#0f172a' : '#fff'}>{i === grid.start ? 'S' : 'G'}</text>
                                : step.g[i] !== undefined && <text x={x + S / 2} y={y + S / 2 + 5} textAnchor="middle" fontSize="14" fontFamily="monospace" fill={dark ? '#0f172a' : '#e2e8f0'}>{step.g[i]}</text>}
                        </g>
                    );
                })}
            </svg>
            <div className="mt-3 flex flex-wrap gap-x-4 gap-y-1.5 text-xs text-slate-300">
                {LEGEND.map(([c, l]) => <span key={l} className="flex items-center gap-1.5"><span className="w-3 h-3 rounded-sm border border-slate-600" style={{ background: c }} />{l}</span>)}
                <span className="text-slate-400">Numbers show g, the cost paid so far</span>
            </div>
        </div>
    );
}

export default function AStarSearchPage() {
    const [grid, setGrid] = useState(DEFAULT_GRID);
    const [algorithm, setAlgorithm] = useState('astar');
    const steps = useMemo(() => generateSteps(grid, algorithm), [grid, algorithm]);
    const results = useMemo(() => Object.keys(ALGORITHMS).map((id) => ({ id, ...search(grid, id) })), [grid]);

    return (
        <StepPage
            accent="cyan"
            back={{ href: '/graph-algorithms', label: 'Graph Algorithms' }}
            title="A* Search Visualizer"
            intro="A* finds the cheapest route by adding a guess about the distance still to go to the cost already paid. Run it beside Dijkstra and greedy search on the same map, with walls and slow mud."
            facts={['Time: O(E log V)', 'Space: O(V)', 'Cheapest route if h never overestimates']}
            steps={steps}
            onShuffle={() => setGrid(randomGrid(Math.random))}
            stage={(step) => <Grid grid={grid} step={step} />}
            options={<Choices label="Algorithm" value={algorithm} onChange={setAlgorithm} items={Object.entries(ALGORITHMS).map(([id, a]) => ({ id, name: `${a.name} (${a.rule})` }))} />}
            code={codeExample}
            quiz={quizQuestions}
            aside={(step) => (
                <>
                    <Panel title="On this map">
                        <table className="w-full text-sm">
                            <thead><tr className="text-left text-slate-400"><th className="font-normal pb-2">Search</th><th className="font-normal pb-2 text-right">Expanded</th><th className="font-normal pb-2 text-right">Route cost</th></tr></thead>
                            <tbody>
                                {results.map((r) => (
                                    <tr key={r.id} className={`border-t border-slate-800 ${r.id === algorithm ? 'text-cyan-300' : 'text-slate-200'}`}>
                                        <td className="py-1.5">{ALGORITHMS[r.id].name}</td><td className="py-1.5 text-right font-mono">{r.expanded}</td><td className="py-1.5 text-right font-mono">{r.cost}</td>
                                    </tr>
                                ))}
                            </tbody>
                        </table>
                    </Panel>
                    {step.current !== null && (
                        <Panel title="This cell">
                            <p className="font-mono text-sm text-slate-200">g = {step.g[step.current]}, h = {heuristic(grid, step.current)}, f = {step.g[step.current] + heuristic(grid, step.current)}</p>
                        </Panel>
                    )}
                </>
            )}
            notes={(
                <Panel title="Choosing a heuristic">
                    <p className="text-sm text-slate-300 leading-relaxed">The heuristic must never promise more than the real cost. On a grid where you move in four directions, use Manhattan distance: rows plus columns to go. If diagonal moves are allowed, Manhattan overestimates, so use octile or straight-line distance. On a road map, straight-line distance works, because no road is shorter. The closer h gets to the true cost without passing it, the fewer cells A* has to open.</p>
                </Panel>
            )}
        />
    );
}
