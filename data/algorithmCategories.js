export const algorithmCategories = [
    {
        name: "Basics",
        color: "bg-blue-500",
        lightColor: "bg-blue-50",
        borderColor: "border-blue-200",
        textColor: "text-blue-700",
        algorithms: [
            "Big-O Notation",
            "Stack: Array",
            "Stack: Linked List",
            "Queues: Array",
            "Queues: Linked List",
            "Lists: Array",
            "Lists: Linked List",
            "Linked List: Doubly",
            "Linked List: Circular",
            "Linked List: Circular Doubly",
            "LRU Cache"
        ]
    },
    {
        name: "Recursion",
        color: "bg-green-500",
        lightColor: "bg-green-50",
        borderColor: "border-green-200",
        textColor: "text-green-700",
        algorithms: [
            "Factorial",
            "String Reversal",
            "Fibonacci Sequence",
            "N-Queens",
            "Maze Solver",
            "Tower of Hanoi",
            "Subsets (Power Set)",
            "Permutations",
            "Sudoku Solver",
        ]
    },
    {
        name: "Sorting",
        color: "bg-orange-500",
        lightColor: "bg-orange-50",
        borderColor: "border-orange-200",
        textColor: "text-orange-700",
        algorithms: [
            "Bubble Sort",
            "Selection Sort",
            "Insertion Sort",
            "Merge Sort",
            "Quick Sort",
            "Bucket Sort",
            "Radix Sort",
            "Heap Sort"
        ]
    },
    {
        name: "Searching",
        color: "bg-red-400",
        lightColor: "bg-red-50",
        borderColor: "border-red-200",
        textColor: "text-red-700",
        algorithms: [
            "Binary Search",
            "Linear Search",
            "Jump Search",
            "Interpolation Search",
            "Exponential Search",
            "Fibonacci Search",
            "Ternary Search",
            "Block Search",
        ]
    },
    {
        name: "Two Pointers and Sliding Window",
        color: "bg-violet-500",
        lightColor: "bg-violet-50",
        borderColor: "border-violet-200",
        textColor: "text-violet-700",
        algorithms: [
            "Two Sum II",
            "Valid Palindrome",
            "Maximum Sum Subarray",
            "Longest Substring Without Repeating Characters",
            "Container With Most Water",
            "3Sum",
            "Minimum Window Substring"
        ]
    },
    {
        name: "Bit Manipulation",
        color: "bg-teal-500",
        lightColor: "bg-teal-50",
        borderColor: "border-teal-200",
        textColor: "text-teal-700",
        algorithms: [
            "Single Number (XOR)",
            "Count Set Bits (Brian Kernighan)",
            "Power of Two"
        ]
    },
    {
        name: "Trees",
        color: "bg-lime-500",
        lightColor: "bg-lime-50",
        borderColor: "border-lime-200",
        textColor: "text-lime-700",
        algorithms: [
            "Binary Search Tree",
            "AVL Tree",
            "Binary Tree Traversals",
            "Segment Tree",
            "Trie"
        ]
    },
    {
        name: "Indexing",
        color: "bg-emerald-500",
        lightColor: "bg-emerald-50",
        borderColor: "border-emerald-200",
        textColor: "text-emerald-700",
        // Only pages that exist — the Navbar links every entry here, so an
        // unbuilt name becomes a dead link. The section index at
        // app/indexing/page.js carries the full 13-topic curriculum.
        algorithms: [
            "Open Hash Tables",
            "Closed Hash Tables",
            "Closed Hash Tables with Buckets",
            "B Trees",
            "B+ Trees",
            "Red-Black Trees",
            "Splay Trees",
            "Radix Tree",
            "Ternary Search Tree"
        ]
    },
    {
        name: "Heap-like Data Structures",
        color: "bg-amber-500",
        lightColor: "bg-amber-50",
        borderColor: "border-amber-200",
        textColor: "text-amber-700",
        algorithms: [
            "Heaps",
            "Binomial Queues",
            "Fibonacci Heaps",
            "Leftist Heaps",
            "Skew Heaps"
        ]
    },
    {
        name: "Divide and Conquer",
        color: "bg-sky-500",
        lightColor: "bg-sky-50",
        borderColor: "border-sky-200",
        textColor: "text-sky-700",
        algorithms: [
            "Merge Sort",
            "Binary Search",
            "Strassens Matrix Multiplication",
            "Closest Pair of Points"
        ]
    },
    {
        name: "Backtracking",
        color: "bg-indigo-500",
        lightColor: "bg-indigo-50",
        borderColor: "border-indigo-200",
        textColor: "text-indigo-700",
        algorithms: [
            "N-Queens",
            "Word Search",
            "Rat in a Maze"
        ]
    },
    {
        name: "Dynamic Programming",
        color: "bg-rose-500",
        lightColor: "bg-rose-50",
        borderColor: "border-rose-200",
        textColor: "text-rose-700",
        algorithms: [
            "Fibonacci Numbers",
            "Making Change",
            "Longest Common Subsequence",
            "0-1 Knapsack",
            "House Robber",
            "Longest Increasing Subsequence",
            "Edit Distance",
            "Matrix Chain Multiplication",
            "Maximum Subarray"
        ]
    },
    {
        name: "Graph Algorithms",
        color: "bg-cyan-500",
        lightColor: "bg-cyan-50",
        borderColor: "border-cyan-200",
        textColor: "text-cyan-700",
        algorithms: [
            "Breadth-First Search",
            "Depth-First Search",
            "Connected Components",
            "Dijkstra's Shortest Path",
            "A* Search",
            "Prim's Minimum Spanning Tree",
            "Topological Sort (Indegree)",
            "Topological Sort (DFS)",
            "Floyd-Warshall",
            "Kruskal Minimum Spanning Tree"
        ]
    },
    {
        name: "Union-Find",
        color: "bg-purple-500",
        lightColor: "bg-purple-50",
        borderColor: "border-purple-200",
        textColor: "text-purple-700",
        algorithms: [
            "Quick Find",
            "Quick Union",
            "Path Compression",
            "Union by Rank"
        ]
    },
    {
        name: "String Algorithms",
        color: "bg-fuchsia-500",
        lightColor: "bg-fuchsia-50",
        borderColor: "border-fuchsia-200",
        textColor: "text-fuchsia-700",
        algorithms: [
            "KMP String Matching",
            "Rabin-Karp",
            "Z-Algorithm"
        ]
    },
    {
        name: "Operating Systems",
        color: "bg-yellow-500",
        lightColor: "bg-yellow-50",
        borderColor: "border-yellow-200",
        textColor: "text-yellow-700",
        algorithms: [
            "CPU Scheduling",
            "Round Robin Scheduling",
            "Page Replacement",
            "Memory Allocation",
            "Banker's Algorithm",
            "Deadlock Detection",
            "Disk Scheduling",
            "Race Conditions",
            "Producer-Consumer",
            "Dining Philosophers"
        ]
    },
    {
        name: "Computer Networks",
        color: "bg-pink-500",
        lightColor: "bg-pink-50",
        borderColor: "border-pink-200",
        textColor: "text-pink-700",
        algorithms: [
            "OSI and TCP/IP Layers",
            "TCP Handshake",
            "Sliding Window Protocols",
            "TCP Congestion Control",
            "DNS Resolution",
            "Subnetting and CIDR",
            "Distance Vector Routing",
            "Link State Routing",
            "ARP and Switching",
            "HTTP/1.1 vs HTTP/2 vs HTTP/3"
        ]
    },
    {
        name: "Database Systems",
        color: "bg-blue-500",
        lightColor: "bg-blue-50",
        borderColor: "border-blue-200",
        textColor: "text-blue-700",
        algorithms: [
            "Transaction Isolation Levels",
            "Serializability",
            "Two-Phase Locking",
            "MVCC",
            "Write-Ahead Logging",
            "Normalization",
            "SQL Joins",
            "Join Algorithms",
            "SQL Query Order",
            "Relational Algebra",
            "LSM Trees"
        ]
    },
    {
        name: "Under the Hood",
        color: "bg-zinc-500",
        lightColor: "bg-zinc-50",
        borderColor: "border-zinc-200",
        textColor: "text-zinc-700",
        algorithms: [
            "Python Execution Pipeline",
            "Cpp Execution Pipeline",
            "Python Memory Model",
            "Unicode and UTF-8",
            "Floating Point and IEEE 754",
            "JIT Compilation",
            "Garbage Collection",
            "Async Await and Event Loop",
            "Multithreading",
            "Processes vs Threads",
            "What Happens When You Search a URL",
            "HTTPS and TLS",
            "How the Internet Routes a Packet",
            "How the Browser Renders a Page",
            "How a REST API Works",
            "Classes Objects and Memory",
            "Inheritance and MRO",
            "Polymorphism and Virtual Dispatch",
            "Composition vs Inheritance",
            "System Calls and Kernel Mode",
            "Virtual Memory and Paging",
            "CPU Cache Hierarchy",
            "How Containers Work",
            "How a File System Works",
            "How a Database Query Executes",
            "How Git Works Internally"
        ]
    },
    {
        name: "Combinatorics",
        color: "bg-fuchsia-500",
        lightColor: "bg-fuchsia-50",
        borderColor: "border-fuchsia-200",
        textColor: "text-fuchsia-700",
        algorithms: [
            "Counting Principle",
            "Permutations",
            "Combinations",
            "Pascal's Triangle",
            "Binomial Theorem",
            "Stars and Bars",
            "Inclusion-Exclusion",
            "Pigeonhole Principle"
        ]
    },
    {
        name: "Probability and Statistics",
        color: "bg-rose-500",
        lightColor: "bg-rose-50",
        borderColor: "border-rose-200",
        textColor: "text-rose-700",
        algorithms: [
            "Sample Spaces and Events",
            "Conditional Probability",
            "Bayes' Theorem",
            "Random Variables and Expectation",
            "Binomial Distribution",
            "Normal Distribution",
            "Law of Large Numbers",
            "Central Limit Theorem",
            "Birthday Paradox"
        ]
    },
    {
        name: "Vectors",
        color: "bg-sky-500",
        lightColor: "bg-sky-50",
        borderColor: "border-sky-200",
        textColor: "text-sky-700",
        algorithms: [
            "Vectors and Coordinates",
            "Vector Addition and Scaling",
            "Dot Product",
            "Cross Product",
            "Vector Projection",
            "Norms and Unit Vectors",
            "Lines and Planes in 3D"
        ]
    },
    {
        name: "Linear Algebra",
        color: "bg-violet-500",
        lightColor: "bg-violet-50",
        borderColor: "border-violet-200",
        textColor: "text-violet-700",
        algorithms: [
            "Linear Combinations and Span",
            "Matrix as a Transformation",
            "Matrix Multiplication",
            "Determinant",
            "Gaussian Elimination",
            "Inverse Matrices",
            "Rank and Null Space",
            "Eigenvectors and Eigenvalues",
            "Change of Basis",
            "Least Squares"
        ]
    },
    {
        name: "Differential Calculus",
        color: "bg-emerald-500",
        lightColor: "bg-emerald-50",
        borderColor: "border-emerald-200",
        textColor: "text-emerald-700",
        algorithms: [
            "Limits",
            "The Derivative",
            "Derivative Rules",
            "Graphing with Derivatives",
            "Optimization",
            "Newton's Method",
            "Taylor Series",
            "Partial Derivatives and Gradients",
            "Gradient Descent"
        ]
    },
    {
        name: "Integral Calculus",
        color: "bg-teal-500",
        lightColor: "bg-teal-50",
        borderColor: "border-teal-200",
        textColor: "text-teal-700",
        algorithms: [
            "Riemann Sums",
            "The Definite Integral",
            "Fundamental Theorem of Calculus",
            "Integration by Substitution",
            "Integration by Parts",
            "Area Between Curves",
            "Volumes of Revolution",
            "Numerical Integration"
        ]
    },
    {
        name: "Machine Learning",
        color: "bg-lime-500",
        lightColor: "bg-lime-50",
        borderColor: "border-lime-200",
        textColor: "text-lime-700",
        algorithms: [
            "What Is Machine Learning?",
            "Linear Regression",
            "Loss Functions",
            "Logistic Regression",
            "Overfitting and Underfitting",
            "Train, Validation and Test",
            "k-Nearest Neighbors",
            "Decision Trees",
            "k-Means Clustering",
            "Principal Component Analysis",
            "Classification Metrics"
        ]
    },
    {
        name: "Neural Networks",
        color: "bg-orange-500",
        lightColor: "bg-orange-50",
        borderColor: "border-orange-200",
        textColor: "text-orange-700",
        algorithms: [
            "The Perceptron",
            "Activation Functions",
            "Forward Pass",
            "How Networks Bend Space",
            "Computational Graphs",
            "Backpropagation",
            "Optimizers",
            "Vanishing and Exploding Gradients",
            "Normalization",
            "Dropout and Weight Decay",
            "Neural Network Playground"
        ]
    },
    {
        name: "Deep Learning Architectures",
        color: "bg-yellow-500",
        lightColor: "bg-yellow-50",
        borderColor: "border-yellow-200",
        textColor: "text-yellow-700",
        algorithms: [
            "Convolution",
            "Pooling and Feature Maps",
            "A CNN Reads a Digit",
            "Recurrent Neural Networks",
            "LSTM and GRU",
            "Sequence-to-Sequence",
            "Residual Connections",
            "Autoencoders"
        ]
    },
    {
        name: "Transformers",
        color: "bg-indigo-500",
        lightColor: "bg-indigo-50",
        borderColor: "border-indigo-200",
        textColor: "text-indigo-700",
        algorithms: [
            "Why Attention",
            "Query, Key and Value",
            "Self-Attention",
            "Scaled Dot-Product Attention",
            "Causal Masking",
            "Multi-Head Attention",
            "Positional Encoding",
            "The Transformer Block",
            "Encoder-Decoder and Cross-Attention",
            "Inside a Tiny GPT"
        ]
    },
    {
        name: "Language Models",
        color: "bg-cyan-500",
        lightColor: "bg-cyan-50",
        borderColor: "border-cyan-200",
        textColor: "text-cyan-700",
        algorithms: [
            "Tokenization",
            "Word Embeddings",
            "Embedding Arithmetic",
            "Next-Token Prediction",
            "Logits, Softmax and Temperature",
            "Decoding Strategies",
            "Autoregressive Generation",
            "The Context Window",
            "KV Cache",
            "How LLMs Are Trained",
            "Why LLMs Hallucinate"
        ]
    },
    {
        name: "RAG and Vector Search",
        color: "bg-pink-500",
        lightColor: "bg-pink-50",
        borderColor: "border-pink-200",
        textColor: "text-pink-700",
        algorithms: [
            "Sentence Embeddings",
            "Similarity Metrics",
            "Chunking",
            "Nearest-Neighbor Search",
            "HNSW",
            "Product Quantization",
            "Keyword vs Semantic Search",
            "Reranking",
            "Context Assembly",
            "The RAG Pipeline",
            "Evaluating Retrieval"
        ]
    }
];
