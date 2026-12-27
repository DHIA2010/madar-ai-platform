import { redirect } from "next/navigation"

import { ROUTES } from "@/constants/routes"

// One platform: every app and its packages are in التطبيقات (Madar Business's own plans page is
// gone; an old link still opens).
export default function Page() {
  redirect(ROUTES.marketplace)
}
