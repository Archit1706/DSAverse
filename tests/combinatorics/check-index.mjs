/* The section index: every card's slug is a page directory (or a cross-link
   href to a page that exists), every card has a Unicode formula and a prereq,
   and the generator-facing shape (one top-level array with slug:) holds. */
import { readFileSync, existsSync, readdirSync } from 'node:fs';
import { ROOT, makeChecker } from './harness.mjs';

export function checkIndex(section, expectedOrder, crossLinks) {
    const { ok, report } = makeChecker(`${section} index`);
    const src = readFileSync(`${ROOT}/app/${section}/page.js`, 'utf8');
    ok(!src.startsWith('"use client"'), 'index must be a server component');
    const start = src.indexOf('const pages = [');
    ok(start > 0, 'no pages array');
    let depth = 0, i = src.indexOf('[', start), inStr = null;
    const open = i;
    for (; i < src.length; i++) {
        const c = src[i];
        if (inStr) { if (c === String.fromCharCode(92)) { i++; continue; } if (c === inStr) inStr = null; continue; }
        if (c === "'" || c === '"' || c === '`') { inStr = c; continue; }
        if (c === '[') depth++;
        if (c === ']') { depth--; if (depth === 0) break; }
    }
    const literal = src.slice(open, i + 1);
    const cards = new Function('proxy', `with (proxy) { return ${literal}; }`)(new Proxy({}, { has: () => true, get: (_, k) => (k === Symbol.unscopables ? undefined : null) }));
    const own = cards.filter(c => !c.href);
    ok(JSON.stringify(own.map(c => c.slug)) === JSON.stringify(expectedOrder), `card order ${own.map(c => c.slug)}`);
    const dirs = readdirSync(`${ROOT}/app/${section}`, { withFileTypes: true }).filter(d => d.isDirectory()).map(d => d.name);
    ok(JSON.stringify([...dirs].sort()) === JSON.stringify([...expectedOrder].sort()), `directories ${dirs}`);
    for (const c of cards) {
        ok(c.name && c.description && c.difficulty && c.pattern && c.formula && c.prereq && c.available === true, `card ${c.slug} missing a field`);
        ok(!/\[a-zA-Z]|\^\{|_\{/.test(c.formula + c.description), `card ${c.slug} uses LaTeX`);
        if (c.href) ok(existsSync(`${ROOT}/app${c.href}/page.js`), `cross-link ${c.href} has no page`);
        else {
            ok(existsSync(`${ROOT}/app/${section}/${c.slug}/page.js`) && existsSync(`${ROOT}/app/${section}/${c.slug}/layout.js`), `page ${c.slug} missing`);
            const layout = readFileSync(`${ROOT}/app/${section}/${c.slug}/layout.js`, 'utf8');
            ok(layout.includes(`canonical: '/${section}/${c.slug}'`), `${c.slug} layout canonical`);
            ok(layout.includes(`<RelatedPages route="/${section}/${c.slug}" />`), `${c.slug} layout RelatedPages route`);
            ok(/openGraph/.test(layout) && /keywords/.test(layout) && /description/.test(layout), `${c.slug} layout metadata`);
            // the nav derives a slug from the name with toSlug(); it must round-trip
            const toSlug = (s) => s.toLowerCase().replace(/'/g, '').replace(/[()]/g, '').replace(/[\s:]+/g, '-');
            ok(toSlug(c.name) === c.slug, `name "${c.name}" -> ${toSlug(c.name)}, not ${c.slug}`);
        }
    }
    const names = cards.map(c => c.name);
    ok(new Set(names).size === names.length, 'duplicate card names');
    for (const [name, href] of Object.entries(crossLinks)) ok(cards.some(c => c.name === name && c.href === href), `cross-link ${name} -> ${href}`);
    const sectionLayout = readFileSync(`${ROOT}/app/${section}/layout.js`, 'utf8');
    ok(sectionLayout.includes(`canonical: '/${section}'`) && sectionLayout.includes('<Navbar />') && sectionLayout.includes('<Footer />'), 'section layout');
    ok(!existsSync(`${ROOT}/app/${section}/loading.js`), 'no loading.js: it moves the page into a hidden block');
    const res = report();
    console.log(`${section} index: ${res.checks} checks, ${res.failures} failures, ${cards.length} cards`);
    return res;
}
