import { Onboarding } from "@/modules/travel-profile/ui";
import { isDatabaseConfigured } from "@/modules/travel-profile/server";

export const dynamic = "force-dynamic";

export default async function Home({
  searchParams,
}: {
  searchParams: Promise<{ edit?: string | string[] }>;
}) {
  const explicitEdit = (await searchParams).edit === "preferences";
  return <Onboarding databaseConfigured={isDatabaseConfigured()} explicitEdit={explicitEdit} />;
}
