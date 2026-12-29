import { pageIndex } from '@/data/pageIndex';
import { COMPARISONS } from '@/data/comparisons';
import { markdownFor } from '@/lib/pageMarkdown';
import { BASE_URL } from '@/lib/pageData';

/* Reached as /<section>/<slug>.md through the rewrite in next.config.mjs. Every
   file is written at build time; anything else is a 404. */
export const dynamic = 'force-static';
export const dynamicParams = false;

export function generateStaticParams() {
    return [
        ...pageIndex.map(({ section, slug }) => ({ section, slug })),
        ...COMPARISONS.map(({ slug }) => ({ section: 'compare', slug })),
    ];
}

export async function GET(_request, { params }) {
    const { section, slug } = await params;
    const text = markdownFor(section, slug);
    if (!text) return new Response('Not found\n', { status: 404 });
    return new Response(text, {
        headers: {
            'Content-Type': 'text/markdown; charset=utf-8',
            Link: `<${BASE_URL}/${section}/${slug}>; rel="canonical"`,
        },
    });
}
