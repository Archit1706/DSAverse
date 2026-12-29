import RelatedPages from '@/components/RelatedPages';

export const metadata = {
    title: 'A* Search Algorithm Visualizer – A* vs Dijkstra',
    description: 'Watch the A* search algorithm find the cheapest route on a grid, step by step, with g, h and f shown. Compare it with Dijkstra and greedy search on the same map. Python code included.',
    keywords: ['a star algorithm', 'a* search', 'a star visualization', 'a* vs dijkstra', 'pathfinding', 'heuristic', 'admissible heuristic', 'manhattan distance'],
    openGraph: {
        title: 'A* Search Visualizer – DSAverse',
        description: 'A*, Dijkstra and greedy search on the same map: see which cells each one opens and what its route costs.',
        images: [{ url: '/og-image.png', width: 1200, height: 630 }],
    },
    alternates: { canonical: '/graph-algorithms/a-star-search' },
};

export default function Layout({ children }) {
    return (
        <>
            {children}
            <RelatedPages route="/graph-algorithms/a-star-search" />
        </>
    );
}
