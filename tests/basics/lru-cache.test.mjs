// The step generator against an independent LRU built on Map insertion order.
import { checker } from '../lib/harness.mjs';
import { createRng } from '../../lib/random.js';
import { PRESETS, generateSteps, parseOps } from '../../lib/visualizers/lruCache.js';

const { ok, clean, done } = checker('lru-cache');

function check({ capacity, ops, fill = false }) {
    const steps = generateSteps({ capacity, ops, fill });
    ok(steps.length === ops.length + 2, 'one step per operation, plus start and end');
    const map = new Map();
    let hits = 0, misses = 0;
    ops.forEach((op, i) => {
        const [verb, key, value] = op.split(' ');
        let evicted = null;
        const store = (v) => {
            if (!map.has(key) && map.size === capacity) { evicted = map.keys().next().value; map.delete(evicted); }
            map.delete(key); map.set(key, v);
        };
        if (verb === 'put') store(value);
        else if (map.has(key)) { hits++; store(map.get(key)); }
        else { misses++; if (fill) store('•'); }
        const s = steps[i + 1];
        const want = [...map].reverse().map(([k, v]) => k + v).join();
        ok(s.order.map((e) => e.key + e.value).join() === want, () => `${ops.join('; ')} @${i}: ${want}`);
        ok(s.evicted === evicted && s.hits === hits && s.misses === misses, () => `${op} @${i} evicted ${s.evicted} want ${evicted}`);
        ok(s.order.length <= capacity && s.opIndex === i, 'fits');
        ok(clean(s.explanation), s.explanation);
    });
    return steps.at(-1);
}

PRESETS.forEach(check);
ok(check(PRESETS[1]).hits === 0, 'the loop never hits');
const rng = createRng(1);
for (let t = 0; t < 1500; t++) {
    const ops = Array.from({ length: rng.int(1, 14) }, () => { const k = rng.pick(['A', 'B', 'C', 'D', 'E']); return rng.chance(0.5) ? `put ${k} ${rng.int(1, 9)}` : `get ${k}`; });
    check({ capacity: rng.int(1, 5), ops, fill: rng.chance(0.3) });
}
ok(parseOps('put a 1, get a\nnonsense, put b').join('|') === 'put A 1|get A', 'parser keeps only valid operations');
// The quiz's own claims.
ok(generateSteps({ capacity: 2, ops: ['put A 1', 'put B 1', 'get A', 'put C 1'] })[4].evicted === 'B', 'quiz 2');
done();
