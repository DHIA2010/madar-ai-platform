import type { AuthenticatedActor } from "../../application/dto/identity-dtos"
import { ChatGptAdsService } from "../../chatgpt-ads/service"
import type { PostgresDatabase } from "../../infrastructure/postgres/database"

import { IntegrationProviderError } from "../provider-error"
import type {
  IntegrationProviderAccountSelectionInput,
  IntegrationProviderAccountsQuery,
  IntegrationProviderDirectConnectInput,
  IntegrationProviderRecordQuery,
  IntegrationProviderSyncInput,
} from "../provider-contracts"

// ChatGPT Ads (OpenAI's Ads API) in the integrations registry. Connected with a pasted API key
// (connectDirect) -- there is no OAuth flow. See chatgpt-ads/service.ts.
export class ChatGptAdsIntegrationProvider {
  readonly providerId = "chatgpt-ads"
  readonly displayName = "ChatGPT Ads"

  private readonly service?: ChatGptAdsService

  constructor(database?: PostgresDatabase, service?: ChatGptAdsService) {
    if (service) this.service = service
    else if (database) this.service = new ChatGptAdsService(database)
  }

  private requireService() {
    if (!this.service) {
      throw new IntegrationProviderError(
        "ChatGPT Ads requires the database-backed runtime.",
        "CHATGPT_ADS_UNAVAILABLE",
        false,
        503
      )
    }
    return this.service
  }

  async connectDirect(actor: AuthenticatedActor, input: IntegrationProviderDirectConnectInput) {
    return this.requireService().connectDirect(actor, input)
  }

  async getActiveConnection(actor: AuthenticatedActor) {
    return this.requireService().getActiveConnection(actor)
  }

  async sync(actor: AuthenticatedActor, input: IntegrationProviderSyncInput) {
    return this.requireService().sync(actor, input)
  }

  async listRecords(actor: AuthenticatedActor, query: IntegrationProviderRecordQuery) {
    return this.requireService().listRecords(actor, query)
  }

  async listAccounts(actor: AuthenticatedActor, query: IntegrationProviderAccountsQuery) {
    const service = this.requireService()
    return service.accountsOf(await service.ownedConnection(actor, query.connectionId))
  }

  async getSelectedAccount(actor: AuthenticatedActor, query: IntegrationProviderAccountsQuery) {
    const service = this.requireService()
    const connection = await service.ownedConnection(actor, query.connectionId)
    if (connection.status !== "connected") {
      throw new IntegrationProviderError(
        "ChatGPT Ads connection is not connected.",
        "CHATGPT_ADS_CONNECTION_NOT_READY",
        false,
        409
      )
    }
    return service.accountsOf(connection)[0]
  }

  // One key is one ad account, so the only account is already the chosen one.
  async selectAccount(actor: AuthenticatedActor, input: IntegrationProviderAccountSelectionInput) {
    const service = this.requireService()
    const connection = await service.ownedConnection(actor, input.connectionId)
    if (input.customerId !== connection.accountId) {
      throw new IntegrationProviderError(
        "That ad account is not this connection's.",
        "CHATGPT_ADS_INVALID_ACCOUNT",
        false,
        400
      )
    }
    return {
      connectionId: connection.id,
      status: "connected" as const,
      selectedCustomer: {
        customerId: connection.accountId,
        displayName: connection.accountName ?? connection.accountId,
      },
    }
  }

  async pause(actor: AuthenticatedActor, input: { connectionId: string }) {
    return this.requireService().pause(actor, input.connectionId)
  }

  async resume(actor: AuthenticatedActor, input: { connectionId: string }) {
    return this.requireService().resume(actor, input.connectionId)
  }

  async disconnect(actor: AuthenticatedActor, input: { connectionId: string; reason?: string }) {
    return this.requireService().disconnect(actor, input.connectionId)
  }

  async pauseAllForWorkspace(actor: AuthenticatedActor, workspaceId: string) {
    return this.requireService().pauseAllForWorkspace(actor, workspaceId)
  }

  async resumeAllForWorkspace(actor: AuthenticatedActor, workspaceId: string) {
    return this.requireService().resumeAllForWorkspace(actor, workspaceId)
  }

  async listEvents(_actor: AuthenticatedActor, query: { connectionId: string; limit: number }) {
    return { connectionId: query.connectionId, items: [] }
  }
}
