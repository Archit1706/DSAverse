# AI Pattern (real models, live training, honest numbers)

> Part of the project guide. `CLAUDE.md` and `AGENTS.md` hold the short version; section names without a link refer to those files.

The **AI & Machine Learning** subject (`ai-ml`) has six sections in this learning order — Machine Learning, Neural Networks, Deep Learning Architectures, Transformers, Language Models, RAG and Vector Search — 62 pages: 11, 11, 8, 10, 11 and 11. All six are live. `AI_PATH` in `components/ml/AiPathRibbon.jsx` carries an `available` flag per section, so a planned one can show as a "soon" label rather than a link that 404s. The bar every page holds is that **every number on screen is computed** — by a network that really trains in the browser, a transformer with real trained weights, or real word vectors — at sizes small enough to read all of it. Boxes-and-arrows diagrams with invented numbers are what these pages exist to replace.

**Reference implementations** — read both before building an AI page:

- `app/neural-networks/backpropagation/` — the **engine pattern**: the graph `lib/ml/autograd.js` actually built, drawn by `ComputeGraph`; a backward pass stepped one local-gradient product at a time with predict prompts; a live finite-difference check; live XOR training through `useTrainer` with break-it buttons and Repair; the "In code" panel.
- `app/transformers/self-attention/` — the **real-model pattern**: the tiny GPT fetched with `useLoaded` behind a skeleton and a retry; `TokenStrip` + `Heatmap` + `ShapeTag`; clicking a cell for its substituted arithmetic; a Guided tour that hands over to Explore on the same sentence, head and cell; the "drop the ÷√d" break; the `SourceChip`.

**The eight teaching rules**

1. **Real numbers, small sizes.** Values come from code that runs. Sizes stay readable (2–4 dimensions, 5–15 tokens); a "scale up" view may follow.
2. **Shapes are always visible.** A `ShapeTag` on every matrix: `[T, d] = [14, 64]`. Losing track of axes is the main way transformer explanations stop making sense.
3. **Picture and arithmetic are bound together** — the Math rule. Click an attention cell and see `q · k / √16 = 16.08 / 4 = 4.02`.
4. **Break it on purpose.** At least one failure per page that can be seen and undone: learning rate 20, no nonlinearity, no ÷√d, no causal mask, chunks too small.
5. **Predict before reveal**, wherever the next step follows from what is on screen (rules in Learning Features, and the leak below).
6. **One misconception per page, refuted with measured numbers.** Self-Attention's "attention picks the one word that matters" is answered with the mean largest weight per head over 300 generated stories (0.28–0.54) — measured, not asserted.
7. **"In code" panel** — `InCode`, a short NumPy/PyTorch snippet of what was just watched. Any value its comments quote is checked by running it (the backprop snippet once said −0.9817; PyTorch prints −0.9820).
8. **Honest labels** — `SourceChip` kind `toy` (models trained for this site), `real` (GloVe, MiniLM, MNIST), `live` (trained in your browser) or `illustrative` (hand-written).

**Engine — `lib/ml/`.** Plain JS with no runtime dependencies. Files import each other by relative path with a `.js` extension, so Node tests load them unbundled (Node prints a harmless `MODULE_TYPELESS` warning; filter it).

