// Every quiz question on the site: well formed, and not guessable without
// reading it. The correct option used to be 2nd or 3rd in 86% of questions and
// the longest one in 61%, so this keeps position and length close to chance.
//   node quiz-balance.test.mjs <repo root>
import fs from 'node:fs';
import path from 'node:path';
import os from 'node:os';
import { execFileSync } from 'node:child_process';
import { pathToFileURL } from 'node:url';
import { checker } from '../lib/harness.mjs';

const root = process.argv[2] ?? process.cwd();
const out = fs.mkdtempSync(path.join(os.tmpdir(), 'dsaverse-test-'));
// Read the questions from the pages themselves, not from data/, which may be stale.
execFileSync(process.execPath, [path.join(root, 'scripts/build-learning-data.mjs'), '--out', out], { cwd: root, stdio: 'ignore' });
const bankFile = path.join(out, 'quizBank.mjs');
fs.copyFileSync(path.join(out, 'quizBank.js'), bankFile);
const bank = Object.values(await import(pathToFileURL(bankFile).href)).find(Array.isArray);

const { ok, done } = checker('quiz-balance');
const pct = (n, d) => (100 * n) / d;
const LETTER_REF = /^both [A-D] and\b|^[A-D] and [A-D] are (both|correct)\b|\b(all|none|both) of the above\b/i;

ok(bank.length >= 792, () => `only ${bank.length} questions found`);
for (const q of bank) {
    const where = `${q.route} "${q.question.slice(0, 60)}"`;
    ok(q.options.length === 4 && q.options.every((o) => typeof o === 'string' && o.trim()), () => `${where}: needs 4 text options`);
    ok(new Set(q.options.map((o) => o.trim().toLowerCase())).size === 4, () => `${where}: repeated option`);
    ok(Number.isInteger(q.correct) && q.correct >= 0 && q.correct < 4, () => `${where}: correct = ${q.correct}`);
    ok([q.question, q.explanation, ...q.options].every((t) => t && !/\$\{|\[object /.test(t)), () => `${where}: empty text or an unfilled template`);
    ok(!q.options.some((o) => LETTER_REF.test(o)), () => `${where}: an option refers to other options by letter`);
    // A correct answer half as long again as every other option stands out.
    const others = q.options.filter((_, i) => i !== q.correct).map((o) => o.length);
    const len = q.options[q.correct].length;
    const longest = Math.max(...others);
    ok(len < 1.5 * longest || len - longest < 12, () => `${where}: correct option has ${len} characters, the next longest ${longest}`);
}

// Ties are shared out, so 25% is chance for every rank.
function lengthRanks(qs) {
    const rank = [0, 0, 0, 0];
    for (const q of qs) {
        const len = q.options[q.correct].length;
        const others = q.options.filter((_, i) => i !== q.correct).map((o) => o.length);
        const below = others.filter((l) => l < len).length;
        const equal = others.filter((l) => l === len).length;
        for (let k = 0; k <= equal; k++) rank[below + k] += 1 / (equal + 1);
    }
    return rank;
}
const positions = (qs) => [0, 1, 2, 3].map((p) => qs.filter((q) => q.correct === p).length);

const pos = positions(bank);
const rank = lengthRanks(bank);
pos.forEach((n, i) => ok(Math.abs(pct(n, bank.length) - 25) <= 5, () => `option ${i + 1} is correct in ${pct(n, bank.length).toFixed(1)}% of questions`));
rank.forEach((n, i) => ok(Math.abs(pct(n, bank.length) - 25) <= 7, () => `correct option is length rank ${i + 1} (1 = shortest) in ${pct(n, bank.length).toFixed(1)}%`));
for (const subject of new Set(bank.map((q) => q.subject))) {
    const qs = bank.filter((q) => q.subject === subject);
    positions(qs).forEach((n, i) => ok(Math.abs(pct(n, qs.length) - 25) <= 10, () => `${subject}: option ${i + 1} is correct in ${pct(n, qs.length).toFixed(1)}%`));
    const longest = pct(lengthRanks(qs)[3], qs.length);
    ok(longest <= 35, () => `${subject}: the longest option is correct in ${longest.toFixed(1)}%`);
}
const byRoute = Map.groupBy(bank, (q) => q.route);
for (const [route, qs] of byRoute) ok(qs.length < 2 || new Set(qs.map((q) => q.correct)).size > 1, () => `${route}: every answer is in the same position`);

console.log(`position ${pos.map((n) => pct(n, bank.length).toFixed(1)).join(' / ')}%, length rank ${rank.map((n) => pct(n, bank.length).toFixed(1)).join(' / ')}% (chance 25)`);
done();
