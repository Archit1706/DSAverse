/**
 * Runs the test suites, several at a time, each in its own process.
 *
 *   npm test                      every suite
 *   npm test -- transformers      suites whose path contains "transformers"
 *   npm test -- hnsw chunking     either of two filters
 *   npm test -- --jobs 4          fewer at once (default: half the CPU threads, at most 8)
 *   npm test -- hnsw --verbose    print a suite's full output
 *
 * A suite fails if it reports a failure, exits non-zero, crashes, times out or
 * runs no checks at all. Suites that compare against Python (numpy,
 * scikit-learn, PyTorch) are skipped, and listed as skipped, where those
 * packages are missing.
 */
import { spawn, spawnSync } from 'node:child_process';
import { mkdtempSync, readFileSync, readdirSync, rmSync } from 'node:fs';
import { availableParallelism, tmpdir } from 'node:os';
import path from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';

const self = fileURLToPath(import.meta.url);
const here = path.dirname(self);
const root = path.dirname(here);
const TIMEOUT_MS = 10 * 60 * 1000;

/* Child mode. Some suites are scripts that set their own exit code; others
   export their result, or a function returning it, and would otherwise run
   nothing and pass. */
if (process.argv[2] === '--one') {
    const file = process.argv[3];
    process.argv = [process.argv[0], file, root];
    const mod = await import(pathToFileURL(file).href);
    const result = typeof mod.default === 'function' ? await mod.default() : mod.default;
    if (typeof result?.checks === 'number') {
        console.log(`total: ${result.checks} checks, ${result.failures} failures`);
        process.exit(result.failures ? 1 : 0);
    }
} else {
    await main(process.argv.slice(2));
}

async function main(args) {
    const verbose = args.includes('--verbose');
    const at = args.indexOf('--jobs');
    const jobs = at >= 0 ? Number(args[at + 1]) : Math.min(8, Math.max(1, availableParallelism() >> 1));
    if (!Number.isInteger(jobs) || jobs < 1) throw new Error('--jobs needs a positive whole number');
    const filters = args.filter((a, i) => !a.startsWith('--') && (at < 0 || i !== at + 1));

    const files = readdirSync(here, { recursive: true })
        .map(f => f.replaceAll('\\', '/'))
        .filter(f => /\.test\.[cm]js$/.test(f) && (!filters.length || filters.some(x => f.includes(x))));
    if (!files.length) { console.log(`No suite matches ${filters.join(', ')}`); process.exit(1); }

    const needsPython = new Set(files.filter(f => /execFileSync\('python'/.test(readFileSync(path.join(here, f), 'utf8'))));
    const python = !needsPython.size || spawnSync('python', ['-c', 'import numpy, sklearn, torch']).status === 0;
    const skipped = python ? [] : [...needsPython].sort();

    // The slowest suites start first, so the run is not left waiting for one of them.
    const SLOW = ['neural-network-playground', 'dropout-and-weight-decay', 'normalization', 'neural-networks/', 'multi-head', 'causal-masking'];
    const rank = (f) => { const i = SLOW.findIndex(s => f.includes(s)); return i < 0 ? SLOW.length : i; };
    const queue = files.filter(f => python || !needsPython.has(f)).sort((a, b) => rank(a) - rank(b) || (a < b ? -1 : 1));

    const t0 = Date.now();
    const failed = [];
    let checks = 0;
    const total = queue.length;
    const worker = async () => {
        for (let f = queue.shift(); f; f = queue.shift()) {
            const r = await runSuite(f);
            checks += r.checks;
            if (!r.ok) failed.push(f);
            console.log(`${r.ok ? 'pass' : 'FAIL'}  ${f.padEnd(66)} ${r.checks.toLocaleString('en-US').padStart(10)} checks  ${r.seconds.toFixed(1).padStart(6)} s${r.why ? `  (${r.why})` : ''}`);
            if (verbose || !r.ok) console.log(r.output.trim().split('\n').slice(verbose ? 0 : -30).map(l => `      ${l}`).join('\n'));
        }
    };
    await Promise.all(Array.from({ length: jobs }, worker));

    for (const f of skipped) console.log(`skip  ${f}  (needs Python with numpy, scikit-learn and torch)`);
    console.log(`\n${total - failed.length} of ${total} suites passed, ${checks.toLocaleString('en-US')} checks, ${Math.round((Date.now() - t0) / 1000)} s${skipped.length ? `; ${skipped.length} skipped` : ''}`);
    if (failed.length) console.log(`Failed: ${failed.sort().join(', ')}`);
    process.exitCode = failed.length ? 1 : 0;
}

function runSuite(f) {
    return new Promise((resolve) => {
        const started = Date.now();
        // A private temp folder per suite: they write sliced modules and Python
        // snippets there, and two at once must not share a file.
        const tmp = mkdtempSync(path.join(tmpdir(), 'dsaverse-suite-'));
        const child = spawn(process.execPath, ['--no-warnings', self, '--one', path.join(here, f)], {
            cwd: root, env: { ...process.env, TEMP: tmp, TMP: tmp, TMPDIR: tmp },
        });
        let output = '', timedOut = false;
        const timer = setTimeout(() => { timedOut = true; child.kill(); }, TIMEOUT_MS);
        child.stdout.on('data', d => { output += d; });
        child.stderr.on('data', d => { output += d; });
        child.on('close', (code) => {
            clearTimeout(timer);
            rmSync(tmp, { recursive: true, force: true, maxRetries: 3 });
            const checks = countChecks(output);
            const why = timedOut ? 'timed out' : code !== 0 ? `exit code ${code}` : checks === 0 ? 'no checks ran' : '';
            resolve({ ok: !why, why, checks, output, seconds: (Date.now() - started) / 1000 });
        });
    });
}

/** Checks a suite reports: its own total if it prints one, else the sum of its lines. */
function countChecks(output) {
    const num = (s) => Number(s.replaceAll(',', ''));
    const totals = [...output.matchAll(/^total: (\d+) checks/gm)];
    if (totals.length) return num(totals.at(-1)[1]);
    const each = [...output.matchAll(/assertions=(\d+)|(?<![=\d,])(\d[\d,]*) (?:checks|(?:ground-truth )?assertions)\b/g)];
    return each.reduce((s, m) => s + num(m[1] ?? m[2]), 0);
}
