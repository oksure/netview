"""CPU-only synthetic GCN link prediction. No downloads, checkpoints or inference API.

Reproduce: netless env OPENBLAS_NUM_THREADS=1 python3 src/datasets/model-example-train.py --check
Regenerate: same command with --write (writes only model-example-run.json).
"""
import argparse
import hashlib
import itertools
import json
from pathlib import Path
import platform
import time
import numpy as np
import sklearn
from sklearn.metrics import average_precision_score, roc_auc_score

CONFIG = {
  'nodes': 36, 'features': 10, 'hidden': 12, 'epochs': 600,
  'learning_rate': 0.015, 'l2': 0.002,
  'split_seed': 184, 'graph_seed': 71, 'feature_seed': 902, 'weight_seed': 131,
  'train_fraction': 0.75, 'within_probability': 0.48, 'between_probability': 0.045,
}
ARTIFACT = Path(__file__).with_name('model-example-run.json')


def digest(value):
  return hashlib.sha256(json.dumps(value, sort_keys=True, separators=(',', ':')).encode()).hexdigest()


def make_split(config=CONFIG):
  pairs = np.array(list(itertools.combinations(range(config['nodes']), 2)), dtype=int)
  # Pair membership is independent of labels; no held-out positives are consulted
  # when selecting training nonedges. Keep all pairs, without negative subsampling.
  order = np.random.default_rng(config['split_seed']).permutation(len(pairs))
  cut = int(len(pairs) * config['train_fraction'])
  train_ids, eval_ids = sorted(order[:cut]), sorted(order[cut:])
  rng = np.random.default_rng(config['graph_seed'])
  blocks = np.arange(config['nodes']) // 12
  probability = np.where(blocks[pairs[:, 0]] == blocks[pairs[:, 1]],
                         config['within_probability'], config['between_probability'])
  labels = (rng.random(len(pairs)) < probability).astype(float)
  return pairs[train_ids], labels[train_ids], pairs[eval_ids], labels[eval_ids]


def make_inputs(train_pairs, train_labels, config=CONFIG):
  count = config['nodes']
  adj = np.eye(count, dtype=float)
  for u, v in train_pairs[train_labels == 1]:
    adj[u, v] = adj[v, u] = 1
  degree = adj.sum(axis=1)
  norm = adj / np.sqrt(degree[:, None] * degree[None, :])
  # Seeded independent noise, not latent block IDs, full-graph degrees or labels.
  features = np.random.default_rng(config['feature_seed']).normal(size=(count, config['features']))
  features /= np.sqrt(config['features'])
  return norm, features


def initialize(layers, config=CONFIG):
  rng = np.random.default_rng(config['weight_seed'])
  sizes = [config['features']] + [config['hidden']] * layers
  weights = [rng.normal(scale=np.sqrt(2 / (a + b)), size=(a, b)) for a, b in zip(sizes, sizes[1:])]
  return np.concatenate([weight.ravel() for weight in weights] + [np.zeros(1)])


def unpack(params, layers, config=CONFIG):
  sizes = [config['features']] + [config['hidden']] * layers
  weights, offset = [], 0
  for a, b in zip(sizes, sizes[1:]):
    weights.append(params[offset:offset + a * b].reshape(a, b))
    offset += a * b
  return weights, params[-1]


def encode(params, layers, norm, features, config=CONFIG):
  weights, bias = unpack(params, layers, config)
  states, propagated = [features], []
  for weight in weights:
    propagated.append(norm @ states[-1])
    states.append(np.tanh(propagated[-1] @ weight))
  return states, propagated, weights, bias


def score_pairs(embedding, bias, pairs):
  u, v = pairs.T
  return (embedding[u] * embedding[v]).sum(axis=1) / np.sqrt(embedding.shape[1]) + bias


def loss_gradient(params, layers, norm, features, pairs, labels, config=CONFIG):
  states, propagated, weights, bias = encode(params, layers, norm, features, config)
  scores = score_pairs(states[-1], bias, pairs)
  # Stable binary cross-entropy on uncalibrated logits, with training-only class weights.
  positive = labels.sum()
  balance = np.where(labels == 1, len(labels) / (2 * positive), len(labels) / (2 * (len(labels) - positive)))
  loss = np.mean(balance * (np.logaddexp(0, scores) - labels * scores))
  loss += config['l2'] * sum(np.sum(weight * weight) for weight in weights) / 2
  sigmoid = np.exp(-np.logaddexp(0, -scores))
  residual = balance * (sigmoid - labels) / len(labels)
  u, v = pairs.T
  grad = np.zeros_like(states[-1])
  scale = np.sqrt(grad.shape[1])
  np.add.at(grad, u, residual[:, None] * states[-1][v] / scale)
  np.add.at(grad, v, residual[:, None] * states[-1][u] / scale)
  gradients = [None] * layers
  for index in reversed(range(layers)):
    grad *= 1 - states[index + 1] ** 2
    gradients[index] = propagated[index].T @ grad + config['l2'] * weights[index]
    grad = norm.T @ (grad @ weights[index].T)
  gradient = np.concatenate([value.ravel() for value in gradients] + [[residual.sum()]])
  return float(loss), gradient