| Module | What it is |
|---|---|
| `tensor.js` | `Float32Array` matrices `{ rows, cols, data }`: `mat`, `fromRows`, `get`, `row`, `matmul`, `transpose`, `add`, `scale`, `sliceCols`, `concatCols`, stable `softmax` / `softmaxRows` (−∞ → exactly 0), `causalMask`, `layerNormRows`, `gelu`, `argmax`, `dot`, `cosine`. Shape mismatches throw readable errors |
| `autograd.js` | micrograd-style scalar `Value` (`val(x, label)`); `graphOf(root)` returns the graph it recorded, for drawing; `numericGrad` for finite differences |
| `mlp.js` | vectorised MLP with hand-written backward: `createMLP(sizes, { activation, output, seed })`, `lossAndGrads`, `predict`, `accuracy`, `createOptimizer` (`sgd`, `momentum`, `rmsprop`, `adam`) |
| `datasets.js` | seeded 2D sets: `makeDataset('moons' \| 'circles' \| 'spiral' \| 'xor' \| 'blobs' \| 'linear' \| 'line' \| 'curve', { n, noise, seed })`, `splitDataset` |
| `useTrainer.js` | hook that runs training steps inside a per-frame budget (`budgetMs` 6, `maxStepsPerFrame`), with play/pause/step/reset and a loss history. Same seed, same curve |
| `pca.js` | `covariance`, `eigSym` (Jacobi), `powerIteration` (its trail, for animation), `pca(rows, k)`. Components are signed so their largest entry is positive |
| `bpe.js` | byte-level BPE: `trainBPE(text, vocabSize, { trace })` records every merge for playback; `makeTokenizer(merges)` |
| `stories.js` | the seeded story grammar the tiny GPT was trained on: `generateStories(n, seed)`. Use it to measure model behaviour over many inputs before writing claims into a page |
| `tinyGpt.js` | `loadTinyGpt()`; `forward(model, ids, { capture, unscaled })` returns every intermediate — `tokEmb`, `posEmb`, and per block `ln1`, `q`/`k`/`v`, per head `{ q, k, v, scores, weights, out }` (scores −∞ above the diagonal), `attnOut`, the FFN and residuals, then `logits`. `unscaled` drops the ÷√d as a deliberate break. Also `nextToken`, `filterTopK`, `filterTopP`, `sampleToken(probs, rng)`, `generate` |
| `digitCnn.js` | `loadDigitCnn()`, `forward(model, pixels)` with every feature map, `preprocessDrawing` (crops, scales and centres a mouse drawing the way MNIST digits are), `decodeSamples` |
| `embeddings.js` | `loadWordVectors()` (GloVe) and `loadRagData()` (corpus, MiniLM vectors, cross-encoder scores) |
| `vectorIndex.js` | `bruteForce`, `kmeans`, IVF (`buildIVF`/`searchIVF`), HNSW (`buildHNSW`/`searchHNSW`), PQ (`trainPQ`, `encodePQ`, `adcTable`, `searchPQ`) and `recallAtK`. Brute force and HNSW take `{ trace }` so pages replay the real search |
| `useLoaded.js` | `useLoaded(loader)` → `{ data, error, loading, retry }`. Runs after mount, so the server and the first client render are both the empty state |
| `polyfit.js` | Householder-QR polynomial least squares with optional ridge: `fitPolynomial`, `evalPoly`, `polyMse`, `lstsq` |
| `recurrent.js` | plain RNN, LSTM and GRU with hand-written backprop through time: `createRecurrent`, `runSequence` (optional gate `clamp` for break-it controls), `backward` (also returns ∂L/∂x per step), `batchLossAndGrads`, `clipGrads`, `createAdam`, `unpackRecurrent` |
| `seq2seq.js` | GRU encoder–decoder with optional dot-product attention: `createSeq2Seq`, `encode`, `forward`, `translate`, `unpackSeq2Seq`, `loadTranslateModels` |
| `sequenceTasks.js` | the hold-a-number task (`holdExample`, `holdAccuracy`) and the toy translation task (`translateExample`, `SRC_WORDS`, `TGT_WORDS`), plus `loadRecurrentFile` for `public/models/recurrent/` |
| `gptVariants.js` | the tiny GPT's forward pass with switches for deliberate breaks — `forwardWith(model, ids, { mask, positions, scaled, residual, headsOff, layers })`, defaults identical to `tinyGpt.forward` — plus `nextTokenScore`, `attend`, `sinusoidal` and `rope` |
| `retrieval.js` | text search and its metrics: `terms`/`stem`, `buildBM25` and `bm25Search`, `rrf`, `precisionAt`/`recallAt`/`reciprocalRank`/`dcgAt`/`ndcgAt` (linear gain), chunkers (`chunkFixed`, `chunkArticle`, …), `packPassages` (greedy token budget with near-duplicate removal) and `searchRuns(rag)`, which ranks all 28 graded questions by keyword, semantic, hybrid and reranked search |
| `ragTokens.js` | WordPiece token counts of the 202 corpus pages and 28 questions, measured offline: `DOC_TOKENS`, `QUERY_TOKENS`, `LABEL_TOKENS` |
| `digitSamples.js` | `loadDigitCnnWithSamples()` (the CNN and its 40 MNIST samples, memoised together) and `channels()` |
| `predictChoices.js` | numeric predict-prompt options: `rankedChoices` (four ascending options with the answer at a chosen rank), `sortedChoices`, and `slotOf`, a hash that picks that rank per preset so no fixed button wins |

The loaders memoise their promise (two components share one download) and drop it on failure, so `retry` fetches again only after an error.

**Components — `components/ml/`**

