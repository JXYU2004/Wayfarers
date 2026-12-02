import { Onboarding } from "@/modules/travel-profile/ui";
import { isDatabaseConfigured } from "@/modules/travel-profile/server";

export const dynamic = "force-dynamic";

export default function Home() {
  return <Onboarding databaseConfigured={isDatabaseConfigured()} />;
}
