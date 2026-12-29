/* An LRU cache as the textbook builds it: a hash map from key to node, and a
   doubly linked list kept in order of use. `order` is that list, most recently
   used first. */

export const PRESETS = [
    { name: 'Classic eviction', capacity: 3, ops: ['put A 1', 'put B 2', 'put C 3', 'get A', 'put D 4', 'get B', 'get A', 'put C 9'] },
    { name: 'A loop that never hits', capacity: 3, ops: ['get A', 'get B', 'get C', 'get D', 'get A', 'get B', 'get C', 'get D'], fill: true },
    { name: 'A hot key', capacity: 2, ops: ['put A 1', 'put B 2', 'get A', 'put C 3', 'get A', 'put D 4', 'get A', 'get C'] },
];

export function parseOps(text) {
    return text.split(/[\n,]+/).map((s) => s.trim()).filter(Boolean).slice(0, 14).map((s) => {
        const [verb, key, value] = s.split(/\s+/);
        const v = verb?.toLowerCase();
        if (v === 'get' && key) return `get ${key.toUpperCase().slice(0, 3)}`;
        if (v === 'put' && key && value) return `put ${key.toUpperCase().slice(0, 3)} ${value.slice(0, 4)}`;
        return null;
    }).filter(Boolean);
}

/** With `fill`, a missed get loads the key, the way a read-through cache does. */
export function generateSteps({ capacity, ops, fill = false }) {
    let order = [];
    let hits = 0, misses = 0;
    const steps = [];
    const push = (step) => steps.push({ order: order.map((e) => ({ ...e })), capacity, hits, misses, active: null, evicted: null, opIndex: -1, ...step });
    push({ phase: 'start', explanation: `An empty cache with room for ${capacity} keys. The hash map finds a key in O(1); the linked list remembers the order of use, most recent on the left.` });

    const store = (key, value, opIndex, why) => {
        let evicted = null;
        if (order.length === capacity) evicted = order.pop();
        order.unshift({ key, value });
        push({
            opIndex, active: key, evicted: evicted?.key ?? null, phase: evicted ? 'evict' : 'insert',
            explanation: evicted
                ? `${why} The cache is full, so the key at the right end, ${evicted.key}, is dropped: it has gone unused the longest. ${key} goes in at the front.`
                : `${why} There is room, so ${key} goes in at the front.`,
        });
    };

    ops.forEach((op, opIndex) => {
        const [verb, key, value] = op.split(' ');
        const at = order.findIndex((e) => e.key === key);
        if (verb === 'get') {
            if (at >= 0) {
                hits++;
                const [e] = order.splice(at, 1);
                order.unshift(e);
const move = at === 0 ? `${key} is already at the front.` : `${key} moves to the front: unlink the node and relink it, with no shifting.`;
                push({ opIndex, active: key, phase: 'hit', explanation: `get ${key} is a hit and returns ${e.value}. Reading counts as using, and ${move}` });
            } else {
                misses++;
                if (fill) store(key, '•', opIndex, `get ${key} is a miss, so it is loaded from the slow store.`);
                else push({ opIndex, phase: 'miss', explanation: `get ${key} is a miss: the hash map has no such key, so the answer comes back in O(1) without touching the list.` });
            }
        } else if (at >= 0) {
            order.splice(at, 1);
            order.unshift({ key, value });
            push({ opIndex, active: key, phase: 'update', explanation: `${key} is already cached, so its value becomes ${value} and it moves to the front. Nothing is evicted.` });
        } else store(key, value, opIndex, `put ${key} ${value} is a new key.`);
    });
    push({ phase: 'done', opIndex: ops.length, explanation: `Finished: ${hits} ${hits === 1 ? 'hit' : 'hits'} and ${misses} ${misses === 1 ? 'miss' : 'misses'}. Every operation was a map lookup and a few pointer changes, so each one is O(1) however large the cache is.` });
    return steps;
}
