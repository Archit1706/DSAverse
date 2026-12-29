// Search and share metadata on every page, and the rules that keep page text
// readable without JavaScript.
import { existsSync, readFileSync, readdirSync } from 'node:fs';
import { checker } from '../lib/harness.mjs';
import { SUBJECTS } from '../../data/subjects.js';

const { ok, done } = checker('seo');
const BLANK = /if \(!(?:step|currentState|state)\) return (?:null|<div className="min-h-screen[^"]*" \/>);/;
const read = (f) => readFileSync(f, 'utf8');
const text = (src, key) => new RegExp(`\\n    ${key}:\\s*(['"\`])((?:\\\\.|(?!\\1).)*)\\1`, 's').exec(src)?.[2].replace(/\\(.)/g, '$1') ?? null;
const sitemap = read('app/sitemap.js');
const titles = new Map();

ok(!existsSync('app/loading.js'), 'no root loading.js');
for (const section of SUBJECTS.flatMap((s) => s.sections)) {
    ok(!existsSync(`app/${section}/loading.js`), `${section}: loading.js hides the page from readers without JavaScript`);
    ok(sitemap.includes(`"${section}"`), `${section}: missing from the sitemap`);
    const own = read(`app/${section}/layout.js`) + read(`app/${section}/page.js`);
    ok(own.includes('openGraph'), `${section}: no openGraph`);
    ok(!/twitter:/.test(own), `${section}: a twitter block is inherited by every page below it`);
    for (const d of readdirSync(`app/${section}`, { withFileTypes: true })) {
        const file = `app/${section}/${d.name}/layout.js`;
        if (!d.isDirectory() || !existsSync(file)) continue;
        const route = `/${section}/${d.name}`, src = read(file), title = text(src, 'title');
        ok(title && title.length <= 70, `${route}: title is ${title?.length} characters`);
        ok(!titles.has(title), `${route}: same title as ${titles.get(title)}`);
        titles.set(title, route);
        ok((text(src, 'description')?.length ?? 0) >= 70, `${route}: short description`);
        ok(new RegExp(`canonical:\\s*['"]${route}['"]`).test(src), `${route}: canonical`);
        ok(src.includes('openGraph'), `${route}: no openGraph`);
        ok(new RegExp(`<RelatedPages route=["']${route}["']`).test(src), `${route}: no RelatedPages, so no summary or structured data`);
        const page = read(`app/${section}/${d.name}/page.js`);
        const main = page.slice(page.search(/export default function|const quizQuestions/));
        ok(!(BLANK.test(main) && /setStepHistory\] = useState\(\[\]\)/.test(main)), `${route}: returns nothing until its steps are built in an effect, so its HTML is empty`);
        ok(sitemap.includes(`"${d.name}"`), `${route}: missing from the sitemap`);
    }
}
for (const icon of JSON.parse(read('public/manifest.json')).icons) ok(existsSync(`public${icon.src}`), icon.src);
done(`${titles.size} pages`);