| Component | What it is |
|---|---|
| `Heatmap` | labelled matrix of coloured cells; `data` is rows or a tensor. `scale` `sequential` (0–1, attention) or `diverging` (signed: orange negative, blue positive). −∞ and NaN cells are **hatched** — softmax turns masked scores into exact zeros, so put −∞ back before drawing weights, or the future reads as "weight 0". `onSelect` adds click and arrow-key selection. Shrinks to 14-px cells, then scrolls inside its own box |
| `TokenStrip` | tokens as chips with ids; a leading space shows as a faint dot. `weights` tints them; `null` weights draw faded (masked) |
| `ShapeTag` | `[T, d] = [14, 64]`; takes a shape array or a tensor |
| `ProbBars` | distribution bars; `kept: false` greys out a top-k/top-p cut, `chosen` marks the sampled token |
| `NetworkDiagram` | layered nodes and edges: edge colour is the weight's sign, width its size, node fill the activation |
| `ComputeGraph` | `layoutGraph` places an autograd graph left to right; draws values, "∂" gradients, parameters outlined and the active backward edge as a dashed reverse arrow |
| `DecisionField` | a low-resolution `<canvas>` classifier field under SVG points; pass `predictBatch(grid)` to classify the whole grid in one call (much faster than per-point `predict`) and bump `version` to repaint |
| `LossChart` | loss and metric curves, optional log scale, with an empty state. Any range is safe to draw: a flat or near-flat curve is widened (a log axis always spans at least a factor of 2), log ticks step down from powers of ten to 1-3, 1-2-5 and 1-1.5-2-3-5-7 as the range narrows, ticks below 0.001 print as 10⁻⁵, and the left margin grows to fit its labels. The legend prints integers as they are and everything else to 3 significant figures; `format` overrides that |
| `EmbeddingMap` | 2D labelled scatter on `Plane2D` with equal aspect, neighbours and analogy arrows |
| `InCode` | collapsible "In code" panel around `CodeBlock` |
| `SourceChip` | the honest-label chip (rule 8) |
| `AiPathRibbon` | server-safe "you are here" ribbon of the six sections, for the section indexes; `AI_PATH` lists them, and `available: false` renders a section as a "soon" label instead of a link |
| `TrainingCurve` | the same component as `LossChart`, under the name the Machine Learning and Neural Networks pages import. It used to pad near-flat ranges before `LossChart`'s tick loop could hang on them; `LossChart` now handles them itself, so either name works |
| `FeatureMap` | square-cell feature map with overlays, values and `onCell`, scaled to its container (the CNN pages) |
| `GuidedPlayer` | the guided-tour chrome Deep Learning Architectures, Transformers, Language Models and RAG and Vector Search share: `useStepPlayback`, `GuidedPlayer` (act chips, progress bar, standard controls), `ExplanationBox`, `ModeTabs`, `Segmented`, `Misconception`, `BreakNote`, `LoadingCard`, `LoadError`, `FormulaPanel`, `Card`, `QuizCard`, `PageHeader`. `accent` is `yellow`, `indigo`, `cyan` (the default) or `pink`; its `TONES` table holds the complete class strings, so add an entry there for a new section colour |
| `RagKit` | the page shell the later RAG pages use. `RagPage` owns the tour, Explore tab, predict toggle, quiz and "In code" panel; pages pass `steps`, `renderStep`, `formulaFor` and an `explore` node. Also `RankedList`, `NumberTable`, `StatTiles`, `QuestionSelect`, `BreakButton` |
| `colors.js` | `AI_COLORS`, plus `sequential`, `diverging` and `inkOn`: the colour-blind-safe scales `Heatmap` and `TokenStrip` share |

Reused unchanged: `Tex`, `Plane2D`, `Scene3D`, `MatrixInput` and `ParamSlider` from `components/math/` (`ParamSlider` gained `lime`, `orange`, `yellow`, `cyan` and `pink` accents), `createRng` from `lib/random.js`, `PredictStep` (it already has an accent for every AI section colour) and `CodeBlock`.

**Models and data.** Built offline by the dev-only scripts in `scripts/ml/` and committed; the build never trains or downloads anything, and there is deliberately no TensorFlow.js, ONNX or transformers.js — every forward pass is our own readable JS. Pages fetch these on mount, so no other page gets heavier.

| Path | What | Size | Licence |
|---|---|---|---|
| `public/models/tiny-gpt/` | GPT-2-style decoder: vocab 640 (our byte-level BPE), context 64, d 64, 4 heads of 16, 3 layers, FFN 256 — 195,136 parameters, float16. Trained on 12,000 stories from `lib/ml/stories.js` (validation loss 0.437). `training-log.json` holds loss curves and samples per checkpoint | 390 KB | ours |
| `public/models/digit-cnn/` | conv 3×3 (8) → pool → conv 3×3 (16) → pool → dense 32 → 10; 26,698 parameters, 99.0% MNIST test accuracy; `samples.json` holds 40 MNIST test digits | 98 KB | MNIST: CC BY-SA 3.0 |
| `public/data/ml/glove.*` | GloVe 6B 100d: the 8,000 most frequent words plus every word the RAG corpus and demos use (8,674), int8 with one scale per word | 1.1 MB | PDDL |
| `public/data/ml/rag-*` | a frozen snapshot of the 202 page descriptions, 28 graded queries and 12 demo sentences; `all-MiniLM-L6-v2` embeddings (384d, int8) and `ms-marco-MiniLM-L-6-v2` rerank scores | 200 KB | ours; models Apache-2.0 |
| `public/models/recurrent/` | `hold.json`: an RNN, LSTM and GRU (4 hidden units; 33, 117 and 89 parameters) trained on the hold-a-number task, with a four-seed study. `translate.json`: two GRU encoder–decoders (9,744 and 10,256 parameters), without and with attention, on a toy translation task. Plain JSON, trained in Node by the browser's own engine | 190 KB | ours |

