import React from 'react';
import Link from 'next/link';
import { ArrowRight, ChevronRight, FileText, Repeat2, Layers, Compass, Shuffle } from 'lucide-react';
import { related } from '@/data/related';
import MarkVisited from '@/components/MarkVisited';
import { BASE_URL, factsOf, jsonLdText, pageOf, questionsOf, sectionName, subjectName } from '@/lib/pageData';
import { SUBJECTS, subjectOfPath } from '@/data/subjects';

/* Mirrors the kinds emitted by scripts/build-learning-data.mjs. Numeric order
   is display order there too, so sorting the groups descending is enough. */
const KIND = {
    3: { label: 'The same algorithm, another angle', icon: Repeat2, tone: 'text-amber-400' },
    2: { label: 'Same pattern', icon: Compass, tone: 'text-emerald-400' },
    1: { label: 'Related elsewhere on the site', icon: Shuffle, tone: 'text-indigo-400' },
    0: { label: 'More in this section', icon: Layers, tone: 'text-slate-400' },
};

/** What search engines read about a page. It only repeats what the page shows. */
function structuredData(page, questions) {
    const url = BASE_URL + page.route;
    const crumbs = [['DSAverse', BASE_URL], [sectionName(page.section), `${BASE_URL}/${page.section}`], [page.name, url]];
    return {
        '@context': 'https://schema.org',
        '@graph': [
            {
                '@type': 'LearningResource',
                '@id': `${url}#resource`,
                url,
                name: page.name,
                description: page.description,
                learningResourceType: 'Interactive visualization',
                interactivityType: 'active',
                ...(page.difficulty ? { educationalLevel: page.difficulty } : {}),
                about: { '@type': 'Thing', name: page.name },
                inLanguage: 'en',
                isAccessibleForFree: true,
                isPartOf: { '@id': `${BASE_URL}/#website` },
                publisher: { '@id': `${BASE_URL}/#organization` },
            },
            {
                '@type': 'BreadcrumbList',
                itemListElement: crumbs.map(([name, item], i) => ({ '@type': 'ListItem', position: i + 1, name, item })),
            },
            ...(questions.length ? [{
                '@type': 'Quiz',
                '@id': `${url}#quiz`,
                about: { '@type': 'Thing', name: page.name },
                educationalAlignment: [{ '@type': 'AlignmentObject', alignmentType: 'educationalSubject', targetName: subjectName(page.section) ?? 'Computer Science' }],
                hasPart: questions.map((q) => ({
                    '@type': 'Question',
                    eduQuestionType: 'Flashcard',
                    text: q.question,
                    acceptedAnswer: { '@type': 'Answer', text: q.answer },
                })),
            }] : []),
        ],
    };
}

/**
 * The page in words. A visualizer is mostly controls and SVG, so without this a
 * reader who cannot run it (a search crawler, an AI agent, a screen reader)
 * gets very little. Answers stay folded so they do not spoil the quiz above.
 */
function PageSummary({ page, questions }) {
    const facts = factsOf(page);
    return (
        <section aria-labelledby="page-summary" className="max-w-7xl mx-auto px-4 sm:px-6 lg:px-8 pb-6">
            <div className="bg-slate-900/70 rounded-2xl border border-slate-700/50 p-6">
                <h2 id="page-summary" className="text-lg font-semibold text-slate-100 mb-2">{page.name} in short</h2>
                {page.description && <p className="text-sm text-slate-300 leading-relaxed max-w-3xl">{page.description}</p>}
                {facts.length > 0 && (
                    <dl className="mt-4 flex flex-wrap gap-x-8 gap-y-3">
                        {facts.map(([label, value]) => (
                            <div key={label}>
                                <dt className="text-xs text-slate-400">{label}</dt>
                                <dd className="text-sm text-slate-100">{value}</dd>
                            </div>
                        ))}
                    </dl>
                )}
                {questions.length > 0 && (
                    <>
                        <h3 className="mt-6 mb-2 text-sm font-semibold text-slate-200">Questions and answers</h3>
                        <div className="divide-y divide-slate-800 border-y border-slate-800">
                            {questions.map((q) => (
                                <details key={q.question} className="group py-3">
                                    <summary className="flex items-start gap-2 cursor-pointer list-none text-sm text-slate-200 hover:text-white">
                                        <ChevronRight className="h-4 w-4 mt-0.5 flex-shrink-0 text-slate-500 transition-transform group-open:rotate-90" />
                                        {q.question}
                                    </summary>
                                    <p className="mt-2 pl-6 text-sm text-slate-300 leading-relaxed max-w-3xl"><strong className="text-slate-100">{q.answer.replace(/[.\s]+$/, '')}.</strong> {q.why}</p>
                                </details>
                            ))}
                        </div>
                    </>
                )}
                <a href={`${page.route}.md`} rel="nofollow" className="mt-4 inline-flex items-center gap-1.5 text-xs text-slate-400 hover:text-slate-200">
                    <FileText className="h-3.5 w-3.5" />Read this page as Markdown
                </a>
            </div>
        </section>
    );
}

