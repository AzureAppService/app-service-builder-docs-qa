import { createServer } from 'node:http';
import { readFile } from 'node:fs/promises';
import { DefaultAzureCredential } from '@azure/identity';
import { SearchClient } from '@azure/search-documents';
import { answerQuestion } from './qa.mjs';

const settings = process.env;
const configured = ['AZURE_SEARCH_ENDPOINT', 'AZURE_SEARCH_INDEX', 'AZURE_OPENAI_ENDPOINT', 'AZURE_OPENAI_DEPLOYMENT']
  .every(name => Boolean(settings[name]));
const files = new Map(await Promise.all([
  ['/', 'index.html', 'text/html'],
  ['/ui.js', 'ui.js', 'text/javascript'],
  ['/style.css', 'style.css', 'text/css'],
  ['/assets/AppServiceBuilder.svg', '../assets/AppServiceBuilder.svg', 'image/svg+xml'],
].map(async ([route, file, type]) => [
  route, [type, await readFile(new URL(`./public/${file}`, import.meta.url))],
])));

const credential = new DefaultAzureCredential();
const search = configured ? new SearchClient(
  settings.AZURE_SEARCH_ENDPOINT, settings.AZURE_SEARCH_INDEX, credential,
) : null;

async function retrieve(question) {
  // Don't interpret user punctuation as Azure Search wildcard or Boolean syntax.
  const terms = question.match(/[\p{L}\p{N}]+/gu)?.join(' ');
  if (!terms) return [];
  const response = await search.search(terms, {
    top: 3, select: ['id', 'title', 'content'], abortSignal: AbortSignal.timeout(10_000),
  });
  const passages = [];
  for await (const { document } of response.results) passages.push(document);
  return passages;
}

async function complete(messages) {
  const signal = AbortSignal.timeout(25_000);
  const token = await credential.getToken('https://cognitiveservices.azure.com/.default', { abortSignal: signal });
  const url = new URL('chat/completions', `${settings.AZURE_OPENAI_ENDPOINT.replace(/\/+$/, '')}/`);
  const response = await fetch(url, {
    method: 'POST',
    headers: { authorization: `Bearer ${token.token}`, 'content-type': 'application/json' },
    body: JSON.stringify({
      model: settings.AZURE_OPENAI_DEPLOYMENT, messages,
      response_format: { type: 'json_object' }, max_completion_tokens: 300, temperature: 0,
    }),
    signal,
  });
  if (!response.ok) throw new Error(`Model request failed (${response.status}).`);
  const result = await response.json();
  const choice = result.choices?.[0];
  if (choice?.finish_reason !== 'stop' || typeof choice.message?.content !== 'string') {
    throw new Error('The model did not return a complete answer.');
  }
  return choice.message.content;
}

function json(response, status, value) {
  response.writeHead(status, { 'content-type': 'application/json; charset=utf-8' });
  response.end(JSON.stringify(value));
}

function readBody(request) {
  return new Promise((resolve, reject) => {
    const chunks = [];
    let length = 0;
    request.on('data', chunk => {
      length += chunk.length;
      if (length <= 4096) chunks.push(chunk);
      else if (length - chunk.length <= 4096) reject(Object.assign(new Error('Request is too large.'), { status: 413 }));
    });
    request.on('end', () => resolve(Buffer.concat(chunks).toString('utf8')));
    request.on('error', reject);
  });
}

const server = createServer(async (request, response) => {
  response.setHeader('content-security-policy', "default-src 'self'; frame-ancestors 'none'; base-uri 'none'");
  response.setHeader('x-content-type-options', 'nosniff');
  response.setHeader('cache-control', 'no-store');
  const path = request.url.split('?', 1)[0];
  if (request.method === 'GET') {
    if (path === '/health') return json(response, 200, { status: 'ok' });
    if (path === '/api/config') return json(response, 200, { configured });
    if (files.has(path)) {
      const [type, content] = files.get(path);
      response.writeHead(200, { 'content-type': `${type}; charset=utf-8` });
      return response.end(content);
    }
  }
  if (request.method !== 'POST' || path !== '/api/ask') return json(response, 404, { error: 'Not found.' });
  if (request.headers['content-type']?.split(';', 1)[0] !== 'application/json') {
    return json(response, 415, { error: 'Send an application/json body.' });
  }
  if (!configured) return json(response, 503, { error: 'Connect Azure AI Search and a Foundry model first.' });
  let body;
  try {
    body = JSON.parse(await readBody(request));
  } catch (error) {
    if (error.status === 413) return json(response, 413, { error: error.message });
    if (error instanceof SyntaxError) return json(response, 400, { error: 'Send valid JSON.' });
    console.error('Error reading question request:', error.code ?? error.name);
    return json(response, 400, { error: 'Could not read the request.' });
  }
  const question = typeof body?.question === 'string' ? body.question.trim() : '';
  if (!question || question.length > 500) return json(response, 400, { error: 'Enter 1–500 characters.' });
  try {
    return json(response, 200, await answerQuestion(question, retrieve, complete));
  } catch (error) {
    console.error('Question failed:', error.code ?? error.statusCode ?? error.message);
    return json(response, 502, { error: 'Search or the model could not answer. Check runtime logs and service access.' });
  }
});
server.requestTimeout = 30_000;
server.listen(Number(settings.PORT ?? 8080), settings.HOST ?? '0.0.0.0');
