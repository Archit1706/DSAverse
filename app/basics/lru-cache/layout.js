import RelatedPages from '@/components/RelatedPages';

export const metadata = {
    title: 'LRU Cache Visualizer – Hash Map and Linked List',
    description: 'Watch an LRU cache handle get and put in O(1): a hash map finds the key, a doubly linked list tracks what was used last. Run your own operations, with Python code.',
    keywords: ['lru cache', 'lru cache implementation', 'lru cache python', 'least recently used', 'cache eviction', 'doubly linked list', 'leetcode 146'],
    openGraph: {
        title: 'LRU Cache Visualizer – DSAverse',
        description: 'Step through get and put, see what gets evicted, and find the access pattern that never hits.',
        images: [{ url: '/og-image.png', width: 1200, height: 630 }],
    },
    alternates: { canonical: '/basics/lru-cache' },
};

export default function Layout({ children }) {
    return (
        <>
            {children}
            <RelatedPages route="/basics/lru-cache" />
        </>
    );
}
