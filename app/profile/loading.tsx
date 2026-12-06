import { TabBar } from "@/components/tab-bar";
import { ScreenSkeleton } from "@/components/screen-skeleton";

/** See app/loading.tsx — navigation blocks on the server render without this. */
export default function Loading() {
  return (
    <>
      <ScreenSkeleton label="You" rows={4} />
      <TabBar active="profile" />
    </>
  );
}
