import { SUBJECTS } from '@/data/subjects';
import { COMPARISONS } from '@/data/comparisons';
import { totalPages, totalQuestions } from '@/data/learningStats';
import { BASE_URL, pagesIn, sectionName } from '@/lib/pageData';

/* A map of the site for AI agents, in the llms.txt format (llmstxt.org). */
export const dynamic = 'force-static';

export function GET() {
    const lines = [
        '# DSAverse', '',
        `> Free interactive visualizers for data structures and algorithms, core computer science, mathematics and AI. ${totalPages} pages, ${totalQuestions} quiz questions, no sign-up.`, '',
        `Every page listed here has a plain Markdown version: the links below point to it. Remove ".md" for the interactive page, which is the one to give to a person. All pages in one file: ${BASE_URL}/llms-full.txt`, '',
        'You may quote and summarise these pages. Please link to the page you used.', '',
    ];
    for (const subject of SUBJECTS) {
        for (const section of subject.sections) {
            const pages = pagesIn(section);
            if (!pages.length) continue;
            lines.push(`## ${subject.shortName}: ${sectionName(section)}`, '');
            for (const p of pages) lines.push(`- [${p.name}](${BASE_URL}${p.route}.md): ${p.description}`);
            lines.push('');
        }
    }
    lines.push('## Comparisons', '');
    for (const c of COMPARISONS) lines.push(`- [${c.title}](${BASE_URL}/compare/${c.slug}.md): ${c.description}`);
    lines.push('', '## Reference', '', `- [Complexity cheatsheet](${BASE_URL}/cheatsheet): time and space complexity tables`, '');
    return new Response(lines.join('\n'), { headers: { 'Content-Type': 'text/plain; charset=utf-8' } });
}
