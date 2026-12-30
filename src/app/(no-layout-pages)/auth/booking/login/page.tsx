import type { Metadata } from "next"

import BasicLoginPage from "../../basic/login/BasicLoginPage"

// Madar Booking's own sign-in page: the same form under the portal's name and colour (the door
// is read from this address, see hooks/use-portal-door).
export const metadata: Metadata = { title: { absolute: "تسجيل الدخول | مدار للحجوزات" } }

export default function Page() {
  return <BasicLoginPage />
}
