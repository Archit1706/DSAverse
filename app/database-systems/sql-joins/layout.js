import RelatedPages from '@/components/RelatedPages';

export const metadata = {
    title: 'SQL Joins Visualizer – INNER, LEFT, RIGHT, FULL',
    description: 'SQL joins explained visually, row by row: INNER, LEFT, RIGHT, FULL OUTER and CROSS JOIN on the same two tables, with NULLs and duplicate matches that Venn diagrams hide.',
    keywords: ['sql joins', 'sql joins explained', 'inner join', 'left join', 'right join', 'full outer join', 'cross join', 'sql joins diagram', 'left join vs inner join'],
    openGraph: {
        title: 'SQL Joins Visualizer – DSAverse',
        description: 'Step through every join type on the same two tables and see exactly which rows each one adds or drops.',
        images: [{ url: '/og-image.png', width: 1200, height: 630 }],
    },
    alternates: { canonical: '/database-systems/sql-joins' },
};

export default function Layout({ children }) {
    return (
        <>
            {children}
            <RelatedPages route="/database-systems/sql-joins" />
        </>
    );
}
