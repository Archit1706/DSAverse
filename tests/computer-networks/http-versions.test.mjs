/**
 * HTTP/1.1 vs HTTP/2 vs HTTP/3 — property test.
 *
 * A second implementation of the page's model (one packet per tick, fixed
 * delay, lost packets resent one round trip later; HTTP/1.1 one request at a
 * time, HTTP/2 and HTTP/3 round-robin streams; TCP in-order delivery vs QUIC
 * per-stream delivery) replays random pages and losses and must agree tick
 * by tick on what was sent and delivered. Then the claims the page makes:
 *  - with no loss, HTTP/2 and HTTP/3 behave identically;
 *  - with loss, no chunk is delivered later under HTTP/3 than under HTTP/2;
 *  - HTTP/1.1 finishes resources in request order;
 *  - under TCP the browser receives chunks in exactly the order they were sent.
 * And the predict prompt against both models and the next step.
 */
import { loadPage, makeSuite, checkPromptShape, cleanStrings, rng, report, positionSpread, buttonTracker } from './harness.mjs';

/* best fixed button / label vs chance, per prompt type */
const BT = {};
const track = (kind, p) => (BT[kind] ??= buttonTracker()).add(p);


const { generateSteps, predictFor, randomScenario, DELAY, RETX_AFTER, PRESETS } =
    loadPage('http1-vs-http2-vs-http3', ['generateSteps', 'predictFor', 'randomScenario', 'DELAY', 'RETX_AFTER', 'PRESETS']);

function reference(version, resources, losses) {
    const n = resources.length;
    const toLose = new Set(losses.map(l => `${l.stream}:${l.chunk}`));
    const nextChunk = Array(n).fill(0);
    const ready = Array(n).fill(Infinity);
    const got = resources.map(r => Array(r.size).fill(false));
    const given = resources.map(r => Array(r.size).fill(-1));     // tick delivered
    const done = Array(n).fill(null);
    const order = [];                                            // [stream, chunk] in TCP sequence order
    const arrivedSeq = new Set();
    let inOrder = 0;
    let wire = [], resend = [];
    let cursor = 0, serving = 0;
    const deliveredOrder = [];
    const ask = (k, t) => { ready[k] = t + DELAY + resources[k].think; };
    if (version === 'h1') ask(0, 0); else resources.forEach((_, k) => ask(k, 0));
    const trace = [];
    for (let t = 0; t < 300; t++) {
        const landing = wire.filter(w => !w.lost && w.t0 + DELAY === t);
        wire = wire.filter(w => w.t0 + DELAY > t && !(w.lost && t - w.t0 >= 2));
        for (const w of landing) { got[w.s][w.c] = true; arrivedSeq.add(w.seq); }
        if (version === 'h3') {
            resources.forEach((r, s) => { for (let c = 0; c < r.size && got[s][c]; c++) if (given[s][c] < 0) { given[s][c] = t; deliveredOrder.push([s, c]); } });
        } else {
            while (arrivedSeq.has(inOrder)) { const [s, c] = order[inOrder]; if (given[s][c] < 0) { given[s][c] = t; deliveredOrder.push([s, c]); } inOrder++; }
        }
        for (let s = 0; s < n; s++) {
            if (done[s] === null && given[s].every(x => x >= 0)) {
                done[s] = t;
                if (version === 'h1' && s === serving && s + 1 < n) { serving++; ask(serving, t); }
            }
        }
        let pkt = null;
        const i = resend.findIndex(x => x.due <= t);
        if (i >= 0) { pkt = { ...resend[i], re: true }; resend.splice(i, 1); }
        else if (version === 'h1') {
            if (t >= ready[serving] && nextChunk[serving] < resources[serving].size) pkt = { s: serving, c: nextChunk[serving]++ };
        } else {
            for (let k = 0; k < n; k++) {
                const s = (cursor + k) % n;
                if (t >= ready[s] && nextChunk[s] < resources[s].size) { pkt = { s, c: nextChunk[s]++ }; cursor = (s + 1) % n; break; }
            }
        }
        if (pkt) {
            if (!pkt.re) { pkt.seq = order.length; order.push([pkt.s, pkt.c]); }
            const lost = !pkt.re && toLose.delete(`${pkt.s}:${pkt.c}`);
            if (lost) resend.push({ s: pkt.s, c: pkt.c, seq: pkt.seq, due: t + RETX_AFTER });
            wire.push({ s: pkt.s, c: pkt.c, seq: pkt.seq, t0: t, lost });
        }
        trace.push({ t, sent: [...nextChunk], delivered: given.map(g => g.map(x => x >= 0)), done: [...done] });
        if (done.every(d => d !== null)) break;
    }
    return { trace, given, order, deliveredOrder, done };
}

