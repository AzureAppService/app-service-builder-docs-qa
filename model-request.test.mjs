import assert from 'node:assert/strict';
import test from 'node:test';
import { modelRequest } from './model-request.mjs';

test('uses the bounded non-reasoning JSON request required by the managed model', () => {
  const messages = [{ role: 'user', content: 'Question' }];

  assert.deepEqual(modelRequest('handbook-chat', messages), {
    model: 'handbook-chat',
    messages,
    response_format: { type: 'json_object' },
    reasoning_effort: 'none',
    max_completion_tokens: 800,
  });
});
