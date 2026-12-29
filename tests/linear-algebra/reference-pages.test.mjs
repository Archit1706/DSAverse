/* Property tests for the two Linear Algebra reference pages.
   Loads the REAL pure code from each page.js — everything between the imports
   and the quiz — and checks it against independent maths.
   Run: node reference-pages.test.mjs <repo root> */
import { readFileSync } from 'node:fs';

const ROOT = process.argv[2] ?? process.cwd();

// The one import the pure code needs, reimplemented here from components/math/Tex.jsx.
const TEXNUM = `function texNum(x, digits = 2) {
    if (!Number.isFinite(x)) return x > 0 ? '\\\\infty' : x < 0 ? '-\\\\infty' : '\\\\text{undefined}';
    const r = Math.round(x * 10 ** digits) / 10 ** digits;
    return Object.is(r, -0) ? '0' : String(r);
}`;

function loadPure(file, names) {
    const src = readFileSync(`${ROOT}/${file}`, 'utf8');
    const end = src.indexOf('const quizQuestions');
    if (end < 0) throw new Error('could not slice ' + file);
    const body = src.slice(0, end)
        .replace(/^"use client";?/m, '')
        .replace(/^import[\s\S]*?from\s+['"][^'"]+['"];?[ \t]*$/gm, '')   // import x from '…' (multi-line too)
        .replace(/^import\s+['"][^'"]+['"];?[ \t]*$/gm, '')               // import '….css'
        .replace(/^export\s+/gm, '');
    return new Function(`${TEXNUM}\n${body}\nreturn { ${names.join(', ')} };`)();
}

let failures = 0, checks = 0;
const ok = (cond, msg) => { checks++; if (!cond) { failures++; if (failures < 25) console.log('  FAIL', msg); } };
const close = (a, b, eps = 1e-9) => Math.abs(a - b) <= eps * Math.max(1, Math.abs(a), Math.abs(b));
const rnd = (() => { let s = 12345; return () => ((s = (s * 1103515245 + 12345) % 2147483648) / 2147483648) * 8 - 4; })();
const randM = (n) => Array.from({ length: n }, () => Array.from({ length: n }, () => Math.round(rnd() * 4) / 4));

/* ── matrix as a transformation ───────────────────────── */
{
    const P = loadPure('app/linear-algebra/matrix-as-a-transformation/page.js',
        ['apply', 'transpose', 'det', 'lerpMatrix', 'PRESETS', 'STEPS', 'V', 'predictFor', 'pair']);
    // linearity of apply, against an independent definition
    for (let t = 0; t < 2000; t++) {
        const M = randM(2), u = [rnd(), rnd()], w = [rnd(), rnd()], a = rnd(), b = rnd();
        const lhs = P.apply(M, [a * u[0] + b * w[0], a * u[1] + b * w[1]]);
        const ru = P.apply(M, u), rw = P.apply(M, w);
        ok(close(lhs[0], a * ru[0] + b * rw[0], 1e-9) && close(lhs[1], a * ru[1] + b * rw[1], 1e-9), 'apply is not linear');
        const direct = [M[0][0] * u[0] + M[0][1] * u[1], M[1][0] * u[0] + M[1][1] * u[1]];
        ok(close(ru[0], direct[0]) && close(ru[1], direct[1]), 'apply disagrees with row-times-column');
    }
    // every landed step shows its preset exactly, and its numbers match
    const steps = P.STEPS;
    let prompts = 0;
    const slotCounts = [0, 0, 0, 0];
    for (let i = 0; i < steps.length; i++) {
        const s = steps[i];
        ok(s.M.flat().every(Number.isFinite), `step ${i} has a non-finite matrix`);
        ok(typeof s.explanation === 'string' && !/undefined|NaN/.test(s.explanation), `step ${i} explanation: ${s.explanation}`);
        if (s.kind === 'landed') {
            ok(JSON.stringify(s.M) === JSON.stringify(s.target), `landed step ${i} is not at its target`);
            ok(s.explanation.includes(P.pair(P.apply(s.target, P.V))), `landed step ${i} quotes the wrong image`);
        }
        const p = P.predictFor(s, steps[i + 1]);
        if (!p) { ok(s.kind !== 'intro', `intro step ${i} has no prompt`); continue; }
        prompts++;
        ok(p.options.length === 4 && new Set(p.options).size === 4, `prompt ${i} options not 4 unique: ${p.options}`);
        const truth = P.pair(P.apply(s.target, P.V));
        ok(p.options[p.correct] === truth, `prompt ${i} marks ${p.options[p.correct]} but Mv = ${truth}`);
        // the answer must be what the tour then shows when this preset lands
        const landed = steps.slice(i + 1).find(x => x.kind === 'landed');
        ok(P.pair(P.apply(landed.M, P.V)) === truth, `prompt ${i} disagrees with the landed step`);
        ok(!/undefined|NaN/.test(p.question + p.because + p.options.join()), `prompt ${i} text`);
        slotCounts[p.correct]++;
    }
    ok(prompts === P.PRESETS.length, `expected ${P.PRESETS.length} prompts, got ${prompts}`);
    ok(Math.max(...slotCounts) <= 2, `answer slots too concentrated: ${slotCounts}`);
    // the presets do what their notes claim
    const [shear, rot, stretch, refl, squash] = P.PRESETS;
    ok(P.det(shear.M) === 1 && P.det(rot.M) === 1 && P.det(stretch.M) === 1 && P.det(refl.M) === -1 && P.det(squash.M) === 0,
        'preset determinants do not match their notes');
    console.log(`matrix-as-a-transformation   ${steps.length} steps, ${prompts} prompts, answer slots ${slotCounts}`);
}

