/**
 * TCP Handshake — property test.
 *
 * For random ISNs and payload sizes, under both scenarios, every segment's seq
 * and ack are recomputed independently from TCP's rule (seq = ISN + sequence
 * space already consumed; ack = peer ISN + peer sequence space consumed, where
 * SYN and FIN each consume one), and each endpoint's state sequence is checked
 * against RFC 9293's transitions for an active and a passive closer. Then every
 * predict prompt against that rule and against the reply in the next real step.
 */
import { loadPage, makeSuite, checkPromptShape, cleanStrings, rng, report, positionSpread, buttonTracker } from './harness.mjs';

/* best fixed button / label vs chance, per prompt type */
const BT = {};
const track = (kind, p) => (BT[kind] ??= buttonTracker()).add(p);


const { generateSteps, predictFor } = loadPage('tcp-handshake', ['generateSteps', 'predictFor']);

const gen = makeSuite('seq/ack arithmetic');
const fsm = makeSuite('state machines');
const pred = makeSuite('predict prompts');
const positions = [];
const r = rng(7);

const dedupe = (arr) => arr.filter((s, i) => i === 0 || s !== arr[i - 1]);
const CLIENT_SEQ = ['CLOSED', 'SYN_SENT', 'ESTABLISHED', 'FIN_WAIT_1', 'FIN_WAIT_2', 'TIME_WAIT', 'CLOSED'];
const SERVER_SEQ = ['CLOSED', 'LISTEN', 'SYN_RECEIVED', 'ESTABLISHED', 'CLOSE_WAIT', 'LAST_ACK', 'CLOSED'];

for (let k = 0; k < 400; k++) {
    const cfg = {
        clientIsn: k === 0 ? 4200 : r.int(0, 4_000_000_000),
        serverIsn: k === 0 ? 9100 : r.int(0, 4_000_000_000),
        reqLen: r.int(1, 1460),
        respLen: r.int(1, 1460),
        loseFinalAck: k % 2 === 1,
    };
    const tag = JSON.stringify(cfg);
    gen.runs++; fsm.runs++; pred.runs++;
    const steps = generateSteps(cfg);
    const segs = steps[steps.length - 1].segs;

    // independent replay of sequence space
    const isn = { client: cfg.clientIsn, server: cfg.serverIsn };
    const used = { client: 0, server: 0 };      // sequence numbers consumed so far
    const got = { client: 0, server: 0 };       // peer sequence numbers received in order
    for (const s of segs) {
        // the sequence diagram places each arrow by its row
        gen.eq(s.row, s.id, `${tag} seg ${s.id}: row`);
        const space =s.len + (s.flags.includes('SYN') ? 1 : 0) + (s.flags.includes('FIN') ? 1 : 0);
        const isRetx = s.flags.includes('FIN') && segs.some(o => o.id < s.id && o.from === s.from && o.flags.includes('FIN'));
        const isReAck = !space && segs.some(o => o.id < s.id && o.from === s.from && o.ack === s.ack && o.seq === s.seq && o.flags.join() === 'ACK' && o.id > 5);
        const expectSeq = isn[s.from] + used[s.from] - (isRetx ? 1 : 0);
        gen.eq(s.seq, expectSeq, `${tag} seg ${s.id} (${s.flags.join('+')}) seq`);
        if (s.flags.includes('ACK')) {
            const other = s.from === 'client' ? 'server' : 'client';
            gen.eq(s.ack, isn[other] + got[s.from], `${tag} seg ${s.id} (${s.flags.join('+')}) ack`);
        } else {
            gen.ok(s.ack == null, `${tag} seg ${s.id}: a bare SYN has no ack`);
        }
        if (!isRetx && !isReAck) used[s.from] += space;
        if (s.status === 'arrived' && !isRetx) got[s.to] += space;
    }
    gen.eq([used.client, used.server], [1 + cfg.reqLen + 1, 1 + cfg.respLen + 1], `${tag}: total sequence space`);
    cleanStrings(steps.map(s => s.explanation), tag, gen);

    // state machines
    fsm.eq(dedupe(steps.map(s => s.client.state)), CLIENT_SEQ, `${tag}: client path`);
    fsm.eq(dedupe(steps.map(s => s.server.state)), SERVER_SEQ, `${tag}: server path`);
    fsm.ok(steps.every(s => !(s.client.state === 'TIME_WAIT' && s.server.state === 'ESTABLISHED')), `${tag}: impossible state pair`);
    const lost = segs.filter(s => s.status === 'lost');
    fsm.eq(lost.length, cfg.loseFinalAck ? 1 : 0, `${tag}: lost segments`);
    if (cfg.loseFinalAck) fsm.eq(segs.filter(s => s.from === 'server' && s.flags.includes('FIN')).length, 2, `${tag}: FIN retransmitted once`);

    // prompts
    for (let i = 0; i + 1 < steps.length; i++) {
        const p = predictFor(steps[i], steps[i + 1]);
        const step = steps[i], next = steps[i + 1];
        const replyNext = step.kind === 'recv' && next.kind === 'send' && next.segs[next.segId].from === step.segs[step.segId].to;
        pred.ok(Boolean(p) === replyNext, `${tag} step ${i}: prompt ${p ? 'present' : 'absent'} but reply-next=${replyNext}`);
        if (!p) continue;
        const where = `${tag} step ${i}`;
        checkPromptShape(p, where, pred);
        const seg = step.segs[step.segId];
        const truth = seg.seq + seg.len + (seg.flags.includes('SYN') || seg.flags.includes('FIN') ? 1 : 0);
        pred.eq(p.options[p.correct], `ack = ${truth}`, `${where}: rule`);
        pred.eq(p.options[p.correct], `ack = ${next.segs[next.segId].ack}`, `${where}: next step`);
        // the receiver's RCV.NXT (= the answer) is masked on this step
        pred.eq(step.pending, seg.to, `${where}: answer not masked on screen`);
        positions.push(p.correct); track('ack', p);
    }
}
const spread = positionSpread(positions);
pred.ok(Object.keys(spread).length >= 3, `answers concentrated: ${JSON.stringify(spread)}`);
const bad = report([gen, fsm, pred]);
console.log(`answer positions ${JSON.stringify(spread)}`);
for (const [k, t] of Object.entries(BT)) console.log(`buttons [${k}] ${t.report()}`);
process.exit(bad ? 1 : 0);
