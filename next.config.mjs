/** @type {import('next').NextConfig} */
const nextConfig = {
    // Several local sessions sometimes work in this checkout at once, and
    // `next dev` / `next build` corrupt each other when they share `.next`.
    // NEXT_DIST_DIR gives each one its own build directory; deployments never
    // set it, so they keep the default.
    distDir: process.env.NEXT_DIST_DIR || '.next',
    typescript: {
        ignoreBuildErrors: true,
    },
    eslint: {
        ignoreDuringBuilds: true,
    },
    // /sorting/bubble-sort.md is the same page as Markdown, for AI agents and
    // anything else that would rather not parse the visualizer.
    async rewrites() {
        return [{ source: '/:section/:slug.md', destination: '/md/:section/:slug' }];
    },
    // The HTML page is the one to rank, so keep its Markdown copy, and the
    // files built from the same text, out of search results.
    async headers() {
        const noindex = [{ key: 'X-Robots-Tag', value: 'noindex' }];
        return [
            { source: '/:section/:slug.md', headers: noindex },
            { source: '/md/:path*', headers: noindex },
            { source: '/llms-full.txt', headers: noindex },
        ];
    },
};

export default nextConfig;