const sim = makeSuite('ticks vs reference');
const claim = makeSuite('protocol claims');
const pred = makeSuite('predict prompts');
const positions = [];
const r = rng(9114);
const NAMES = ['report.json', 'style.css', 'app.js', 'logo.png', 'font.woff2'];

/* `counted` pages feed the best-fixed-button measure: the presets plus the
   page's own Random page function, driven by the seeded RNG. The stress pages
   (1-5 resources, sizes 1-5, up to 3 losses) only check correctness. */
const pages = PRESETS.map(p => ({ resources: p.resources, losses: p.losses, counted: true }));
for (let k = 0; k < 600; k++) { const sc = randomScenario(r); pages.push({ resources: sc.resources, losses: sc.losses, counted: true }); }
for (let k = 0; k < 350; k++) {
    const n = r.int(2, 5);
    const resources = NAMES.slice(0, n).map(name => ({ name, size: r.int(1, 5), think: r() < 0.25 ? r.int(1, 9) : 0 }));
    const losses = [];
    for (let j = r.int(0, 3); j > 0; j--) {
        const s = r.int(0, n - 1), c = r.int(0, resources[s].size - 1);
        if (!losses.some(l => l.stream === s && l.chunk === c)) losses.push({ stream: s, chunk: c });
    }
    pages.push({ resources, losses, counted: false });
}

