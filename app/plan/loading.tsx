import { TabBar } from "@/components/tab-bar";
import { ScreenSkeleton } from "@/components/screen-skeleton";

/** See app/loading.tsx — navigation blocks on the server render without this. */
export default function Loading() {
  return (
    <>
      <ScreenSkeleton label="Plan" rows={3} />
      <TabBar active="plan" />
    </>
  );
}
