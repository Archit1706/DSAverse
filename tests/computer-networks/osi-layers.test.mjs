/**
 * OSI and TCP/IP Layers — consistency test.
 *
 * The page has no random input, so this checks that every number it shows is
 * internally consistent and matches the protocol facts: header sizes, the
 * frame-size arithmetic, Ethernet's 64-byte minimum and padding, MTU/MSS, the
 * efficiency figures, and that encapsulation adds exactly one header per layer
 * going down and removes one per layer going up.
 */
import { loadPage, makeSuite, cleanStrings, report } from './harness.mjs';

const pg = loadPage('osi-and-tcp-ip-layers', ['generateSteps', 'quizQuestions', 'OVERHEAD_ROWS', 'MESSAGE', 'DATA_LEN', 'SEGMENT_LEN', 'PACKET_LEN', 'FRAME_LEN', 'wireBytes', 'ACTS']);
const s = makeSuite('layers page');
s.runs = 1;

s.eq(pg.DATA_LEN, Buffer.byteLength(pg.MESSAGE, 'utf8'), 'message length in bytes');
s.eq([pg.SEGMENT_LEN, pg.PACKET_LEN, pg.FRAME_LEN], [pg.DATA_LEN + 20, pg.DATA_LEN + 40, pg.DATA_LEN + 58], 'header arithmetic');
// Ethernet: frame >= 64 bytes including FCS; payload <= 1500
for (let payload = 0; payload <= 1460; payload++) {
    const w = pg.wireBytes(payload);
    const natural = payload + 40 + 18;
    s.eq(w.frame, Math.max(64, natural), `frame size for ${payload}`);
    s.eq(w.wire, w.frame + 20, `wire bytes for ${payload}`);
    s.eq(w.padded, Math.max(0, 46 - (payload + 40)), `padding for ${payload}`);
}
s.eq(pg.wireBytes(1460).frame, 1518, 'full-size frame is 1518 bytes');
for (const r of pg.OVERHEAD_ROWS) s.ok(Math.abs(r.eff - r.payload / r.wire) < 1e-12, `efficiency row ${r.payload}`);

const steps = pg.generateSteps();
s.ok(steps.length >= 20, `${steps.length} steps`);
cleanStrings(steps, 'steps', s);
s.eq([...new Set(steps.map(x => x.act))], pg.ACTS.map(a => a.id), 'every act has steps, in order');
const down = steps.filter(x => x.side === 'send').map(x => x.pdu.length);
const up = steps.filter(x => x.side === 'recv').map(x => x.pdu.length);
s.eq(down, [1, 2, 3, 5], 'down the stack: data, +TCP, +IP, +Ethernet header and trailer');
s.eq(up, [5, 3, 2, 1], 'up the stack: each layer strips its own');
for (const x of steps.filter(y => y.side === 'send' || y.side === 'recv')) {
    // the outermost header present always belongs to the layer the PDU is at
    const outer = { app: 'data', transport: 'tcp', internet: 'ip', link: 'eth' }[x.layer];
    s.eq(x.pdu[0], outer, `step "${x.caption ?? x.layer}": outer header`);
}
s.ok(steps.some(x => x.explanation.includes(`${pg.FRAME_LEN}-byte`) || x.explanation.includes(`${pg.FRAME_LEN} bytes`)), 'frame size quoted in prose');

s.eq(pg.quizQuestions.length, 3, 'three quiz questions');
for (const q of pg.quizQuestions) {
    s.eq(q.options.length, 4, `options: ${q.question}`);
    s.ok(q.correct >= 0 && q.correct < 4 && q.explanation.length > 40, `quiz shape: ${q.question}`);
}
s.eq(pg.quizQuestions[1].options[pg.quizQuestions[1].correct], `${pg.FRAME_LEN} bytes`, 'quiz frame-size answer matches the page');
process.exit(report([s]) ? 1 : 0);
