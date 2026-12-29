import { pageIndex } from '@/data/pageIndex';
import { COMPARISONS } from '@/data/comparisons';
import { markdownFor } from '@/lib/pageMarkdown';

/* Every page's Markdown in one file, for agents that prefer a single fetch. */
export const dynamic = 'force-static';

export function GET() {
    const pages = [
        ...COMPARISONS.map((c) => markdownFor('compare', c.slug)),
        ...pageIndex.map((p) => markdownFor(p.section, p.slug)),
    ];
    return new Response(pages.join('\n---\n\n'), { headers: { 'Content-Type': 'text/plain; charset=utf-8' } });
}