def train(train_pairs, train_labels, layers, config=CONFIG):
  """This function has no held-out pairs/labels or full-graph input."""
  if not 0 < train_labels.sum() < len(train_labels):
    raise ValueError('Training requires both positive and negative pairs.')
  norm, features = make_inputs(train_pairs, train_labels, config)
  params = initialize(layers, config)
  first = loss_gradient(params, layers, norm, features, train_pairs, train_labels, config)[0]
  moment, variance = np.zeros_like(params), np.zeros_like(params)
  for epoch in range(1, config['epochs'] + 1):
    _, gradient = loss_gradient(params, layers, norm, features, train_pairs, train_labels, config)
    moment = 0.9 * moment + 0.1 * gradient
    variance = 0.999 * variance + 0.001 * gradient ** 2
    params -= config['learning_rate'] * (moment / (1 - 0.9 ** epoch)) / (np.sqrt(variance / (1 - 0.999 ** epoch)) + 1e-8)
  final = loss_gradient(params, layers, norm, features, train_pairs, train_labels, config)[0]
  states, _, _, bias = encode(params, layers, norm, features, config)
  return states[-1], float(bias), {'initial_loss': first, 'final_loss': final, 'parameter_count': len(params)}


def metrics(labels, scores):
  return {'roc_auc': float(roc_auc_score(labels, scores)), 'average_precision': float(average_precision_score(labels, scores))}


def generate(config=CONFIG):
  train_pairs, train_labels, eval_pairs, eval_labels = make_split(config)
  norm, features = make_inputs(train_pairs, train_labels, config)
  source_hash = hashlib.sha256(Path(__file__).read_bytes()).hexdigest()
  training = [[int(u), int(v), int(label)] for (u, v), label in zip(train_pairs, train_labels)]
  inputs = {'training_pairs': digest(training), 'normalized_adjacency': digest(norm.tolist()), 'features': digest(features.tolist())}
  run_id = digest({'config': config, 'inputs': inputs, 'script_sha256': source_hash})[:16]
  models, scores = [], []
  for layers in [1, 2]:
    embedding, bias, stats = train(train_pairs, train_labels, layers, config)
    train_scores = score_pairs(embedding, bias, train_pairs)
    eval_scores = score_pairs(embedding, bias, eval_pairs)
    scores.append(eval_scores)
    models.append({
      'id': f'gcn-{layers}', 'layers': layers, **stats,
      'training': metrics(train_labels, train_scores), 'evaluation': metrics(eval_labels, eval_scores),
    })
  return {
    'schema_version': 1,
    'metadata': {
      'run_id': run_id, 'source': 'synthetic-gcn-v1',
      'script': 'src/datasets/model-example-train.py', 'script_sha256': source_hash,
      'runtime': {'python': platform.python_version(), 'numpy': np.__version__, 'scikit_learn': sklearn.__version__, 'device': 'CPU'},
      'config': config, 'input_sha256': inputs,
      'encoder': 'H(l+1) = tanh(D^-1/2 (A_train + I) D^-1/2 H(l) W(l)); H(0) = X',
      'decoder': 'dot(z_source, z_target) / sqrt(hidden) + bias; raw uncalibrated score, not probability',
      'optimizer': 'Adam; fixed epochs; balanced training BCE + L2; no held-out early stopping or selection',
      'split': 'Seeded 75/25 partition of all unordered node pairs, independent of labels; no negative subsampling',
      'features': 'Independent seeded Gaussian noise after pair split; no block IDs, held-out labels or full-graph degree',
      'scope': 'Synthetic training and held-out evaluation only; not a grant result, empirical finding or live inference',
    },
    'training_pairs': training,
    'models': models,
    'evaluation_pairs': [{
      'source': f'n{u + 1:02}', 'target': f'n{v + 1:02}', 'evaluation_label': int(label),
      'score_1layer': float(one), 'score_2layer': float(two),
    } for (u, v), label, one, two in zip(eval_pairs, eval_labels, scores[0], scores[1])],
  }


def assert_consistent(expected, actual):
  if isinstance(expected, dict):
    assert expected.keys() == actual.keys()
    for key in expected:
      assert_consistent(expected[key], actual[key])
  elif isinstance(expected, list):
    assert len(expected) == len(actual)
    for a, b in zip(expected, actual):
      assert_consistent(a, b)
  elif isinstance(expected, float):
    np.testing.assert_allclose(expected, actual, rtol=1e-8, atol=1e-9)
  else:
    assert expected == actual, (expected, actual)


def main():
  parser = argparse.ArgumentParser(description=__doc__)
  action = parser.add_mutually_exclusive_group(required=True)
  action.add_argument('--write', action='store_true')
  action.add_argument('--check', action='store_true')
  args = parser.parse_args()
  start = time.perf_counter()
  artifact = generate()
  if args.write:
    ARTIFACT.write_text(json.dumps(artifact, indent=2, allow_nan=False) + '\n')
  else:
    assert_consistent(json.loads(ARTIFACT.read_text()), artifact)
  positives = sum(pair[2] for pair in artifact['training_pairs'])
  print(f"{'WROTE' if args.write else 'PASS reproduced'} run {artifact['metadata']['run_id']}: CPU, {positives} training edges, {len(artifact['evaluation_pairs'])} held-out pairs, {time.perf_counter() - start:.2f}s")
  for model in artifact['models']:
    print(f"{model['id']}: loss {model['initial_loss']:.6f} -> {model['final_loss']:.6f}; held-out ROC AUC {model['evaluation']['roc_auc']:.6f}, AP {model['evaluation']['average_precision']:.6f}")


if __name__ == '__main__':
  main()
