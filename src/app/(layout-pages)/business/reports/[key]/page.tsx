import { BusinessReportPage } from "@/features/business"

export default async function Page({ params }: { params: Promise<{ key: string }> }) {
  const { key } = await params
  return <BusinessReportPage reportKey={key} />
}