Each folder has a README with its provenance and licence. To rebuild (PyTorch and sentence-transformers, from local caches):

```bash
node scripts/ml/export-corpus.mjs          # story corpus + BPE tokenizer
python scripts/ml/train_tiny_gpt.py        # tiny GPT + parity fixture
python scripts/ml/train_digit_cnn.py       # digit CNN + parity fixture
node scripts/ml/export-rag-corpus.mjs      # freeze the RAG corpus
python scripts/ml/build_embeddings.py      # GloVe subset + MiniLM embeddings
node scripts/ml/train_recurrent.mjs hold   # RNN / LSTM / GRU (reproduces byte for byte)
node scripts/ml/train_recurrent.mjs translate   # seq2seq without and with attention
```

**Retraining changes numbers that pages quote** — Self-Attention's 0.98 on "Mia", Head 4's 63% over 440 pronouns, the misconception card's 0.28–0.54. Re-measure and update those pages in the same change. `scripts/ml/fixtures/` holds reference logits computed from the float16-rounded weights; the JS forward passes must match them (the tiny GPT does to 5e-7).

**Rules every AI page follows** — the Math rules apply too: `page.js` exports only its default component; `generateSteps`, `predictFor` and presets stay module-level constants above `const quizQuestions`, which is where tests slice the pure code; quiz questions, step explanations and index cards use plain Unicode maths (√, Σ, ×, ≤), never LaTeX; index cards carry `formula` and `prereq` in place of time and space. Beyond those:

- **Step generation over a loaded model is a pure function of it**: `useMemo(() => (model ? generateSteps(model, preset) : []), [model, preset])`. Never fetch inside `generateSteps`.
- **Train live only when it is the point.** `useTrainer` keeps a frame under budget; measure the cost per step (about 7 ms for the backprop page's XOR net in dev) rather than wall-clock rate — a hidden browser pane throttles `requestAnimationFrame`.
- **Claims about a model are measured over many inputs** (`generateStories`), not read off one example. The scripts that produced a page's numbers live beside its tests.
- **Speed sliders keep the site convention**: `value={speed}`, higher means slower.

**Predict prompts on model pages — the label leak.** A real model's behaviour is often predictable without reading the step, so check value and label strategies as well as fixed buttons. Self-Attention first asked "which token gets the most weight?": the button rotated perfectly, yet "always pick the name" scored 84% on generated stories, because Head 4 is a name-finding head. It now asks how much weight the top score takes, in four fixed buckets. That is decided only by the score gaps on screen (e^gap), is skipped within 0.04 of a bucket edge, and lands within ten points of chance on the shipped presets (best fixed answer 35.7%). Backprop's prompt picks among four candidate products, with distractors ordered so that every value strategy ("most negative", "largest magnitude", …) stays within ten points of chance.

**Testing.** Suites live in `tests/<section>/`, with the shared engine in `tests/engine/`, and run with `npm test -- <section or page>` (see Tests). Page suites slice the pure code from `page.js`, inject `lib/ml` imports and stub the Lucide icons the slice references. Ground truth is always independent of the page's helpers: autograd and the MLP against finite differences; the tiny GPT and digit CNN against the PyTorch fixtures; attention recomputed in float64 from the layer's Q/K/V; PCA against reconstruction `Σλvvᵀ`, `Sv = λv`, trace and a closed-form 2×2; IVF with `nprobe = nlist` equal to brute force; HNSW recall@10 ≥ 0.95. Every page in the six sections was shipped with its own suite, plus engine suites for `recurrent.js`, `seq2seq.js` and `gptVariants.js`, and `tests/engine/loss-chart.test.mjs` for `LossChart` (ticks end on any range, labels are distinct and match their values, the legend keeps 3 significant figures; 306,383 checks), and all passed. They range from about 170 checks (the shape prompts) to over a million (The Perceptron). Foundation counts: engine 30,161, tiny GPT parity 30,177, digit CNN 7,953, PCA 54,077.

**Parallel sessions.** Each section pair is built in its own session in this checkout, previewing on its own port and `NEXT_DIST_DIR` (`ai-learning-dev` :3031 `.next-ai-a`, `ai-transformers-dev` :3032 `.next-ai-b`, `ai-language-dev` :3033 `.next-ai-c`; foundations :3034 `.next-ai0`), defined in the local-only `.claude/launch.json`. Sessions do not commit; pages land at integration, three commits each. All six sections have landed.
