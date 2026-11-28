import { ReportPage } from "@/components/report-page";

export const dynamic = "force-dynamic";
export const metadata = { title: "TCA" };

export default function Page() {
  return <ReportPage kind="tca" title="Execution quality (TCA)" intro="Slippage, fill rate, time to fill and spread paid, per engine and session, as quantdesk-research reports them." />;
}