for (const page of pages) {
    const tag = `${page.resources.map(x => `${x.name}:${x.size}/${x.think}`).join(',')} loss=${page.losses.map(l => `${l.stream}.${l.chunk}`).join(',')}`;
    const runs = {};
    for (const version of ['h1', 'h2', 'h3']) {
        sim.runs++; pred.runs++;
        const steps = generateSteps({ version, ...page });
        const ref = reference(version, page.resources, page.losses);
        runs[version] = { steps, ref };
        cleanStrings(steps.map(s => s.events), `${tag} ${version}`, sim);
        sim.eq(steps.length, ref.trace.length, `${tag} ${version}: ticks`);
        for (let i = 0; i < Math.min(steps.length, ref.trace.length); i++) {
            sim.eq([steps[i].t, steps[i].sent, steps[i].delivered, steps[i].doneAt], [ref.trace[i].t, ref.trace[i].sent, ref.trace[i].delivered, ref.trace[i].done], `${tag} ${version} t=${i}`);
        }
        const last = steps[steps.length - 1];
        sim.ok(last.final && last.delivered.every(row => row.every(Boolean)), `${tag} ${version}: not everything delivered`);
        if (version !== 'h3') claim.eq(ref.deliveredOrder, ref.order, `${tag} ${version}: TCP delivery order differs from send order`);
        if (version === 'h1') claim.ok(last.doneAt.every((d, i) => i === 0 || d >= last.doneAt[i - 1]), `${tag}: HTTP/1.1 finished out of request order ${last.doneAt}`);

        let episodeKey = '', episodeKinds = new Set();
        for (let i = 0; i + 1 < steps.length; i++) {
            const p = predictFor(steps[i], steps[i + 1]);
            const s = steps[i], nx = steps[i + 1];
            /* Asked while a gap is open, about a single arrival that is not a resend,
               and once per gap for each outcome (held / delivered) — the outcome
               here comes from the reference run, not from the page. */
            const shownKey = JSON.stringify(s.holes);
            if (shownKey !== episodeKey) { episodeKey = shownKey; episodeKinds = new Set(); }
            let should = !s.final && s.holes.length > 0 && nx.arrivals.length === 1 && !nx.arrivals[0].retx;
            if (should) {
                const a0 = nx.arrivals[0];
                const out = ref.given[a0.stream][a0.chunk] === nx.t;
                should = !episodeKinds.has(out);
                if (should) episodeKinds.add(out);
            }
            pred.ok(Boolean(p) === should, `${tag} ${version} step ${i}: prompt presence`);
            if (!p) continue;
            const where = `${tag} ${version} step ${i}`;
            checkPromptShape(p, where, pred);
            const a = nx.arrivals[0];
            // independent rule, from the reference run: delivered at the tick it arrived?
            const truth = ref.given[a.stream][a.chunk] === nx.t;
            const saysYes = p.options[p.correct].startsWith('Yes');
            pred.eq(saysYes, truth, `${where}: reference`);
            pred.eq(saysYes, a.delivered, `${where}: next step`);
            // the hole the question names is really missing on screen, and drawn as lost
            for (const [hs, hc] of s.holes) pred.ok(!s.received[hs][hc], `${where}: named hole already received`);
            // never mention a loss before its drop is drawn
            for (const f of s.flight) if (f.lost && s.t - f.sentAt < 1) pred.ok(!s.holes.some(([hs, hc]) => hs === f.stream && hc === f.chunk), `${where}: loss revealed early`);
            if (page.counted) { positions.push(p.correct); track('delivered', p); track(`delivered ${version}`, p); }
        }
    }
    // HTTP/2 vs HTTP/3: same schedule, QUIC never later
    const g2 = runs.h2.ref.given, g3 = runs.h3.ref.given;
    claim.runs++;
    page.resources.forEach((res, s) => { for (let c = 0; c < res.size; c++) claim.ok(g3[s][c] <= g2[s][c], `${tag}: ${res.name}#${c} later over QUIC (${g3[s][c]}) than TCP (${g2[s][c]})`); });
    if (!page.losses.length) claim.eq(g3, g2, `${tag}: no loss should make HTTP/2 and HTTP/3 identical`);
    claim.eq(runs.h2.ref.order, runs.h3.ref.order, `${tag}: HTTP/2 and HTTP/3 should send in the same order`);
}

// what the presets are there to show
const load = (id, v) => { const p = PRESETS.find(x => x.id === id); const st = generateSteps({ version: v, resources: p.resources, losses: p.losses }); return st[st.length - 1]; };
claim.ok(load('slow', 'h1').doneAt[1] > load('slow', 'h2').doneAt[1], 'slow preset: style.css should finish later on HTTP/1.1');
claim.ok(load('loss', 'h2').doneAt[3] > load('loss', 'h3').doneAt[3], 'loss preset: font.woff2 should be held by HTTP/2 but not HTTP/3');
console.log(`preset load times — slow ${['h1', 'h2', 'h3'].map(v => load('slow', v).loadTime)}, loss ${['h1', 'h2', 'h3'].map(v => load('loss', v).loadTime)}, both ${['h1', 'h2', 'h3'].map(v => load('both', v).loadTime)}`);

const spread = positionSpread(positions);
pred.ok(Object.keys(spread).length === 2, `answers in one slot: ${JSON.stringify(spread)}`);
// the bar: never-think strategies score within 10 points of chance, over all three versions
pred.ok(BT.delivered.within(10), `delivered: ${BT.delivered.report()}`);
const bad = report([sim, claim, pred]);
console.log(`answer positions ${JSON.stringify(spread)}`);
for (const [k, t] of Object.entries(BT)) console.log(`buttons [${k}] ${t.report()}`);
process.exit(bad ? 1 : 0);
