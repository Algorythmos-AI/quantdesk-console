import { EnginePage } from "@/components/engine-page";

export const dynamic = "force-dynamic";
export const metadata = { title: "Options" };

export default function Page() {
  return <EnginePage engine="options_clone" />;
}
