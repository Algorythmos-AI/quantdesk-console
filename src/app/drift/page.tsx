import { ReportPage } from "@/components/report-page";

export const dynamic = "force-dynamic";
export const metadata = { title: "Drift" };

export default function Page() {
  return <ReportPage kind="drift" title="Drift" intro="How each engine's live decisions compare with its reference run, session by session." />;
}
