import { EnginePage } from "@/components/engine-page";

export const dynamic = "force-dynamic";
export const metadata = { title: "Gap Hunter" };

export default function Page() {
  return (
    <EnginePage
      engine="gap_hunter"
      nextPhase="Gap Hunter is built and reviewed but not deployed in this phase: the Options Clone goes live first, and Gap Hunter gets its own readiness phase (P7) once the clone has a live record."
    />
  );
}
