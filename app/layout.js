import localFont from "next/font/local";
import "./globals.css";

/* Self-hosted rather than loaded through next/font/google. That downloads the
   fonts from Google at build time, and Google Fonts intermittently answers
   with extensionless /l/font?kit= URLs that crash next/font's loader
   (vercel/next.js#99114) — which failed production builds on Vercel.

   The files are Google's own variable fonts from github.com/google/fonts
   (SIL Open Font License, see app/fonts/OFL-*.txt), cut down to the Unicode
   ranges Google Fonts serves for them, so every page renders as it did. */
const outfit = localFont({
  src: "./fonts/Outfit-Variable.woff2",
  variable: "--font-outfit",
  weight: "100 900",
  display: "swap",
});

const jetbrainsMono = localFont({
  src: "./fonts/JetBrainsMono-Variable.woff2",
  variable: "--font-jetbrains-mono",
  weight: "100 800",
  display: "swap",
});

const BASE_URL = "https://dsa-verse.vercel.app";

export const metadata = {
  metadataBase: new URL(BASE_URL),
  title: {
    default: "DSAverse – Visualize Data Structures, Algorithms, CS Core, Math & AI",
    template: "%s | DSAverse",
  },
  description:
    "Learn data structures and algorithms, CS core (operating systems, networks, databases), math (probability, linear algebra, calculus) and AI (machine learning, neural networks, transformers, language models, RAG) with interactive visualizations and quizzes.",
  keywords: [
    "data structures", "algorithms", "DSA", "visualizer", "sorting algorithms",
    "searching algorithms", "dynamic programming", "recursion", "binary heap",
    "graph algorithms", "bubble sort", "merge sort", "quick sort", "binary search",
    "computer science", "coding interview", "learn algorithms", "algorithm animation",
    "big O notation", "time complexity", "space complexity",
    "CS core", "operating systems", "computer networks", "database systems",
    "CPU scheduling", "page replacement", "TCP congestion control", "transaction isolation",
    "math visualizer", "combinatorics", "probability", "statistics", "vectors",
    "linear algebra", "eigenvectors", "calculus", "derivatives", "integrals",
    "AI visualizer", "machine learning", "neural networks", "backpropagation",
    "deep learning", "transformers", "self-attention", "attention mechanism",
    "large language models", "tokenization", "word embeddings", "RAG", "vector search", "HNSW",
  ],
  authors: [{ name: "Archit Rathod", url: "https://archit-rathod.vercel.app/" }],
  creator: "DSAverse",
  publisher: "DSAverse",
  openGraph: {
    type: "website",
    locale: "en_US",
    url: BASE_URL,
    siteName: "DSAverse",
    title: "DSAverse – Visualize Data Structures, Algorithms, CS Core, Math & AI",
    description:
      "Step-by-step interactive visualizations for DSA, CS core, math and AI: operating systems, networks, databases, probability, linear algebra, calculus, neural networks, transformers and language models. For students, developers and interview prep.",
    images: [{ url: "/og-image.png", width: 1200, height: 630, alt: "DSAverse: interactive visualizers for DSA, CS Core, Mathematics and AI & ML" }],
  },
  // Title, description and image are left out on purpose: Next fills them in
  // from each page's openGraph. Set here, they are inherited by every page and
  // all of them share the homepage's text.
  twitter: { card: "summary_large_image" },
  manifest: "/manifest.json",
  // app/favicon.ico is linked by Next itself. All of these come from
  // scripts/brand/build.mjs.
  icons: {
    icon: [
      { url: "/icon.svg", type: "image/svg+xml" },
      { url: "/icon-192.png", type: "image/png", sizes: "192x192" },
    ],
    apple: [{ url: "/apple-touch-icon.png", sizes: "180x180" }],
  },
  alternates: { canonical: BASE_URL },
  robots: {
    index: true,
    follow: true,
    googleBot: { index: true, follow: true, "max-image-preview": "large" },
  },
};

const jsonLd = {
  "@context": "https://schema.org",
  "@graph": [
    {
      "@type": "Organization",
      "@id": `${BASE_URL}/#organization`,
      name: "DSAverse",
      url: BASE_URL,
      logo: { "@type": "ImageObject", url: `${BASE_URL}/icon-512.png`, width: 512, height: 512 },
      founder: { "@type": "Person", name: "Archit Rathod", url: "https://archit-rathod.vercel.app/" },
      sameAs: ["https://github.com/Archit1706/DSAverse"],
    },
    {
      // No `potentialAction` here on purpose: the site has no search endpoint.
      // Add a SearchAction only if a real search route is added.
      "@type": "WebSite",
      "@id": `${BASE_URL}/#website`,
      name: "DSAverse",
      url: BASE_URL,
      inLanguage: "en",
      isAccessibleForFree: true,
      publisher: { "@id": `${BASE_URL}/#organization` },
      description:
        "Interactive visualizations of data structures and algorithms, CS core topics (operating systems, computer networks, databases), math (probability, linear algebra, calculus) and AI (machine learning, neural networks, transformers, language models, RAG) for students and developers.",
    },
  ],
};

export default function RootLayout({ children }) {
  return (
    <html lang="en">
      <head>
        <script
          type="application/ld+json"
          dangerouslySetInnerHTML={{ __html: JSON.stringify(jsonLd) }}
        />
      </head>
      <body
        className={`${outfit.variable} ${jetbrainsMono.variable} antialiased`}
      >
        {children}
      </body>
    </html>
  );
}
