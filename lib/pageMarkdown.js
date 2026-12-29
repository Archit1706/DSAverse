/* Markdown versions of pages, built once at build time from the same data and
   source files as the pages themselves. */
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { related } from '@/data/related';
import { BASE_URL, factsOf, pageOf, questionsOf, sectionName } from '@/lib/pageData';
import { comparisonBySlug } from '@/data/comparisons';
import { runComparison } from '@/lib/comparisonRuns';

const LITERAL = '`((?:\\\\.|[^`\\\\])*)`';

/** A sample as shown, or null when it depends on live state. Example calls and
    comments that quote the current input are dropped; the code itself is not. */
function plainSample(body) {
    const lines = body.split('\n').filter((l) => !(l.includes('${') && /^(\s*(#|\/\/)|print\b|console\.|[\w ]+=)/.test(l)));
    const code = lines.join('\n').replace(/\\([`$\\])/g, '$1').trim();
    return code && !code.includes('${') ? code : null;
}

/** The code samples a page shows: every code={…} that is a template literal, or
    names one, or picks one from an object of them. Read as text, never run. */
export function codeSamples(src) {
    const out = [];
    for (const use of src.matchAll(new RegExp(`\\bcode=\\{(?:${LITERAL}|(\\w+)(\\[[^\\]]*\\])?)\\}`, 'g'))) {
        const [whole, inline, name, picked] = use;
        const near = src.slice(Math.max(0, use.index - 60), use.index) + src.slice(use.index + whole.length, use.index + whole.length + 60);
        const language = /language="(\w+)"/.exec(near)?.[1] ?? 'python';
        let bodies = [inline];
        if (picked) {
            const object = new RegExp(`const ${name}\\s*=\\s*\\{([\\s\\S]*?)\\n\\s*\\};`).exec(src)?.[1] ?? '';
            bodies = [...object.matchAll(new RegExp(LITERAL, 'g'))].map((m) => m[1]);
        } else if (name) bodies = [new RegExp(`const ${name}\\s*=\\s*${LITERAL}`).exec(src)?.[1]];
        for (const body of bodies) {
            const code = body && plainSample(body.replace(/\r\n/g, '\n'));
            if (code) out.push({ language, code });
        }
    }
    return out;
}

const list = (items) => items.map((i) => `- ${i}`).join('\n');
const table = (head, rows) => [head, head.map(() => '---'), ...rows].map((r) => `| ${r.join(' | ')} |`).join('\n');

function visualizerMarkdown(route) {
    const page = pageOf(route);
    if (!page) return null;
    const src = readFileSync(join(process.cwd(), 'app', page.section, page.slug, 'page.js'), 'utf8');
    const parts = [`# ${page.name}`, page.description, `Interactive version: ${BASE_URL}${route}`];
    const facts = factsOf(page);
    if (facts.length) parts.push('## At a glance', list(facts.map(([k, v]) => `${k}: ${v}`)));
    const code = codeSamples(src);
    if (code.length) parts.push('## Code', ...code.map((c) => '```' + c.language + '\n' + c.code + '\n```'));
    const questions = questionsOf(route);
    if (questions.length) parts.push('## Questions and answers', ...questions.map((q) => `### ${q.question}\n\n**${q.answer}**\n\n${q.why}`));
    const links = (related.map[route] ?? []).map(([i]) => `[${related.titles[i]}](${BASE_URL}${related.routes[i]}.md)`);
    if (links.length) parts.push('## Related', list(links));
    parts.push(`Section: [${sectionName(page.section)}](${BASE_URL}/${page.section}). Source: DSAverse.`);
    return parts.join('\n\n') + '\n';
}

function comparisonMarkdown(slug) {
    const c = comparisonBySlug(slug);
    if (!c) return null;
    const run = runComparison(c.run);
    return [
        `# ${c.title}`, c.answer, `Page: ${BASE_URL}/compare/${c.slug}`,
        '## Side by side', table(['', c.a.name, c.b.name], c.rows),
        ...(run ? ['## Measured', run.setup, table(run.head, run.rows), run.reading] : []),
        `## When to use ${c.a.name}`, list(c.a.when), `## When to use ${c.b.name}`, list(c.b.when),
        '## A common mistake', c.mistake,
        '## See each one run', list([c.a, c.b].map((x) => `[${x.label ?? x.name}](${BASE_URL}${x.route}.md)`)),
    ].join('\n\n') + '\n';
}

export const markdownFor = (section, slug) => (section === 'compare' ? comparisonMarkdown(slug) : visualizerMarkdown(`/${section}/${slug}`));
