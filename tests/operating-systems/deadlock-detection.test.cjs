/* Deadlock Detection: wait-for graph and verdict vs an independent
   reachability computation, DFS colour discipline, and both prompt kinds. */
const { loadPage, check, cleanStrings, checkPrompt, positionTracker, rng, summary } = require('./harness.cjs');

const { generateSteps, predictFor, PRESETS, quizQuestions } = loadPage('operating-systems/deadlock-detection',
    ['generateSteps', 'predictFor', 'PRESETS', 'quizQuestions']);

function reference(sc) {
    const n = sc.procs;
    const edges = new Set();
    sc.requests.forEach(([p, r]) => { const q = sc.holder[r]; if (q !== null && q !== p) edges.add(`${p}>${q}`); });
    const reach = Array.from({ length: n }, () => Array(n).fill(false));
    edges.forEach(e => { const [a, b] = e.split('>').map(Number); reach[a][b] = true; });
    for (let k = 0; k < n; k++) for (let i = 0; i < n; i++) for (let j = 0; j < n; j++) if (reach[i][k] && reach[k][j]) reach[i][j] = true;
    const onCycle = reach.map((row, i) => row[i]);
    const verdict = onCycle.map((c, i) => (c ? 'deadlocked' : reach[i].some((x, j) => x && onCycle[j]) ? 'stuck' : 'free'));
    return { edges, verdict, onCycle };
}

const tracker = positionTracker();
let runs = 0, prompts = 0;
const kinds = { collapse: 0, descend: 0, cycle: 0, skip: 0 };
let deadlockedRuns = 0;

function runCase(sc, label) {
    runs++;
    const steps = generateSteps(sc);
    const ref = reference(sc);
    const last = steps[steps.length - 1];
    check(last.phase === 'verdict', `${label}: no verdict`);
    const got = new Set(last.wfg.map(e => `${e.from}>${e.to}`));
    check(got.size === ref.edges.size && [...got].every(e => ref.edges.has(e)), `${label}: wait-for edges`, { got: [...got], want: [...ref.edges] });
    check(JSON.stringify(last.verdict) === JSON.stringify(ref.verdict), `${label}: verdict`, { got: last.verdict, want: ref.verdict, sc });
    if (ref.onCycle.some(Boolean)) deadlockedRuns++;

    // Every reported cycle is a real cycle, and cycles are found iff one exists.
    last.cycles.forEach(c => c.forEach((u, i) => check(got.has(`${u}>${c[(i + 1) % c.length]}`), `${label}: bogus cycle`, c)));
    check((last.cycles.length > 0) === ref.onCycle.some(Boolean), `${label}: cycle found iff one exists`);
    // With at most one request per process (out-degree <= 1), DFS finds every cycle node.
    const outdeg = Array(sc.procs).fill(0);
    got.forEach(e => outdeg[Number(e.split('>')[0])]++);
    if (outdeg.every(d => d <= 1)) {
        const found = new Set(last.cycles.flat());
        ref.onCycle.forEach((c, i) => check(c === found.has(i), `${label}: cycle membership`, { i }));
    }

    for (let i = 0; i < steps.length; i++) {
        const s = steps[i];
        cleanStrings(s.explanation, `${label} step ${i}`);
        // Gray nodes are exactly the DFS path.
        const gray = s.color.map((c, j) => (c === 'gray' ? j : null)).filter(x => x !== null).sort();
        check(JSON.stringify(gray) === JSON.stringify([...s.stack].sort()), `${label}: gray != stack @${i}`);
        if (s.phase === 'edge') {
            const nx = steps[i + 1];
            const c = s.color[s.active.to];
            const want = c === 'white' ? 'visit' : c === 'gray' ? 'cycle' : 'skip';
            check(nx.phase === want, `${label}: edge to ${c} followed by ${nx.phase}`);
        }
    }

    const reqs = [...sc.requests].sort((a, b) => a[0] - b[0] || a[1] - b[1]);
    for (let i = 0; i + 1 < steps.length; i++) {
        const s = steps[i], nx = steps[i + 1];
        const p = predictFor(s, nx);
        if (s.phase === 'edge' || (s.phase === 'focus' && sc.procs >= 3)) check(p !== null, `${label}: ${s.phase} without prompt`);
        if (!p) continue;
        prompts++;
        tracker.add(p);
        checkPrompt(p, `${label} prompt@${i}`);
        const answer = p.options[p.correct];
        if (s.phase === 'focus') {
            kinds.collapse++;
            const [pp, r] = reqs[s.focusReq];
            check(answer === `P${pp + 1} → P${sc.holder[r] + 1}`, `${label}: collapse prompt vs holder`, { answer });
            check(answer === `P${nx.newEdge.from + 1} → P${nx.newEdge.to + 1}`, `${label}: collapse prompt vs next step`);
        } else {
            const c = s.color[s.active.to];
            const v = `P${s.active.to + 1}`;
            const truth = c === 'white' ? `Descend into ${v}` : c === 'gray' ? 'Back edge — a cycle' : `Skip ${v}`;
            kinds[c === 'white' ? 'descend' : c === 'gray' ? 'cycle' : 'skip']++;
            check(answer === truth, `${label}: dfs prompt vs colour`, { answer, c });
            const fromNext = nx.phase === 'visit' ? `Descend into ${v}` : nx.phase === 'cycle' ? 'Back edge — a cycle' : `Skip ${v}`;
            check(answer === fromNext, `${label}: dfs prompt vs next step`);
        }
    }
}

// Known answers.
{
    const v = (sc) => { const s = generateSteps(sc); return s[s.length - 1].verdict; };
    check(JSON.stringify(v(PRESETS[0])) === JSON.stringify(['deadlocked', 'deadlocked', 'deadlocked', 'stuck']), 'Deadlock preset: P1-P3 deadlocked, P4 stuck', v(PRESETS[0]));
    check(v(PRESETS[1]).every(x => x === 'free'), 'No deadlock preset: all free', v(PRESETS[1]));
    check(v(PRESETS[2]).every(x => x === 'deadlocked'), 'Two cycles preset: all deadlocked', v(PRESETS[2]));
    const s2 = generateSteps(PRESETS[2]);
    check(s2[s2.length - 1].cycles.length === 2, 'Two cycles preset finds two cycles');
}

PRESETS.forEach(pr => runCase(pr, pr.name));

const r = rng(555);
for (let k = 0; k < 500; k++) {
    const n = r.int(2, 6);
    const kk = r.int(2, 6);
    const holder = Array.from({ length: kk }, () => (r() < 0.85 ? r.int(0, n - 1) : null));
    const requests = [];
    const multi = r() < 0.3;               // some graphs with out-degree 2 to stress DFS
    for (let p = 0; p < n; p++) {
        const opts = holder.map((h, j) => (h !== null && h !== p ? j : null)).filter(x => x !== null);
        const want = multi ? r.int(0, 2) : r.int(0, 1);
        r.shuffle(opts).slice(0, want).forEach(j => requests.push([p, j]));
    }
    runCase({ name: 'r', procs: n, holder, requests }, `rand${k}`);
}

check(quizQuestions.length === 3, 'quiz must have 3 questions');
process.exitCode = summary('deadlock-detection', `${runs} runs (${deadlockedRuns} with deadlock), ${prompts} prompts ${JSON.stringify(kinds)}, ${tracker.report()}`) ? 1 : 0;
