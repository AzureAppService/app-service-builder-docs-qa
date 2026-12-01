const form = document.querySelector('form');
const question = document.querySelector('#question');
const status = document.querySelector('#status');
const result = document.querySelector('#result');
const sources = document.querySelector('#sources');
const citations = document.querySelector('#citations');
const submit = form.querySelector('[type=submit]');

try {
  const response = await fetch('/api/config');
  if (!response.ok) throw new Error('Configuration request failed.');
  const { configured } = await response.json();
  form.hidden = !configured;
  status.textContent = configured
    ? 'Ask about the fictional handbook only. Do not enter personal information.'
    : 'Not configured. Connect Azure AI Search and a Foundry model, then deploy a new version.';
} catch {
  status.textContent = 'Could not load configuration. Refresh the page to try again.';
}

for (const example of form.querySelectorAll('.example')) {
  example.addEventListener('click', () => {
    question.value = example.dataset.question;
    question.focus();
  });
}

form.addEventListener('submit', async event => {
  event.preventDefault();
  submit.disabled = true;
  result.hidden = true;
  status.textContent = 'Searching the handbook…';
  try {
    const response = await fetch('/api/ask', {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ question: question.value }),
    });
    const data = await response.json();
    if (!response.ok) throw new Error(data.error);
    document.querySelector('#answer').textContent = data.answer;
    citations.replaceChildren(...data.citations.map(source => {
      const item = document.createElement('li');
      const title = document.createElement('strong');
      const content = document.createElement('p');
      title.textContent = source.title;
      content.textContent = source.content;
      item.append(title, content);
      return item;
    }));
    sources.hidden = !data.citations.length;
    result.hidden = false;
    status.textContent = 'Answer ready.';
  } catch (error) {
    status.textContent = error.message || 'The question could not be answered. Try again.';
  } finally {
    submit.disabled = false;
  }
});
