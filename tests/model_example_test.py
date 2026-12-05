"""Focused offline training, leakage and artifact reproduction checks."""
import importlib.util
import itertools
import json
from pathlib import Path
import sys
import unittest
from unittest.mock import patch
import numpy as np

sys.dont_write_bytecode = True

ROOT = Path(__file__).resolve().parents[1]
spec = importlib.util.spec_from_file_location('model_example_train', ROOT / 'src/datasets/model-example-train.py')
trainer = importlib.util.module_from_spec(spec)
spec.loader.exec_module(trainer)


class ModelExampleTests(unittest.TestCase):
  @classmethod
  def setUpClass(cls):
    cls.artifact = json.loads(trainer.ARTIFACT.read_text())
    cls.reproduced = trainer.generate()

  def test_all_unordered_pairs_are_split_once_before_inputs(self):
    train_pairs, train_labels, eval_pairs, eval_labels = trainer.make_split()
    train_set, eval_set = set(map(tuple, train_pairs)), set(map(tuple, eval_pairs))
    all_pairs = set(itertools.combinations(range(trainer.CONFIG['nodes']), 2))
    self.assertFalse(train_set & eval_set)
    self.assertEqual(train_set | eval_set, all_pairs)
    self.assertEqual((len(train_pairs), len(eval_pairs)), (472, 158))
    self.assertEqual((int(train_labels.sum()), int(eval_labels.sum())), (83, 38))
    # Partition membership cannot depend on the synthetic graph labels.
    changed = trainer.make_split({**trainer.CONFIG, 'graph_seed': 999})
    np.testing.assert_array_equal(train_pairs, changed[0])
    np.testing.assert_array_equal(eval_pairs, changed[2])

  def test_normalized_adjacency_contains_only_training_positives_and_self_loops(self):
    train_pairs, train_labels, eval_pairs, _ = trainer.make_split()
    norm, features = trainer.make_inputs(train_pairs, train_labels)
    np.testing.assert_allclose(norm, norm.T)
    self.assertTrue(np.all(np.diag(norm) > 0))
    self.assertEqual(np.count_nonzero(norm) - len(norm), 2 * int(train_labels.sum()))
    for (u, v), label in zip(train_pairs, train_labels):
      self.assertEqual(norm[u, v] > 0, bool(label))
    for u, v in eval_pairs:
      self.assertEqual(norm[u, v], 0)
    # Even changing training labels changes adjacency, not exogenous features.
    changed_features = trainer.make_inputs(train_pairs, 1 - train_labels)[1]
    np.testing.assert_array_equal(features, changed_features)
    self.assertEqual(features.shape, (36, 10))

  def test_analytical_gradients_match_central_differences_for_both_encoders(self):
    config = {**trainer.CONFIG, 'nodes': 6, 'features': 3, 'hidden': 4}
    pairs = np.array(list(itertools.combinations(range(6), 2)))
    labels = (np.arange(len(pairs)) % 3 == 0).astype(float)
    norm, features = trainer.make_inputs(pairs, labels, config)
    for layers in [1, 2]:
      params = trainer.initialize(layers, config)
      _, analytic = trainer.loss_gradient(params, layers, norm, features, pairs, labels, config)
      numeric = np.zeros_like(params)
      for index in range(len(params)):
        delta = np.zeros_like(params)
        delta[index] = 1e-6
        hi = trainer.loss_gradient(params + delta, layers, norm, features, pairs, labels, config)[0]
        lo = trainer.loss_gradient(params - delta, layers, norm, features, pairs, labels, config)[0]
        numeric[index] = (hi - lo) / 2e-6
      np.testing.assert_allclose(analytic, numeric, rtol=1e-5, atol=1e-7)

  def test_committed_artifact_reproduces_from_actual_cpu_training(self):
    trainer.assert_consistent(self.artifact, self.reproduced)
    for model in self.reproduced['models']:
      self.assertLess(model['final_loss'], model['initial_loss'])
      self.assertEqual(model['parameter_count'], 121 if model['layers'] == 1 else 265)
    self.assertEqual(self.reproduced['metadata']['runtime']['device'], 'CPU')

  def test_heldout_labels_do_not_affect_training_hashes_losses_or_scores(self):
    train_pairs, train_labels, eval_pairs, eval_labels = trainer.make_split()
    with patch.object(trainer, 'make_split', return_value=(train_pairs, train_labels, eval_pairs, 1 - eval_labels)):
      changed = trainer.generate()
    self.assertEqual(changed['metadata'], self.reproduced['metadata'])
    for original, flipped in zip(self.reproduced['models'], changed['models']):
      self.assertEqual(original['initial_loss'], flipped['initial_loss'])
      self.assertEqual(original['final_loss'], flipped['final_loss'])
      self.assertEqual(original['training'], flipped['training'])
    for original, flipped in zip(self.reproduced['evaluation_pairs'], changed['evaluation_pairs']):
      self.assertEqual(original['score_1layer'], flipped['score_1layer'])
      self.assertEqual(original['score_2layer'], flipped['score_2layer'])
      self.assertEqual(original['evaluation_label'], 1 - flipped['evaluation_label'])


if __name__ == '__main__':
  unittest.main(verbosity=2)
