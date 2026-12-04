import json, os
root = os.path.join(os.path.dirname(os.path.abspath(__file__)), 'hero')
idx = {t: sorted(f for f in os.listdir(os.path.join(root, t)) if f.endswith('.jpg')) for t in os.listdir(root) if os.path.isdir(os.path.join(root, t))}
json.dump(idx, open(os.path.join(root, 'index.json'), 'w'), indent=0)
print({k: len(v) for k, v in idx.items()})
