/*
  SD Surf backend: Azure Functions (Python) on the Flex Consumption plan.

  Adapted from Microsoft's quickstart template "function-app-flex-managed-identities":
  https://learn.microsoft.com/azure/azure-functions/functions-create-first-function-bicep

  What it creates (all in one resource group):
    - Storage account (no shared keys, no public blobs) with two private containers:
        app-package-*  : Flex Consumption deployment packages
        surf           : buoys.json written by the timer function
    - User-assigned managed identity + least-privilege role assignments on storage / App Insights
    - Log Analytics + Application Insights (local auth disabled; identity-based ingestion)
    - Flex Consumption plan (FC1) + Linux Python function app with CORS for the web app

  Deploy:
    az deployment group create -g rg-sdsurf -f infra/main.bicep -p allowedOrigin=https://jamminjason1.github.io
*/

targetScope = 'resourceGroup'

// ------------------------------------------------------------------ parameters

@description('Azure region. Must support Flex Consumption: az functionapp list-flexconsumption-locations -o table')
param location string = resourceGroup().location

@description('Origin of the web app that calls the API (scheme + host, no trailing slash or path).')
param allowedOrigin string = 'https://jamminjason1.github.io'

@description('Python version for the function app.')
@allowed(['3.11', '3.12'])
param pythonVersion string = '3.11'

@description('Short project name used in resource names.')
@minLength(3)
@maxLength(8)
param project string = 'sdsurf'

@description('Unique suffix for globally unique names.')
param resourceToken string = toLower(uniqueString(subscription().id, resourceGroup().id, location))

param tags object = {
  project: 'sd-surf'
  owner: 'jamminjason1'
  managedBy: 'bicep'
}

// ------------------------------------------------------------------ variables

var appName = 'func-${project}-${resourceToken}'
var deploymentContainerName = 'app-package-${take(resourceToken, 10)}'
var dataContainerName = 'surf'

// Built-in role definition IDs (same in every tenant).
var roles = {
  storageBlobDataOwner: 'b7e6dc6d-f1e8-4753-8033-0f276bb0955b'
  storageQueueDataContributor: '974c5e8b-45b9-4653-ba55-5f855dd0fb88'
  storageTableDataContributor: '0a9a7e1f-b9d0-4cc4-a60d-0319b160aaa3'
  monitoringMetricsPublisher: '3913510d-42f4-4e42-8a64-420c390055eb'
}

// ------------------------------------------------------------------ monitoring

resource logAnalytics 'Microsoft.OperationalInsights/workspaces@2023-09-01' = {
  name: 'log-${project}-${resourceToken}'
  location: location
  tags: tags
  properties: {
    retentionInDays: 30
    sku: { name: 'PerGB2018' }
    workspaceCapping: { dailyQuotaGb: 1 } // hard cap on ingestion cost
  }
}

resource appInsights 'Microsoft.Insights/components@2020-02-02' = {
  name: 'appi-${project}-${resourceToken}'
  location: location
  tags: tags
  kind: 'web'
  properties: {
    Application_Type: 'web'
    WorkspaceResourceId: logAnalytics.id
    DisableLocalAuth: true
  }
}

// ------------------------------------------------------------------ storage

resource storage 'Microsoft.Storage/storageAccounts@2023-05-01' = {
  name: take('st${project}${resourceToken}', 24)
  location: location
  tags: tags
  kind: 'StorageV2'
  sku: { name: 'Standard_LRS' }
  properties: {
    accessTier: 'Hot'
    allowBlobPublicAccess: false
    allowSharedKeyAccess: false
    minimumTlsVersion: 'TLS1_2'
    supportsHttpsTrafficOnly: true
    publicNetworkAccess: 'Enabled'
    networkAcls: { bypass: 'AzureServices', defaultAction: 'Allow' }
  }

  resource blobServices 'blobServices' = {
    name: 'default'
    resource deploymentContainer 'containers' = {
      name: deploymentContainerName
      properties: { publicAccess: 'None' }
    }
    resource dataContainer 'containers' = {
      name: dataContainerName
      properties: { publicAccess: 'None' }
    }
  }
}

