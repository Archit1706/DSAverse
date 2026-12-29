import { loadPure, makeChecker, close, closeVec, lcg, checkPrompts, reportPrompts, checkSteps, checkSource } from './harness.mjs';

const FILE = 'app/vectors/lines-and-planes-in-3d/page.js';

export default function run() {
    const C = makeChecker('lines');
    const P = loadPure(FILE, ['dot', 'pointAt', 'meet', 'distanceToPlane', 'clipLine', 'num', 'triple', 'planeText', 'meetLabel',
        'STEPS', 'predictFor', 'MEET_PRESETS', 'POINT_PRESETS', 'HIT_PRESETS', 'DIST_PRESETS']);
    const r = lcg(707);
    const dot = (u, v) => u[0] * v[0] + u[1] * v[1] + u[2] * v[2];
    // independent distance: minimise |S − x| over the plane, parametrised by two in-plane directions
    const distBySearch = (S, n, k) => {
        const q0 = n.map(x => (x * k) / dot(n, n));
        const seed = Math.abs(n[0]) < 0.9 * Math.hypot(...n) ? [1, 0, 0] : [0, 1, 0];
        const e1 = [n[1] * seed[2] - n[2] * seed[1], n[2] * seed[0] - n[0] * seed[2], n[0] * seed[1] - n[1] * seed[0]];
        const e2 = [n[1] * e1[2] - n[2] * e1[1], n[2] * e1[0] - n[0] * e1[2], n[0] * e1[1] - n[1] * e1[0]];
        const u1 = e1.map(x => x / Math.hypot(...e1)), u2 = e2.map(x => x / Math.hypot(...e2));
        const w = S.map((x, i) => x - q0[i]);
        const a = dot(w, u1), b = dot(w, u2);           // the in-plane coordinates of S's foot
        const foot = q0.map((x, i) => x + a * u1[i] + b * u2[i]);
        return Math.hypot(...S.map((x, i) => x - foot[i]));
    };

    for (let t = 0; t < 3000; t++) {
        const v = (s = 3) => [r.range(-s, s), r.range(-s, s), r.range(-s, s)];
        const p0 = v(), d = v(), n = v(), k = r.range(-4, 4), S = v(), tt = r.range(-3, 3);
        if (Math.hypot(...n) < 0.3 || Math.hypot(...d) < 0.3) continue;
        const m = P.meet(p0, d, n, k);
        if (m.kind === 'once') {
            C.ok(close(dot(n, m.point), k, 1e-9), 'meeting point is not on the plane');
            C.ok(closeVec(m.point, P.pointAt(p0, d, m.t), 1e-12), 'meeting point is not on the line at t');
        }
        // a direction in the plane is always parallel
        const inPlane = [n[1], -n[0], 0];
        if (Math.hypot(...inPlane) > 1e-6) {
            const off = P.meet(p0, inPlane, n, dot(n, p0) + 1), on = P.meet(p0, inPlane, n, dot(n, p0));
            C.ok(off.kind === 'never' && on.kind === 'everywhere', 'parallel cases misclassified');
        }
        const dd = P.distanceToPlane(S, n, k);
        C.ok(close(dd.dist, distBySearch(S, n, k), 1e-9), 'distance disagrees with the in-plane search');
        C.ok(close(dot(n, dd.foot), k, 1e-9), 'the foot is not on the plane');
        const drop = S.map((x, i) => x - dd.foot[i]);
        C.ok(Math.abs(drop[0] * n[1] - drop[1] * n[0]) < 1e-9 && Math.abs(drop[1] * n[2] - drop[2] * n[1]) < 1e-9, 'the drop is not along n');
        C.ok(close(P.distanceToPlane(S, n.map(x => 3 * x), 3 * k).dist, dd.dist, 1e-9), 'distance depends on the scale of n');
        // clipping keeps the line's points and stays in the box
        const seg = P.clipLine(p0, d);
        if (seg) {
            for (const e of seg) C.ok(e.every(x => Math.abs(x) <= 4.5 + 1e-9), 'clipped end outside the box');
            const along = seg[1].map((x, i) => x - seg[0][i]);
            const crossLen = Math.hypot(along[1] * d[2] - along[2] * d[1], along[2] * d[0] - along[0] * d[2], along[0] * d[1] - along[1] * d[0]);
            C.ok(crossLen < 1e-6 * Math.max(1, Math.hypot(...along)), 'clipped segment is not along d');
        }
        C.ok(closeVec(P.pointAt(p0, d, tt), p0.map((x, i) => x + tt * d[i]), 1e-12), 'pointAt');
    }

    const steps = P.STEPS;
    checkSteps(C, 'lines', steps);
    const prompts = [];
    const meetCounts = {};
    for (let i = 0; i < steps.length; i++) {
        const s = steps[i];
        // everything drawn fits the view
        if (s.S) C.ok(s.S.every(x => Math.abs(x) <= 4.5), `step ${i}: S out of view`);
        if (s.p0 && s.show.includes('point')) C.ok(P.pointAt(s.p0, s.d, s.t).every(x => Math.abs(x) <= 4.5), `step ${i}: r(t) out of view`);
        if (s.p0 && s.n && s.show.includes('hit')) {
            const m = P.meet(s.p0, s.d, s.n, s.k);
            if (m.kind === 'once') C.ok(m.point.every(x => Math.abs(x) <= 4.5), `step ${i}: meeting point out of view`);
        }
        const p = P.predictFor(s, steps[i + 1]);
        if (!p) { C.ok(!/-intro$/.test(s.kind), `intro ${i} without prompt`); continue; }
        prompts.push({ p, where: `step ${i}` });
        const next = steps[i + 1];
        C.ok(next.kind === s.kind.replace('-intro', ''), `step ${i}: next step is ${next.kind}`);
        if (s.kind === 'meet-intro') {
            const nd = dot(s.n, s.d), gap = s.k - dot(s.n, s.p0);
            const label = Math.abs(nd) > 1e-9 ? 'Once' : Math.abs(gap) > 1e-9 ? 'Never — they are parallel' : 'Everywhere — the line lies in the plane';
            meetCounts[label] = (meetCounts[label] ?? 0) + 1;
            C.ok(p.options[p.correct] === label, `step ${i}: marks ${p.options[p.correct]}, truth ${label}`);
            C.ok(next.explanation.includes(label === 'Once' ? 'meet once' : label.startsWith('Never') ? 'never meet' : 'meet everywhere'), `step ${i}: next explanation disagrees`);
        } else if (s.kind === 'point-intro') {
            const truth = P.triple(s.p0.map((x, j) => x + s.at * s.d[j]));
            C.ok(p.options[p.correct] === truth && next.explanation.includes(truth) && next.t === s.at, `step ${i}: point ${p.options[p.correct]} vs ${truth}`);
        } else if (s.kind === 'hit-intro') {
            const truth = P.num((s.k - dot(s.n, s.p0)) / dot(s.n, s.d));
            C.ok(p.options[p.correct] === truth && next.explanation.includes(`= ${truth},`), `step ${i}: t ${p.options[p.correct]} vs ${truth}`);
        } else {
            const truth = P.num(distBySearch(s.S, s.n, s.k));
            C.ok(p.options[p.correct] === truth && next.explanation.includes(`= ${truth}.`), `step ${i}: distance ${p.options[p.correct]} vs ${truth}`);
        }
    }
    C.ok(Object.keys(meetCounts).length === 3 && new Set(Object.values(meetCounts)).size === 1, `meet answers unbalanced ${JSON.stringify(meetCounts)}`);
    C.ok(prompts.length === 12, `prompts ${prompts.length}`);
    C.ok(P.planeText([1, 1, 2], 3) === 'x + y + 2z = 3' && P.planeText([2, -1, 1], 4) === '2x − y + z = 4' && P.planeText([0, 0, 1], 2) === 'z = 2', 'planeText');
    reportPrompts(C, 'lines', checkPrompts(C, 'lines', prompts));
    reportPrompts(C, 'lines (meet only)', checkPrompts(C, 'lines meet', prompts.filter(x => x.p.options.includes('Once'))));
    checkSource(C, 'lines', FILE);
    console.log(`lines-and-planes-in-3d       ${steps.length} steps, ${prompts.length} prompts`);
    return C;
}
