// A notification on the customer's phone when their menu order moves on, for when the menu
// page is closed or behind another app (web push, the same way a loyalty card's notifications
// go out, with Madar's same key pair). The customer switches it on for one order from the
// order's own screen; it ends with the order.

import webpush from "web-push"

import type { PostgresDatabase } from "../infrastructure/postgres/database"
import {
  isPushAddress,
  sendWithWebPush,
  type PushKeys,
  type PushSender,
  type PushTarget,
} from "../loyalty/push"
import { decryptSecret, encryptSecret } from "../whatsapp/platform-config"

type Row = Record<string, unknown>

export class MenuPush {
  // Swapped in tests.
  sender: PushSender = sendWithWebPush
  private keys: PushKeys | null = null

  constructor(private readonly db: PostgresDatabase) {}

  // Madar's key pair for signing push messages (shared with the loyalty cards), made the first
  // time either needs it.
  private async keyPair(): Promise<PushKeys> {
    if (this.keys) return this.keys
    const read = () =>
      this.db.query<Row>(`SELECT public_key, private_key FROM loyalty_push_keys WHERE id = 1`)
    let found = await read()
    if (!found.rows[0]) {
      const made = webpush.generateVAPIDKeys()
      await this.db.query(
        `INSERT INTO loyalty_push_keys (id, public_key, private_key) VALUES (1, $1, $2)
         ON CONFLICT (id) DO NOTHING`,
        [made.publicKey, encryptSecret(made.privateKey)]
      )
      found = await read()
    }
    this.keys = {
      publicKey: String(found.rows[0].public_key),
      privateKey: decryptSecret(String(found.rows[0].private_key)),
      subject: "https://www.madar.my",
    }
    return this.keys
  }

  async publicKey(): Promise<string> {
    return (await this.keyPair()).publicKey
  }

  // false: not an address of a real push service.
  async subscribe(orderId: string, target: PushTarget): Promise<boolean> {
    if (!isPushAddress(target.endpoint)) return false
    await this.db.query(`DELETE FROM menu_order_push WHERE order_id = $1`, [orderId])
    await this.db.query(
      `INSERT INTO menu_order_push (order_id, endpoint, p256dh, auth) VALUES ($1, $2, $3, $4)`,
      [orderId, target.endpoint, target.keys.p256dh, target.keys.auth]
    )
    return true
  }

  async forget(orderId: string): Promise<void> {
    await this.db.query(`DELETE FROM menu_order_push WHERE order_id = $1`, [orderId])
  }

  // Tells the order's phone, when it asked to be told. Never throws: a notification that
  // could not go out must not stop the staff's own step.
  async tell(
    orderId: string,
    message: { title: string; body: string; url: string }
  ): Promise<boolean> {
    try {
      const found = await this.db.query<Row>(
        `SELECT endpoint, p256dh, auth FROM menu_order_push WHERE order_id = $1`,
        [orderId]
      )
      const row = found.rows[0]
      if (!row) return false
      const status = await this.sender(
        {
          endpoint: String(row.endpoint),
          keys: { p256dh: String(row.p256dh), auth: String(row.auth) },
        },
        JSON.stringify(message),
        await this.keyPair()
      )
      if (status >= 200 && status < 300) return true
      // The phone switched notifications off.
      if (status === 404 || status === 410) await this.forget(orderId)
      else console.error("menu.push_refused", { orderId, status })
      return false
    } catch (error) {
      console.error("menu.push_failed", { orderId, error })
      return false
    }
  }
}

// The one instance the server runs with, reachable from tests.
let registered: MenuPush | null = null
export const registerMenuPush = (push: MenuPush | null) => {
  registered = push
}
export const registeredMenuPush = () => registered
