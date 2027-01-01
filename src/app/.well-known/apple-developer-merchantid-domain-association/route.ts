import { environment } from "@/infrastructure/environment/app-environment"

// Apple Pay's verification file. A business that takes Apple Pay on its bookings pays on an
// address of its own (lamsa.madar.my); Apple and Moyasar look for that business's file at this
// path on that address. The backend knows whose address it is and answers with its file -- see
// the backend's booking/apple-pay.ts. Any other address has no file.
export const dynamic = "force-dynamic"

export async function GET(request: Request) {
  const host = (request.headers.get("x-forwarded-host") ?? request.headers.get("host") ?? "")
    .split(",")[0]
    .trim()
  const apiBase = environment.API_BASE_URL || process.env.NEXT_PUBLIC_API_BASE_URL || ""
  const path = ["", "v1", "public", "booking", "apple-pay-file"].join(String.fromCharCode(47))
  try {
    const target = new URL(path, apiBase)
    target.searchParams.set("host", host)
    const upstream = await fetch(target, { cache: "no-store", signal: AbortSignal.timeout(8000) })
    if (!upstream.ok) return new Response("Not found", { status: 404 })
    return new Response(await upstream.text(), {
      status: 200,
      headers: { "content-type": "text/plain; charset=utf-8", "cache-control": "no-store" },
    })
  } catch {
    return new Response("Unavailable", { status: 502 })
  }
}