/* ── determinant ──────────────────────────────────────── */
{
    const P = loadPure('app/linear-algebra/determinant/page.js',
        ['det2', 'det3', 'cross', 'dot', 'col', 'PRESETS_2D', 'PRESETS_3D', 'STEPS', 'predictFor', 'fmt']);
    // det2 = signed shoelace area of the image of the unit square
    const shoelace = (pts) => {
        let s = 0;
        for (let i = 0; i < pts.length; i++) { const [x1, y1] = pts[i], [x2, y2] = pts[(i + 1) % pts.length]; s += x1 * y2 - x2 * y1; }
        return s / 2;
    };
    // det3 by cofactor expansion, independently of the triple product
    const cof3 = (M) => M[0][0] * (M[1][1] * M[2][2] - M[1][2] * M[2][1])
        - M[0][1] * (M[1][0] * M[2][2] - M[1][2] * M[2][0])
        + M[0][2] * (M[1][0] * M[2][1] - M[1][1] * M[2][0]);
    const mul = (A, B) => A.map((r, i) => B[0].map((_, j) => r.reduce((s, _x, k) => s + A[i][k] * B[k][j], 0)));
    for (let t = 0; t < 3000; t++) {
        const A = randM(2);
        const i = [A[0][0], A[1][0]], j = [A[0][1], A[1][1]];
        ok(close(P.det2(A), shoelace([[0, 0], i, [i[0] + j[0], i[1] + j[1]], j]), 1e-9), 'det2 is not the signed area');
        const M = randM(3), N = randM(3);
        ok(close(P.det3(M), cof3(M), 1e-9), 'det3 disagrees with cofactor expansion');
        ok(close(P.det3(mul(M, N)), P.det3(M) * P.det3(N), 1e-7), 'det(MN) != det(M)det(N)');
        // b × c is perpendicular to b and c
        const b = P.col(M, 1), c = P.col(M, 2), bc = P.cross(b, c);
        ok(close(P.dot(bc, b), 0, 1e-9) && close(P.dot(bc, c), 0, 1e-9), 'b × c not perpendicular');
    }
    // the notes' numbers
    const want2 = [3, 1, 3, -1, 0], want3 = [3, 1, null, -1, 0];
    P.PRESETS_2D.forEach((p, k) => ok(close(P.det2(p.M), want2[k]), `2D ${p.name}: det ${P.det2(p.M)} != ${want2[k]}`));
    P.PRESETS_3D.forEach((p, k) => want3[k] !== null && ok(close(P.det3(p.M), want3[k]), `3D ${p.name}: det ${P.det3(p.M)} != ${want3[k]}`));
    // Collapse really is planar; Flatten really is on a line
    ok(close(P.det3(P.PRESETS_3D[4].M), 0) && close(P.det2(P.PRESETS_2D[4].M), 0), 'flat presets are not flat');
    // prompts
    const steps = P.STEPS;
    let prompts = 0;
    const slotCounts = [0, 0, 0, 0];
    for (let i = 0; i < steps.length; i++) {
        const s = steps[i];
        ok(!/undefined|NaN/.test(s.explanation), `step ${i} explanation`);
        const p = P.predictFor(s, steps[i + 1]);
        if (!p) { ok(s.kind !== 'intro', `intro ${i} without prompt`); continue; }
        prompts++;
        const truth = P.fmt(s.dim === 2 ? P.det2(s.target) : P.det3(s.target));
        ok(p.options.length === 4 && new Set(p.options).size === 4, `prompt ${i} options: ${p.options}`);
        ok(p.options[p.correct] === truth, `prompt ${i} marks ${p.options[p.correct]}, det is ${truth}`);
        const landed = steps.slice(i + 1).find(x => x.kind === 'landed');
        ok(landed.explanation.includes(`det = `) && landed.explanation.includes(truth), `prompt ${i} disagrees with the landed step`);
        ok(!/undefined|NaN/.test(p.question + p.because + p.options.join()), `prompt ${i} text`);
        slotCounts[p.correct]++;
    }
    ok(prompts === P.PRESETS_2D.length + P.PRESETS_3D.length, `prompts ${prompts}`);
    ok(Math.max(...slotCounts) <= 3, `answer slots too concentrated: ${slotCounts}`);
    console.log(`determinant                  ${steps.length} steps, ${prompts} prompts, answer slots ${slotCounts}`);
}

console.log(`\n${checks} checks, ${failures} failures`);
process.exitCode = failures ? 1 : 0;
