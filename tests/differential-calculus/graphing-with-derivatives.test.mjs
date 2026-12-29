import { loadPure, makeChecker, auditPrompts, walkSteps, namedExports, close, dCentral, d2Central, rng } from './harness.mjs';

const FILE = 'app/differential-calculus/graphing-with-derivatives/page.js';
const { ok, report } = makeChecker('graphing-with-derivatives');
const P = loadPure(FILE, ['PRESETS', 'shapeAt', 'shapeLabel', 'stretchesOf', 'STEPS', 'predictFor', 'EVENT_LABELS', 'num']);
ok(namedExports(FILE).length === 0, 'page.js has named exports');

const R = rng(21);
for (const p of P.PRESETS) {
    // f' and f'' against finite differences of f
    for (let i = 0; i < 1500; i++) {
        const x = R.range(p.xRange[0], p.xRange[1]);
        ok(close(p.d1(x), dCentral(p.f, x), 1e-6), `${p.id}: f'(${x})`);
        ok(Math.abs(p.d2(x) - d2Central(p.f, x)) < 1e-4 * (1 + Math.abs(p.d2(x))), `${p.id}: f''(${x})`);
        ok(close(p.d2(x), dCentral(p.d1, x), 1e-6), `${p.id}: f'' vs d/dx f' at ${x}`);
    }
    // every plot range contains its function
    p.yRanges.forEach((r, k) => {
        const fn = [p.f, p.d1, p.d2][k];
        for (let x = p.xRange[0]; x <= p.xRange[1]; x += 0.005) ok(fn(x) >= r[0] && fn(x) <= r[1], `${p.id}: plot ${k} clips at ${x} (${fn(x)})`);
    });
    // the hand-worked events: found independently by scanning for sign changes
    const scan = (fn) => {
        const roots = [];
        const n = 20000, [a, b] = [p.xRange[0] + 0.1, p.xRange[1] - 0.1];
        let prev = fn(a);
        for (let i = 1; i <= n; i++) {
            const x = a + ((b - a) * i) / n, y = fn(x);
            if (Math.sign(y) !== Math.sign(prev) && prev !== 0) roots.push(x);
            prev = y;
        }
        return roots;
    };
    const crit = scan(p.d1), infl = scan(p.d2);
    const listed = p.events.map(e => e.x);
    for (const c of crit) {
        const e = p.events.find(e => Math.abs(e.x - c) < 1e-3);
        ok(e && e.type !== 'inflection', `${p.id}: f' changes sign at ${c} but no max/min is listed`);
        if (e) {
            const before = p.f(c - 0.01), after = p.f(c + 0.01), here = p.f(e.x);
            ok(e.type === 'max' ? here > before && here > after : here < before && here < after, `${p.id}: ${e.type} at ${c} is not one`);
        }
    }
    for (const c of infl) ok(p.events.some(e => e.type === 'inflection' && Math.abs(e.x - c) < 1e-3), `${p.id}: f'' changes sign at ${c} but no inflection listed`);
    ok(listed.length === crit.length + infl.length, `${p.id}: ${listed.length} events listed, ${crit.length + infl.length} found`);
    ok(listed.every((x, i) => i === 0 || x > listed[i - 1]), `${p.id}: events not in order`);
    // shapeAt agrees with how f actually moves, using f alone
    for (const st of P.stretchesOf(p)) {
        const sh = P.shapeAt(p, st.mid);
        const h = 1e-3;
        const rising = p.f(st.mid + h) > p.f(st.mid - h);
        const bendingUp = p.f(st.mid + h) + p.f(st.mid - h) > 2 * p.f(st.mid);
        ok(sh.rising === rising && sh.bendingUp === bendingUp, `${p.id}: shape at ${st.mid}`);
        // and is the same all along the stretch
        for (let t = 0.05; t < 0.96; t += 0.05) {
            const x = st.a + (st.b - st.a) * t;
            const s2 = P.shapeAt(p, x);
            ok(s2.rising === sh.rising && s2.bendingUp === sh.bendingUp, `${p.id}: shape changes inside stretch at ${x}`);
        }
    }
}

/* the tour and its prompts */
const steps = P.STEPS;
const p0 = P.PRESETS[0];
const byType = { stretch: [], event: [] };
const records = walkSteps('graphing', steps, P.predictFor, ok, (s, next, p, where) => {
    const answer = p.options[p.correct];
    if (next.kind === 'stretch') {
        // independent: is f going up, and is it convex, over the stretch?
        const mid = (next.from + next.x0) / 2, h = 1e-3;
        const rising = p0.f(next.x0) > p0.f(next.from);
        const up = p0.f(mid + h) + p0.f(mid - h) > 2 * p0.f(mid);
        ok(answer === `${rising ? 'Rises' : 'Falls'}, bending ${up ? 'up' : 'down'}`, `${where}: marks ${answer}`);
        ok(next.explanation.includes(rising ? 'f rises' : 'f falls'), `${where}: next step disagrees`);
        byType.stretch.push({ p, where });
    } else if (next.kind === 'event') {
        const x = next.x0, d = 0.01;
        const turn = Math.sign(p0.f(x + d) - p0.f(x)) !== Math.sign(p0.f(x) - p0.f(x - d));
        const truth = !turn ? 'inflection' : p0.f(x) > p0.f(x + d) ? 'max' : 'min';
        ok(answer === P.EVENT_LABELS[truth], `${where}: marks ${answer}, truth ${truth}`);
        ok(next.type === truth, `${where}: next step names ${next.type}`);
        ok(s.kind === 'stretch' && s.x0 === next.x0, `${where}: cursor not already at the point`);
        byType.event.push({ p, where });
    } else ok(false, `${where}: unexpected prompt before ${next.kind}`);
});
ok(records.length === 6 + 5, `expected 11 prompts, got ${records.length}`);
auditPrompts('graphing/stretch', byType.stretch, ok);
auditPrompts('graphing/event', byType.event, ok);
auditPrompts('graphing/all', records, ok);
// the top plot never shows f beyond the cursor in the tour, so steps must move forward
for (let i = 1; i < steps.length; i++) ok(steps[i].x0 >= steps[i - 1].x0 - 1e-12, `step ${i}: cursor moves backwards`);

export default report();
