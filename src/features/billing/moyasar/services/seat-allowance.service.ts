import type { BillingInterval } from "@/application/contracts"
import { createHttpDataClient } from "@/infrastructure/data/api/http-data-client"
import { createSessionManager } from "@/infrastructure/identity"

// The users a per-user subscription covers (Madar Business's packages), how many the company
// has, and what adding more costs -- see the backend's subscriptions/seats.ts.
export interface SeatAllowance {
  // false = the company is not on a per-user package: its team is not limited.
  enforced: boolean
  used: number
  members: number
  invitations: number
  seats: number | null
  subscription: {
    id: string
    packageId: string
    packageName: string | null
    interval: BillingInterval | null
    currentPeriodEnd: string | null
    minUsers: number
  } | null
  // One user for a full period, before the team's discount.
  seatPriceHalalas: number | null
  discountPercent: number
  canBuySeats: boolean
  proratedHalalasPerSeat: number | null
  // Asked with `add`: what adding that many users costs now, and what each period costs after.
  add?: { count: number; amountHalalas: number; periodHalalas: number } | null
}

const ALLOWANCE_ENDPOINT = ["", "v1", "seats", "allowance"].join(String.fromCharCode(47))

const sessionManager = createSessionManager()
const client = createHttpDataClient({ getSession: () => sessionManager.restore() })

export const seatAllowanceService = {
  get(add?: number): Promise<SeatAllowance> {
    return client.get(add ? `${ALLOWANCE_ENDPOINT}?add=${add}` : ALLOWANCE_ENDPOINT)
  },
}
