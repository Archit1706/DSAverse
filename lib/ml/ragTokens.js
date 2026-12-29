/* WordPiece token counts for the RAG corpus, from the tokenizer of
   all-MiniLM-L6-v2 (bert-base-uncased vocabulary, no [CLS]/[SEP]), measured
   offline: the browser has no copy of that tokenizer. DOC_TOKENS[i] counts
   docs[i].text of public/data/ml/rag-corpus.json, QUERY_TOKENS[i] its
   questions. If that frozen corpus is ever rebuilt, recount these. */

export const DOC_TOKENS = [
    42, 45, 37, 26, 26, 32, 21, 18, 22, 23, 24, 20, 46, 41, 37, 49, 28, 32, 34, 38, 35, 30, 30, 36, 35,
    42, 56, 34, 41, 39, 38, 42, 38, 32, 37, 32, 45, 28, 35, 39, 39, 45, 37, 32, 39, 43, 38, 40, 32, 38,
    37, 32, 30, 37, 32, 30, 33, 34, 30, 30, 38, 46, 31, 35, 34, 38, 31, 41, 39, 33, 39, 41, 38, 35, 36,
    43, 40, 46, 43, 27, 24, 24, 33, 25, 27, 23, 24, 29, 30, 37, 41, 36, 40, 35, 27, 44, 24, 29, 39, 38,
    39, 32, 35, 31, 27, 36, 27, 33, 33, 29, 33, 28, 29, 29, 34, 25, 38, 53, 32, 35, 39, 40, 42, 39, 40,
    27, 30, 30, 30, 34, 27, 30, 36, 26, 26, 31, 33, 32, 32, 34, 33, 30, 31, 31, 26, 28, 30, 29, 29, 30,
    43, 40, 47, 34, 20, 33, 24, 24, 41, 39, 40, 34, 43, 33, 30, 41, 38, 37, 35, 33, 48, 27, 39, 36, 32,
    33, 38, 44, 34, 35, 37, 31, 33, 39, 27, 34, 31, 35, 42, 32, 42, 41, 44, 46, 31, 34, 25, 39, 32, 32,
    29, 32,
];

export const QUERY_TOKENS = [
    8, 9, 15, 7, 7, 10, 9, 8, 4, 9, 2, 2, 11, 6, 10, 10, 9, 7, 2, 4, 7, 9, 9, 4, 7,
    6, 3, 12,
];

/** Tokens of a source label such as "[3]". */
export const LABEL_TOKENS = 3;
