import { readFile } from 'node:fs/promises';
import { AzureCliCredential } from '@azure/identity';
import { SearchClient, SearchIndexClient } from '@azure/search-documents';

const { AZURE_SEARCH_ENDPOINT: endpoint, AZURE_SEARCH_INDEX: name } = process.env;
if (!endpoint || !name) throw new Error('Set AZURE_SEARCH_ENDPOINT and AZURE_SEARCH_INDEX before seeding.');
const credential = new AzureCliCredential();
const indexes = new SearchIndexClient(endpoint, credential);
const documents = new SearchClient(endpoint, name, credential);
const handbook = JSON.parse(await readFile(new URL('../data/handbook.json', import.meta.url), 'utf8'));

await indexes.createOrUpdateIndex({
  name,
  fields: [
    { name: 'id', type: 'Edm.String', key: true },
    { name: 'title', type: 'Edm.String', searchable: true, analyzerName: 'en.microsoft' },
    { name: 'content', type: 'Edm.String', searchable: true, analyzerName: 'en.microsoft' },
  ],
});
const result = await documents.uploadDocuments(handbook);
for (const item of result.results) {
  if (!item.succeeded) console.error(`${item.key}: ${item.errorMessage}`);
}
if (result.results.length !== handbook.length || result.results.some(item => !item.succeeded)) {
  throw new Error('Some handbook sections were not indexed. Fix the reported error and rerun npm run seed.');
}
console.log(`Indexed ${handbook.length} handbook sections in ${name}.`);
