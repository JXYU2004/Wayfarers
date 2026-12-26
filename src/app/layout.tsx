import type { Metadata } from "next";
import { TripSaveNoticeProvider } from "@/components/TripSaveNotice";
import { RecommendationRequestProvider } from "@/components/recommendations/RecommendationRequestProvider";
import "@fontsource/dm-sans/latin-400.css";
import "@fontsource/dm-sans/latin-500.css";
import "@fontsource/dm-sans/latin-600.css";
import "@fontsource/dm-sans/latin-700.css";
import "./globals.css";

export const metadata: Metadata = {
  title: "Plan your trip | Wayfarers",
  description: "Set your trip details, interests and travel preferences with Wayfarers.",
  robots: { index: false, follow: false },
};

export default function RootLayout({ children }: Readonly<{ children: React.ReactNode }>) {
  return (
    <html lang="en">
      <body>
        <RecommendationRequestProvider>
          <TripSaveNoticeProvider>{children}</TripSaveNoticeProvider>
        </RecommendationRequestProvider>
      </body>
    </html>
  );
}
