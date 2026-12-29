/**
 * TCP Congestion Control — property test.
 *
 * The cwnd / ssthresh sequence is recomputed independently from the
 * textbook per-RTT rules (RFC 5681 slow start and congestion avoidance; Tahoe
 * resets on any loss, Reno halves on three duplicate ACKs) for random loss
 * patterns and initial thresholds, and compared round by round. Plus AIMD
 * invariants, and every predict prompt against the rule and the next step.
 */
import { loadPage, makeSuite, checkPromptShape, cleanStrings, rng, report, positionSpread, buttonTracker } from './harness.mjs';

/* best fixed button / label vs chance, per prompt type */
const BT = {};
const track = (kind, p) => (BT[kind] ??= buttonTracker()).add(p);


const { generateSteps, predictFor, ROUNDS } = loadPage('tcp-congestion-control', ['generateSteps', 'predictFor', 'ROUNDS']);

function reference(variant, ssthresh0, events) {
    const ev = new Map(events.map(e => [e.round, e.type]));
    const out = [];
    let w = 1, th = ssthresh0;
    for (let r = 1; r <= ROUNDS; r++) {
        let e = ev.get(r) ?? null;
        if (e === 'dup' && w < 4) e = 'timeout';      // 3 dup ACKs need 3 segments after the loss
        out.push({ r, w, th, e });
        if (e) {
            const newTh = Math.max(2, Math.floor(w / 2));
            w = e === 'dup' && variant === 'reno' ? newTh : 1;
            th = newTh;
        } else if (w < th) w = Math.min(th, 2 * w);
        else w += 1;
    }
    return out;
}

const gen = makeSuite('cwnd vs reference');
const inv = makeSuite('AIMD invariants');
const pred = makeSuite('predict prompts');
const positions = [];
const r = rng(5681);

for (let k = 0; k < 500; k++) {
    const variant = k % 2 ? 'tahoe' : 'reno';
    const ssthresh = r.pick([4, 8, 12, 16, 24, 32, 64]);
    const events = [];
    for (let round = 1; round < ROUNDS; round++) if (r() < 0.18) events.push({ round, type: r() < 0.6 ? 'dup' : 'timeout' });
    const tag = `${variant} th=${ssthresh} ev=${events.map(e => `${e.round}${e.type[0]}`).join(',')}`;
    gen.runs++; inv.runs++; pred.runs++;

    const steps = generateSteps({ variant, ssthresh, events });
    const ref = reference(variant, ssthresh, events);
    const rounds = steps.filter(s => !s.final);
    gen.eq(rounds.length, ROUNDS, `${tag}: rounds`);
    rounds.forEach((s, i) => gen.eq([s.round, s.cwnd, s.ssthresh, s.event], [ref[i].r, ref[i].w, ref[i].th, ref[i].e], `${tag} round ${s.round}`));
    gen.eq(steps[steps.length - 1].total, ref.reduce((a, x) => a + x.w, 0), `${tag}: total segments`);
    cleanStrings(steps.map(s => s.explanation), tag, gen);

    for (let i = 0; i + 1 < rounds.length; i++) {
        const a = rounds[i], b = rounds[i + 1];
        if (!a.event) inv.ok(b.cwnd > a.cwnd, `${tag} r${a.round}: no loss but cwnd did not grow`);
        if (!a.event && a.cwnd >= a.ssthresh) inv.eq(b.cwnd - a.cwnd, 1, `${tag} r${a.round}: additive increase`);
        if (!a.event && a.cwnd < a.ssthresh) inv.ok(b.cwnd <= a.ssthresh && b.cwnd <= 2 * a.cwnd, `${tag} r${a.round}: slow start overshoot`);
        if (a.event) inv.ok(b.cwnd <= Math.max(2, Math.floor(a.cwnd / 2)), `${tag} r${a.round}: multiplicative decrease`);
        if (a.event === 'timeout') inv.eq(b.cwnd, 1, `${tag} r${a.round}: timeout resets`);
    }

    for (let i = 0; i + 1 < steps.length; i++) {
        const p = predictFor(steps[i], steps[i + 1]);
        if (!p) continue;
        const where = `${tag} step ${i}`;
        checkPromptShape(p, where, pred);
        const s = steps[i];
        let truth;
        if (s.event === 'timeout' || (s.event === 'dup' && variant === 'tahoe')) truth = 1;
        else if (s.event === 'dup') truth = Math.max(2, Math.floor(s.cwnd / 2));
        else truth = s.cwnd < s.ssthresh ? Math.min(2 * s.cwnd, s.ssthresh) : s.cwnd + 1;
        pred.eq(p.options[p.correct], `cwnd = ${truth}`, `${where}: rule`);
        pred.eq(p.options[p.correct], `cwnd = ${steps[i + 1].cwnd}`, `${where}: next step`);
        // the event the question names is the one drawn for this round
        const named = /timeout/.test(p.question) ? 'timeout' : /duplicate/.test(p.question) ? 'dup' : null;
        pred.eq(named, s.event, `${where}: question names the on-screen event`);
        positions.push(p.correct); track('cwnd', p);
    }
}
const spread = positionSpread(positions);
pred.ok(Object.keys(spread).length >= 3, `answers concentrated: ${JSON.stringify(spread)}`);
const bad = report([gen, inv, pred]);
console.log(`answer positions ${JSON.stringify(spread)}`);
for (const [k, t] of Object.entries(BT)) console.log(`buttons [${k}] ${t.report()}`);
process.exit(bad ? 1 : 0);
