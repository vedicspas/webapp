import type { Metadata } from "next";

export const metadata: Metadata = { title: "Clinic listing" };

export default function VendorSpaLayout({ children }: { children: React.ReactNode }) {
  return children;
}
