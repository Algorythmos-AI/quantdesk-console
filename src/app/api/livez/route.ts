// The container's health check. It answers for this process only: it never reads the key and never calls the api,
// so a stopped api cannot make the console look dead and a missing key cannot make it look alive.
export const dynamic = "force-dynamic";

export function GET() {
  return Response.json({ status: "ok" }, { headers: { "cache-control": "no-store" } });
}
