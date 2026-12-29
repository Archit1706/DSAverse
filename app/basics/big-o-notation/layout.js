import RelatedPages from '@/components/RelatedPages';

export const metadata = {
    title: 'Big-O Notation Visualizer – Time Complexity Explained',
    description: 'Big-O notation explained with a graph you can step through: double n and watch O(1), O(log n), O(n), O(n log n), O(n²) and O(2ⁿ) grow, with counts from real algorithms.',
    keywords: ['big o notation', 'time complexity', 'big o graph', 'big o cheat sheet', 'space complexity', 'O(n log n)', 'algorithm analysis'],
    openGraph: {
        title: 'Big-O Notation Visualizer – DSAverse',
        description: 'Double n and watch six real algorithms respond. One of them goes from instant to centuries.',
        images: [{ url: '/og-image.png', width: 1200, height: 630 }],
    },
    alternates: { canonical: '/basics/big-o-notation' },
};

export default function Layout({ children }) {
    return (
        <>
            {children}
            <RelatedPages route="/basics/big-o-notation" />
        </>
    );
}
