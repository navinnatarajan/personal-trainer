import { TabBar } from "@/components/tab-bar";
import { ScreenSkeleton } from "@/components/screen-skeleton";

/**
 * Shown while the Lift page's server component runs.
 *
 * This is the fix for "there is a lag when I click on the tab". Without a loading
 * boundary, App Router navigation blocks on the server render — the tap registers, the
 * old screen stays put, and nothing moves for as long as the queries take. The work was
 * never instant; the absence of this file is what made it look frozen.
 */
export default function Loading() {
  return (
    <>
      <ScreenSkeleton label="Lift" rows={4} />
      <TabBar active="lift" />
    </>
  );
}
