import Link from 'next/link';
import { ArrowRight, Check } from 'lucide-react';
import { notFound } from 'next/navigation';
import { COMPARISONS, comparisonBySlug } from '@/data/comparisons';
import { runComparison } from '@/lib/comparisonRuns';
import { BASE_URL, jsonLdText } from '@/lib/pageData';

export const dynamicParams = false;
export const generateStaticParams = () => COMPARISONS.map(({ slug }) => ({ slug }));

export async function generateMetadata({ params }) {
    const c = comparisonBySlug((await params).slug);
    if (!c) return {};
    return {
        title: c.heading,
        description: c.description,
        keywords: c.keywords,
        openGraph: {
            type: 'article',
            title: `${c.title} – DSAverse`,
            description: c.description,
            images: [{ url: '/og-image.png', width: 1200, height: 630 }],
        },
        alternates: { canonical: `/compare/${c.slug}`, types: { 'text/markdown': `/compare/${c.slug}.md` } },
    };
}

function DataTable({ head, rows, caption }) {
    return (
        <div className="overflow-x-auto rounded-xl border border-slate-700/60">
            <table className="w-full text-sm">
                <caption className="sr-only">{caption}</caption>
                <thead className="bg-slate-800/70">
                    <tr>{head.map((h, i) => <th key={i} scope="col" className="text-left font-semibold text-slate-100 px-4 py-3">{h}</th>)}</tr>
                </thead>
                <tbody>
                    {rows.map((r) => (
                        <tr key={r[0]} className="border-t border-slate-800">
                            <th scope="row" className="text-left font-normal text-slate-400 px-4 py-3">{r[0]}</th>
                            {r.slice(1).map((v, i) => <td key={i} className="text-slate-200 px-4 py-3">{v}</td>)}
                        </tr>
                    ))}
                </tbody>
            </table>
        </div>
    );
}

const H2 = ({ children }) => <h2 className="text-2xl font-semibold text-slate-100 mt-12 mb-4">{children}</h2>;

export default async function ComparisonPage({ params }) {
    const c = comparisonBySlug((await params).slug);
    if (!c) notFound();
    const run = runComparison(c.run);
    const url = `${BASE_URL}/compare/${c.slug}`;
    const structured = {
        '@context': 'https://schema.org',
        '@graph': [
            {
                '@type': 'TechArticle', '@id': `${url}#article`, headline: c.heading, description: c.description, url,
                image: `${BASE_URL}/og-image.png`, inLanguage: 'en', isAccessibleForFree: true,
                author: { '@type': 'Person', name: 'Archit Rathod', url: 'https://archit-rathod.vercel.app/' },
                publisher: { '@id': `${BASE_URL}/#organization` },
                about: [c.a, c.b].map((x) => ({ '@type': 'Thing', name: x.name, url: BASE_URL + x.route })),
            },
            {
                '@type': 'BreadcrumbList',
                itemListElement: [['DSAverse', BASE_URL], ['Compare', `${BASE_URL}/compare`], [c.title, url]].map(([name, item], i) => ({ '@type': 'ListItem', position: i + 1, name, item })),
            },
        ],
    };
    return (
        <div className="min-h-screen bg-slate-950">
            <script type="application/ld+json" dangerouslySetInnerHTML={{ __html: jsonLdText(structured) }} />
            <div className="bg-gradient-to-r from-slate-700 to-slate-800 text-white">
                <div className="max-w-4xl mx-auto px-4 sm:px-6 lg:px-8 py-12">
                    <nav aria-label="Breadcrumb" className="flex items-center gap-2 mb-6 text-sm">
                        <Link href="/" className="text-indigo-300 hover:text-indigo-200">Home</Link><span className="text-slate-500">/</span>
                        <Link href="/compare" className="text-indigo-300 hover:text-indigo-200">Compare</Link><span className="text-slate-500">/</span>
                        <span className="text-slate-300">{c.title}</span>
                    </nav>
                    <h1 className="text-3xl sm:text-4xl font-bold">{c.heading}</h1>
                    <p className="mt-4 text-lg text-slate-200 leading-relaxed">{c.answer}</p>
                </div>
            </div>
            <article className="max-w-4xl mx-auto px-4 sm:px-6 lg:px-8 pb-16">
                <H2>Side by side</H2>
                <DataTable caption={`${c.title} side by side`} head={['', c.a.name, c.b.name]} rows={c.rows} />

                {run && (
                    <>
                        <H2>Measured, not assumed</H2>
                        <p className="text-slate-300 leading-relaxed mb-4">{run.setup}</p>
                        <DataTable caption={`${c.title} measurements`} head={run.head} rows={run.rows} />
                        <p className="text-slate-300 leading-relaxed mt-4">{run.reading}</p>
                    </>
                )}

                <div className="grid sm:grid-cols-2 gap-x-8">
                    {[c.a, c.b].map((x) => (
                        <section key={x.name}>
                            <H2>When to use {x.name}</H2>
                            <ul className="space-y-2.5">
                                {x.when.map((w) => <li key={w} className="flex gap-2 text-slate-300"><Check className="h-4 w-4 mt-1 flex-shrink-0 text-emerald-400" />{w}</li>)}
                            </ul>
                        </section>
                    ))}
                </div>

                <H2>A common mistake</H2>
                <p className="text-slate-300 leading-relaxed">{c.mistake}</p>

                <H2>See each one run</H2>
                <div className="grid sm:grid-cols-2 gap-3">
                    {[c.a, c.b].map((x) => (
                        <Link key={x.route} href={x.route} className="group flex items-center justify-between gap-2 px-4 py-3 rounded-xl bg-slate-900 border border-slate-700 hover:border-indigo-500 text-slate-200 hover:text-white transition-colors">
                            {x.label ?? `${x.name} visualizer`}<ArrowRight className="h-4 w-4 text-slate-500 group-hover:text-indigo-400" />
                        </Link>
                    ))}
                </div>

                <H2>Other comparisons</H2>
                <ul className="flex flex-wrap gap-2">
                    {COMPARISONS.filter((o) => o.slug !== c.slug).map((o) => (
                        <li key={o.slug}><Link href={`/compare/${o.slug}`} className="inline-block px-3 py-1.5 rounded-full border border-slate-700 text-sm text-slate-300 hover:text-white hover:border-slate-500">{o.title}</Link></li>
                    ))}
                </ul>
            </article>
        </div>
    );
}
