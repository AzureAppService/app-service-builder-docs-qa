# Northstar — Document Q&A on App Service Builder

Ask questions about a fictional product handbook and get answers that cite the original passages. The app searches a small Azure AI Search index, sends up to three passages to a Microsoft Foundry Azure OpenAI model, and renders the cited handbook text. This is a **connected** sample: there is no offline answer engine or embedding deployment.

The app's system-assigned managed identity can read the Search index and invoke the model. The deployer creates and populates the index with their own Microsoft Entra identity. No Azure service keys are used.

![Northstar Handbook Q&A setup screen](docs/images/sample.png)

## Prerequisites

- Git, Node.js 24, npm, Azure CLI with Bicep, and `jq` for the terminal steps.
- An Azure subscription with access to the [Builder preview](https://builder.appservice.azure.com/docs/) and permission to create resources and assign roles in a dedicated DEV/TEST group. Install the [Builder CLI](https://builder.appservice.azure.com/docs/quickstarts/builder-cli/) for the terminal deployment path.
- A model that supports Azure OpenAI v1 Chat Completions, JSON mode and temperature control, such as `gpt-4.1-mini`, with pay-as-you-go quota. Model quota and SKU availability vary by region and subscription. The validation subscription rejected OpenAI S0 account creation in West US 2, so the example puts the model account in West US 3 and keeps Builder and Search in West US 2.

## 1. Get the code and deploy the app

Clone this repository or your fork, then run `npm ci` and `npm start`. Open `http://localhost:8080`. Until both Azure services are configured, the page displays a setup message. `/health` confirms that the web process is running; it does not test either service. Run `npm test` for the citation and abstention checks.

**Portal:** Fork the repository. In the [Builder Portal](https://builder.appservice.azure.com/), choose **Create > Let Builder handle it**, authorize the GitHub App for your fork, select the fork and branch, and leave the source root at the repository root. Select the test subscription, group, and region and deploy. Under **Identity**, turn on **System assigned**, save, and copy the committed **principal (object) ID**. In the app's **Authentication** settings, require visitor sign-in with managed Microsoft Entra ID and restrict access to your tenant and intended users. Set this before wiring the billable model.

**CLI:** Run from the repository root. Use your actual subscription ID, tenant ID, and globally unique resource names. Run `az login --tenant "$TENANT"` and `builder login --tenant "$TENANT"` with the intended deployer account if necessary.

```bash
set -euo pipefail
SUBSCRIPTION='<subscription-id>'
TENANT='<tenant-id>'
RG='<dedicated-test-group>'
APP='<unique-builder-app-name>'
SEARCH='<globally-unique-search-name>'
OPENAI='<globally-unique-model-account-name>'
REGION='westus2'
MODEL_REGION='westus3'
MODEL='gpt-4.1-mini'
MODEL_VERSION='2025-04-14'
MODEL_SKU='Standard'
DEPLOYMENT='handbook-chat'
export AZURE_SEARCH_INDEX='northstar-handbook'
export AZURE_SEARCH_ENDPOINT="https://$SEARCH.search.windows.net"

az group create --subscription "$SUBSCRIPTION" -n "$RG" -l "$REGION"
builder app create --name "$APP" -s "$SUBSCRIPTION" -g "$RG" -l "$REGION" \
  --tenant "$TENANT" --assign-identity '[system]' --yes --json
APP_ARM="https://management.azure.com/subscriptions/$SUBSCRIPTION/resourceGroups/$RG/providers/Microsoft.Web/builderApps/$APP"
API='2026-09-01-preview'
APP_URL="$APP_ARM?api-version=$API"
PRINCIPAL=$(az rest --subscription "$SUBSCRIPTION" --method get --url "$APP_URL" --query identity.principalId -o tsv)
test -n "$PRINCIPAL"
OPERATOR=$(az ad signed-in-user show --query id -o tsv)
test -n "$OPERATOR"

# Require managed Entra visitor sign-in; allow this deployer only.
AUTH_URL="$APP_ARM/authConfigs/default?api-version=$API"
AUTH_ETAG=$(az rest --subscription "$SUBSCRIPTION" --method get --url "$AUTH_URL" --query etag -o tsv)
test -n "$AUTH_ETAG"
AUTH=$(jq -nc --arg tenant "$TENANT" --arg operator "$OPERATOR" \
  '{properties:{mode:"required",primaryBrowserProvider:"entraId",entraId:{
    state:"Enabled",applicationMode:"managed",allowedTenantIds:[$tenant],allowedObjectIds:[$operator]}}}')
az rest --subscription "$SUBSCRIPTION" --method put --url "$AUTH_URL" \
  --headers "If-Match=$AUTH_ETAG" --body "$AUTH"

git archive --format=zip --output=../docs-qa.zip HEAD
# The local manifest must match the one inside the archive, byte for byte.
unzip -p ../docs-qa.zip builder.yaml | cmp - builder.yaml
builder app deploy --name "$APP" -s "$SUBSCRIPTION" -g "$RG" --tenant "$TENANT" \
  --source-archive ../docs-qa.zip --manifest ./builder.yaml
```

Alternatively, deploy a clean prepared source directory with `--source .` in place of `--source-archive … --manifest …`. Do not package credentials or `.env` files.

## 2. Provision services and seed the handbook

**Portal:** Create an Azure AI Search service (Free if available) in the dedicated test group. Under **Keys**, select **Role-based access control** so data-plane keys are disabled. Keep the public service endpoint reachable for this preview sample, subject to your organization's network policy. Under **Access control (IAM)**, give your operator **Search Service Contributor** (index definition) and **Search Index Data Contributor** (document uploads), and give only **Search Index Data Reader** to the Builder application's system-assigned principal. Scope the roles to this Search service.

Create an Azure OpenAI resource in an approved region, enable its system-assigned identity if your policy requires it, and select **Microsoft Entra ID only** (disable local authentication). In the Foundry portal, deploy your model and copy its deployment name. Grant **Cognitive Services OpenAI User** on the Azure OpenAI resource to the **Builder application's** principal. The model account's own identity is not the caller identity.

**CLI:** For a new environment, the following creates a keyless Search service and keyless Azure OpenAI account. If Free Search is unavailable, stop and review the hourly charge before selecting Basic. Confirm model version, SKU, and capacity in your chosen region before deployment.

```bash
az search service create --subscription "$SUBSCRIPTION" -g "$RG" -n "$SEARCH" \
  -l "$REGION" --sku free --disable-local-auth true
SEARCH_SCOPE=$(az search service show --subscription "$SUBSCRIPTION" -g "$RG" -n "$SEARCH" --query id -o tsv)
for ROLE in 'Search Service Contributor' 'Search Index Data Contributor'; do
  az role assignment create --subscription "$SUBSCRIPTION" --role "$ROLE" --scope "$SEARCH_SCOPE" \
    --assignee-object-id "$OPERATOR" --assignee-principal-type User
done
az role assignment create --subscription "$SUBSCRIPTION" --role 'Search Index Data Reader' \
  --scope "$SEARCH_SCOPE" --assignee-object-id "$PRINCIPAL" --assignee-principal-type ServicePrincipal

OPENAI_SCOPE=$(az deployment group create --subscription "$SUBSCRIPTION" -g "$RG" \
  --template-file infra/model-account.bicep --parameters accountName="$OPENAI" location="$MODEL_REGION" \
  --query properties.outputs.resourceId.value -o tsv)
az cognitiveservices account deployment create --subscription "$SUBSCRIPTION" -g "$RG" \
  -n "$OPENAI" --deployment-name "$DEPLOYMENT" --model-format OpenAI \
  --model-name "$MODEL" --model-version "$MODEL_VERSION" --sku-name "$MODEL_SKU" --sku-capacity 1
az role assignment create --subscription "$SUBSCRIPTION" --role 'Cognitive Services OpenAI User' \
  --scope "$OPENAI_SCOPE" --assignee-object-id "$PRINCIPAL" --assignee-principal-type ServicePrincipal
```

**Seed (both paths):** After role propagation, sign in with `az login --tenant "$TENANT"` using the deployer identity, not the app principal. For the Portal path, export `AZURE_SEARCH_ENDPOINT=https://<search-name>.search.windows.net` and `AZURE_SEARCH_INDEX=northstar-handbook` first (replace the hostname placeholder). Then run:

```bash
npm ci
npm run seed
```

Expect `Indexed 5 handbook sections in northstar-handbook.` Re-running updates the same five IDs; it does not delete extra documents. Use a dedicated index and do not point this app at confidential content. If you see a 403 immediately after adding roles, allow time for Entra role propagation and rerun. Index visibility can also lag briefly after upload.

## 3. Connect the app and deploy the new configuration

**Portal:** Under **Connections** (also accessible via **Architecture > Add connection**), add **Microsoft Foundry** named `handbook-model`, choose the Azure OpenAI account, then **Managed identity > System assigned**. Map endpoint to `AZURE_OPENAI_ENDPOINT` with value `https://<account>.openai.azure.com/openai/v1/` and model to `AZURE_OPENAI_DEPLOYMENT` with the exact deployment name. Do not duplicate those mappings in Variables. Save.

**Azure AI Search is not a Builder Connection.** In **Variables**, set `AZURE_SEARCH_ENDPOINT` and `AZURE_SEARCH_INDEX`. Set `AZURE_TOKEN_CREDENTIALS` to `ManagedIdentityCredential` to constrain the shared `DefaultAzureCredential` used for Search and Foundry to managed identity. Save and deploy a **new version** using the current source and configuration; restarting or reactivating the previous version does not capture new settings.

**CLI:** Use the same variables from steps 1–2. The ARM PATCH works with a Builder CLI release that doesn't yet expose a Connections command. It fetches the latest ETag, preserves other named connections, and rejects concurrent changes. On a 412, re-read and reconcile rather than removing the guard.

```bash
mkdir -p .local
jq -n --arg endpoint "$AZURE_SEARCH_ENDPOINT" --arg index "$AZURE_SEARCH_INDEX" \
  '{AZURE_SEARCH_ENDPOINT:$endpoint,AZURE_SEARCH_INDEX:$index,AZURE_TOKEN_CREDENTIALS:"ManagedIdentityCredential"}' \
  > .local/search-settings.json
builder app version-config variables update --name "$APP" -s "$SUBSCRIPTION" -g "$RG" \
  --tenant "$TENANT" --settings @.local/search-settings.json

jq --arg account "$OPENAI_SCOPE" --arg endpoint "https://$OPENAI.openai.azure.com/openai/v1/" \
  --arg deployment "$DEPLOYMENT" \
  '.resourceId=$account | .settings[0].value=$endpoint | .settings[1].value=$deployment' \
  connection.json > .local/connection.json
az rest --subscription "$SUBSCRIPTION" --method get --url "$APP_URL" > .local/app.json
ETAG=$(jq -er .etag .local/app.json)
jq --slurpfile next .local/connection.json \
  '{properties:{versionConfiguration:{connections:(
    (.properties.versionConfiguration.connections // [] |
    map(select((.name | ascii_downcase) != $next[0].name))) + $next)}}}' \
  .local/app.json > .local/connection-update.json
az rest --subscription "$SUBSCRIPTION" --method patch --url "$APP_URL" \
  --headers "If-Match=$ETAG" --body @.local/connection-update.json \
  --query properties.versionConfiguration.connections
builder app deploy --name "$APP" -s "$SUBSCRIPTION" -g "$RG" --tenant "$TENANT" \
  --source-archive ../docs-qa.zip --manifest ./builder.yaml
```

## 4. Verify a grounded answer

Once the new version is active, open the runtime URL in **Overview** and sign in. Select **Returns** and ask the question. Expect an answer of **30 calendar days from delivery** and a **Returns and refunds** citation with the original passage. Try **What is the weight of the Beacon Lantern?** The handbook mentions the lantern, but does not state its weight; expect the app to say it could not find enough information. A configured page or healthy `/health` alone does not establish access to either service.

If a question fails, check runtime logs. Confirm that the app's **current** principal has both reader/inference roles, key auth was not used, the Search index is seeded, the correct model deployment is active, and the new version captured the settings. Search endpoint reachability and a supported model/SKU are required. The sample validates that citations refer to retrieved passages; that does not prove the model's answer is correct. Read the cited passage.

## Clean up your test resources

Review [Builder costs](https://builder.appservice.azure.com/docs/resources/cost/), [Azure AI Search pricing](https://azure.microsoft.com/pricing/details/search/), and [Foundry model pricing](https://azure.microsoft.com/pricing/details/cognitive-services/openai-service/). Search Basic and above may incur costs while idle; model serving charges depend on the selected SKU and usage. Keep visitor authentication enabled and use synthetic text only.

If the group contains only the sample, delete **that dedicated group** in the Azure portal or with `az group delete --subscription "$SUBSCRIPTION" -n "$RG"` after reviewing the resource list. Otherwise remove only the sample Builder app, Search service and model deployment/account you created, and remove temporary operator grants. Deleting the Builder app alone does not delete either service.
