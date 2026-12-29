# Widest-margin lines from scikit-learn's hard-margin SVM (linear kernel, C = 1e6),
# for the perceptron suite to compare against the page's angle sweep.
import json, sys
import numpy as np
from sklearn.svm import SVC
sets = json.load(open(sys.argv[1]))
out = []
for pts in sets:
    X = np.array([p['x'] for p in pts], dtype=float)
    y = np.array([p['y'] for p in pts])
    clf = SVC(kernel='linear', C=1e6, tol=1e-8).fit(X, y)
    w = clf.coef_[0]
    out.append({'m': float(1 / np.linalg.norm(w)), 'w': w.tolist(), 'b': float(clf.intercept_[0])})
json.dump(out, open(sys.argv[2], 'w'))
