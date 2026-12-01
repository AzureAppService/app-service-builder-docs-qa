targetScope = 'resourceGroup'

@description('Globally unique Azure OpenAI account name and endpoint prefix.')
param accountName string
@description('Region that offers your model and deployment SKU.')
param location string

resource account 'Microsoft.CognitiveServices/accounts@2025-06-01' = {
  name: accountName
  location: location
  kind: 'OpenAI'
  sku: { name: 'S0' }
  identity: { type: 'SystemAssigned' }
  properties: {
    customSubDomainName: accountName
    disableLocalAuth: true
    publicNetworkAccess: 'Enabled'
  }
}

output resourceId string = account.id