// ------------------------------------------------------------------ identity + RBAC

resource identity 'Microsoft.ManagedIdentity/userAssignedIdentities@2023-01-31' = {
  name: 'id-${project}-${resourceToken}'
  location: location
  tags: tags
}

// Blob Data Owner covers host storage, the deployment package and surf/buoys.json.
// Queue/Table roles are needed by the Functions host itself (timers, leases).
var storageRoles = [roles.storageBlobDataOwner, roles.storageQueueDataContributor, roles.storageTableDataContributor]

resource storageRoleAssignments 'Microsoft.Authorization/roleAssignments@2022-04-01' = [for roleId in storageRoles: {
  name: guid(storage.id, identity.id, roleId)
  scope: storage
  properties: {
    roleDefinitionId: subscriptionResourceId('Microsoft.Authorization/roleDefinitions', roleId)
    principalId: identity.properties.principalId
    principalType: 'ServicePrincipal'
  }
}]

resource appInsightsRole 'Microsoft.Authorization/roleAssignments@2022-04-01' = {
  name: guid(appInsights.id, identity.id, roles.monitoringMetricsPublisher)
  scope: appInsights
  properties: {
    roleDefinitionId: subscriptionResourceId('Microsoft.Authorization/roleDefinitions', roles.monitoringMetricsPublisher)
    principalId: identity.properties.principalId
    principalType: 'ServicePrincipal'
  }
}

// ------------------------------------------------------------------ compute

resource plan 'Microsoft.Web/serverfarms@2024-04-01' = {
  name: 'plan-${project}-${resourceToken}'
  location: location
  tags: tags
  kind: 'functionapp'
  sku: { tier: 'FlexConsumption', name: 'FC1' }
  properties: { reserved: true } // Linux
}

resource functionApp 'Microsoft.Web/sites@2024-04-01' = {
  name: appName
  location: location
  tags: tags
  kind: 'functionapp,linux'
  identity: {
    type: 'UserAssigned'
    userAssignedIdentities: { '${identity.id}': {} }
  }
  properties: {
    serverFarmId: plan.id
    httpsOnly: true
    siteConfig: {
      minTlsVersion: '1.2'
      cors: {
        allowedOrigins: [ allowedOrigin, 'http://localhost:8080' ]
      }
    }
    functionAppConfig: {
      deployment: {
        storage: {
          type: 'blobContainer'
          value: '${storage.properties.primaryEndpoints.blob}${deploymentContainerName}'
          authentication: {
            type: 'UserAssignedIdentity'
            userAssignedIdentityResourceId: identity.id
          }
        }
      }
      scaleAndConcurrency: {
        maximumInstanceCount: 40 // lowest allowed; this app needs one instance
        instanceMemoryMB: 2048
      }
      runtime: { name: 'python', version: pythonVersion }
    }
  }

  resource appSettings 'config' = {
    name: 'appsettings'
    properties: {
      // Identity-based host storage: no connection strings or keys anywhere.
      AzureWebJobsStorage__accountName: storage.name
      AzureWebJobsStorage__credential: 'managedidentity'
      AzureWebJobsStorage__clientId: identity.properties.clientId
      APPLICATIONINSIGHTS_CONNECTION_STRING: appInsights.properties.ConnectionString
      APPLICATIONINSIGHTS_AUTHENTICATION_STRING: 'ClientId=${identity.properties.clientId};Authorization=AAD'
    }
  }

  dependsOn: [ storageRoleAssignments ]
}

// ------------------------------------------------------------------ outputs

output functionAppName string = functionApp.name
output buoyApiUrl string = 'https://${functionApp.properties.defaultHostName}/api/buoys'
output storageAccountName string = storage.name
