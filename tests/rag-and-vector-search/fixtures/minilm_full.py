# Full-precision MiniLM reference for the RAG suites: embeddings of the demo
# sentences, queries and docs, computed from the local model cache.
import json, os, sys
os.environ["HF_HUB_OFFLINE"] = "1"
import numpy as np
from sentence_transformers import SentenceTransformer
root = sys.argv[1]
corpus = json.load(open(os.path.join(root, "public/data/ml/rag-corpus.json"), encoding="utf-8"))
m = SentenceTransformer("all-MiniLM-L6-v2")
enc = lambda xs: m.encode(xs, normalize_embeddings=True, batch_size=64)
S = enc(corpus["demoSentences"]); Q = enc([q["text"] for q in corpus["queries"]]); D = enc([d["text"] for d in corpus["docs"]])
out = {
  "sentenceSims": (S @ S.T).round(6).tolist(),
  "queryDocTop": [[int(i) for i in np.argsort(-(D @ q))[:30]] for q in Q],
  "queryDocScores": [[float(round(x, 6)) for x in np.sort(D @ q)[::-1][:30]] for q in Q],
}
json.dump(out, open(os.path.join(os.path.dirname(__file__), "minilm_full.json"), "w"))
print("ok", S.shape, Q.shape, D.shape)
