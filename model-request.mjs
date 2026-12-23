export function modelRequest(deployment, messages) {
  return {
    model: deployment,
    messages,
    response_format: { type: 'json_object' },
    reasoning_effort: 'none',
    max_completion_tokens: 800,
  };
}
