import assert from 'node:assert/strict';
import { test } from 'node:test';
import { answerQuestion, insufficientEvidence } from './qa.mjs';

const returns = { id: 'returns', title: 'Returns', content: 'Return standard kits within 30 days.' };
const retrieve = async () => [returns];

test('returns original source text for citations and deduplicates IDs', async () => {
  const result = await answerQuestion('When can I return a kit?', retrieve, async messages => {
    assert.deepEqual(JSON.parse(messages[1].content).passages, [returns]);
    return '{"answer":"Within 30 days.","citations":["returns","returns"]}';
  });
  assert.deepEqual(result, { answer: 'Within 30 days.', citations: [returns] });
});

test('skips the model when nothing matches', async () => {
  assert.deepEqual(await answerQuestion('Unknown', async () => [], () => assert.fail()), insufficientEvidence);
});

test('abstains when retrieved content does not support a cited answer', async () => {
  assert.deepEqual(await answerQuestion('Unknown', retrieve, async () => '{"answer":"","citations":[]}'), insufficientEvidence);
});

test('rejects invented or malformed citations rather than displaying them', async () => {
  await assert.rejects(answerQuestion('Unknown', retrieve, async () => '{"answer":"Guess.","citations":["invented"]}'), /unknown passage/);
  await assert.rejects(answerQuestion('Unknown', retrieve, async () => '{"answer":"Guess.","citations":[100]}'), /invalid answer shape/);
});
