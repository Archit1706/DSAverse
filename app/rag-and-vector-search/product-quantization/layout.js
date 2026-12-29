import RelatedPages from '@/components/RelatedPages';

export const metadata = {
    title: 'Product Quantization – PQ Codes, ADC Tables and Recall',
    description: 'Cut each vector into slices, store only the nearest centroid id per slice, and score vectors with table lookups. Work an asymmetric distance by hand in 2D, then measure recall@10 and memory on MiniLM embeddings of this site\'s pages.',
    keywords: ['product quantization', 'PQ', 'vector compression', 'asymmetric distance computation', 'ADC', 'codebook', 'IVF-PQ', 'FAISS', 'k-means', 'approximate nearest neighbor', 'vector search', 'recall@k', 're-ranking'],
    openGraph: {
        title: 'Product Quantization – DSAverse',
        description: 'Store a vector as a few small centroid ids and search it with table lookups. Check the sums by hand, then measure what the compression costs.',
        images: [{ url: '/og-image.png' }],
    },
    alternates: { canonical: '/rag-and-vector-search/product-quantization' },
};

export default function Layout({ children }) {
    return (
        <>
            {children}
            <RelatedPages route="/rag-and-vector-search/product-quantization" />
        </>
    );
}
