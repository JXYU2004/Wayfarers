import { Onboarding } from "@/modules/travel-profile/ui";
import { isDatabaseConfigured } from "@/lib/supabase";

export const dynamic = "force-dynamic";

export default function Home() {
  return <Onboarding databaseConfigured={isDatabaseConfigured()} />;
}
