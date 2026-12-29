/* Server-side lookups over the generated data, shared by the page footer block,
   the Markdown versions and llms.txt. Import it from server components and
   route handlers only: it pulls in the whole quiz bank. */
import { pageIndex } from '@/data/pageIndex';
import { quizBank } from '@/data/quizBank';
import { SUBJECTS, subjectOfSection } from '@/data/subjects';

export const BASE_URL = 'https://dsa-verse.vercel.app';

const byRoute = new Map(pageIndex.map((p) => [p.route, p]));
const quizByRoute = new Map();
for (const q of quizBank) {
    if (!quizByRoute.has(q.route)) quizByRoute.set(q.route, []);
    quizByRoute.get(q.route).push(q);
}

export const pageOf = (route) => byRoute.get(route) ?? null;
export const pagesIn = (section) => pageIndex.filter((p) => p.section === section);

/** A page's quiz as plain question, answer and reason. */
export const questionsOf = (route) => (quizByRoute.get(route) ?? []).map((q) => ({
    question: q.question,
    answer: q.options[q.correct],
    why: q.explanation,
}));

const SMALL = new Set(['and', 'of', 'the', 'like']);
/** 'rag-and-vector-search' → 'RAG and Vector Search' */
export const sectionName = (slug) => slug.split('-')
    .map((w) => (w === 'rag' ? 'RAG' : SMALL.has(w) ? w : w[0].toUpperCase() + w.slice(1)))
    .join(' ');

export const subjectName = (section) => SUBJECTS.find((s) => s.id === subjectOfSection(section))?.name ?? null;

/** The facts worth stating about a page, as [label, value] pairs. */
export const factsOf = (page) => [
    ['Time', page.time],
    ['Space', page.space],
    ['Key formula', page.formula],
    ['Builds on', Array.isArray(page.prereq) ? page.prereq.join(', ') : page.prereq],
    ['Technique', page.pattern],
    ['Difficulty', page.difficulty],
].filter(([, value]) => typeof value === 'string' && value);

/** JSON for a <script> tag: "<" is escaped so no string can close the tag. */
export const jsonLdText = (data) => JSON.stringify(data).replace(/</g, '\\u003c');
