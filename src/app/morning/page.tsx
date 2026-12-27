import { redirect } from "next/navigation";

export const dynamic = "force-dynamic";

/** The morning page is Home now: its old address still leads there. */
export default function MorningPage() {
  redirect("/");
}
