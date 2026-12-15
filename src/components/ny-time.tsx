import { nyStamp } from "@/lib/ny";

/** An instant drawn in New York time; the ISO string stays in `dateTime` and the tooltip. */
export function NyTime({ iso }: { iso: string }) {
  return (
    <time dateTime={iso} title={iso}>
      {nyStamp(iso)}
    </time>
  );
}
