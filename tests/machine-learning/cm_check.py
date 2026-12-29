# Independent check with scikit-learn: confusion matrix at t, ROC AUC, average precision,
# and the L2-penalised logistic fit (ridge 1e-3 on w only = C 1000, unpenalised intercept).
import json, sys
import numpy as np
from sklearn.metrics import confusion_matrix, roc_auc_score, average_precision_score
from sklearn.linear_model import LogisticRegression
sets = json.load(open(sys.argv[1]))
out = []
for st in sets:
    y = np.array(st['y']); s = np.array(st['s']); t = st['t']
    cm = confusion_matrix(y, (s >= t).astype(int), labels=[0, 1])
    r = {'tn': int(cm[0, 0]), 'fp': int(cm[0, 1]), 'fn': int(cm[1, 0]), 'tp': int(cm[1, 1]),
         'auc': float(roc_auc_score(y, s)), 'ap': float(average_precision_score(y, s))}
    if 'tx' in st:
        m = LogisticRegression(C=1000.0, tol=1e-12, max_iter=10000).fit(np.array(st['tx'])[:, None], np.array(st['ty']))
        r['w'] = float(m.coef_[0, 0]); r['b'] = float(m.intercept_[0])
    out.append(r)
print(json.dumps(out))
