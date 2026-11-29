import { EnginePage } from "@/components/engine-page";
import { OptionsDesk } from "@/components/options-desk";

export const dynamic = "force-dynamic";
export const metadata = { title: "Options" };

export default function Page() {
  return <EnginePage engine="options_clone" extra={<OptionsDesk />} />;
}
