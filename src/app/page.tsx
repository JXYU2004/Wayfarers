import { Onboarding } from "@/components/onboarding/Onboarding";
import { isDatabaseConfigured } from "@/lib/supabase";

export const dynamic = "force-dynamic";

export default function Home() {
  return <Onboarding databaseConfigured={isDatabaseConfigured()} />;
}
