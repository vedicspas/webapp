import type { Metadata } from "next";

export const metadata: Metadata = { title: "List a clinic" };

export default function ListSpaLayout({ children }: { children: React.ReactNode }) {
  return children;
}