/**
 * Everything below a visualizer: its summary, sibling links, structured data
 * and the visit record. Rendered from each page's layout, so the visualizer
 * pages themselves stay untouched. A server component, so none of the data it
 * reads is sent to the browser.
 */
export default function RelatedPages({ route }) {
    const page = pageOf(route);
    const questions = questionsOf(route);
    return (
        <>
            <MarkVisited route={route} />
            {page && (
                <>
                    <script type="application/ld+json" dangerouslySetInnerHTML={{ __html: jsonLdText(structuredData(page, questions)) }} />
                    <PageSummary page={page} questions={questions} />
                </>
            )}
            <SeeAlso route={route} />
        </>
    );
}

function SeeAlso({ route }) {
    const entry = related.map?.[route];
    if (!entry || !entry.length) return null;

    // Group by kind so each heading is accurate rather than a generic "related".
    // Topical matches (kind 1) are further split by subject: a link that
    // crosses from DSA into CS Core — LRU cache to page replacement, Dijkstra to
    // link-state routing — is the most useful kind on the site, so it gets its
    // own heading naming the subject it leads into.
    const here = subjectOfPath(route);
    const groups = new Map();
    for (const [idx, kind] of entry) {
        const target = related.routes[idx];
        const there = kind === 1 ? subjectOfPath(target) : null;
        const key = kind === 1 ? `1|${there ?? ''}` : String(kind);
        if (!groups.has(key)) groups.set(key, { kind, there, items: [] });
        groups.get(key).items.push({ route: target, title: related.titles[idx] });
    }
    const crosses = (g) => (g.kind === 1 && g.there && g.there !== here ? 1 : 0);
    const ordered = [...groups.entries()]
        .sort(([, a], [, b]) => b.kind - a.kind || crosses(b) - crosses(a));

    return (
        <section className="max-w-7xl mx-auto px-4 sm:px-6 lg:px-8 pb-12">
            <div className="bg-slate-900/70 rounded-2xl border border-slate-700/50 p-6">
                <h2 className="text-sm font-semibold text-slate-300 uppercase tracking-wider mb-4">
                    See also
                </h2>
                <div className="space-y-5">
                    {ordered.map(([key, { kind, there, items }]) => {
                        const meta = KIND[kind] ?? KIND[0];
                        const Icon = meta.icon;
                        let label = meta.label;
                        if (kind === 1 && there) {
                            const subject = SUBJECTS.find(s => s.id === there);
                            label = there !== here
                                ? `Related in ${subject.name}`
                                : `Related elsewhere in ${subject.shortName}`;
                        }
                        return (
                            <div key={key}>
                                <div className={`flex items-center gap-1.5 text-[11px] uppercase tracking-wide mb-2 ${meta.tone}`}>
                                    <Icon className="h-3 w-3" />{label}
                                </div>
                                <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-2">
                                    {items.map(it => (
                                        <Link key={it.route} href={it.route}
                                            className="group flex items-center justify-between gap-2 px-3 py-2.5 rounded-lg bg-slate-800/50 border border-slate-700/50 hover:border-indigo-500/60 transition-colors">
                                            <span className="text-sm text-slate-300 group-hover:text-white truncate">{it.title}</span>
                                            <ArrowRight className="h-3.5 w-3.5 text-slate-600 group-hover:text-indigo-400 flex-shrink-0 transition-colors" />
                                        </Link>
                                    ))}
                                </div>
                            </div>
                        );
                    })}
                </div>
            </div>
        </section>
    );
}
