import Link from "next/link";
import PublicationHeader from "@/components/PublicationHeader";
import PublicationFooter from "@/components/PublicationFooter";

export const metadata = { title: "Page unavailable | The Daily Consensus", robots: { index: false } };

export default function NotFound() {
  return <>
    <PublicationHeader />
    <main className="missing-page">
      <p>404</p>
      <h1>We couldn’t find that page.</h1>
      <p>Read the latest <Link href="/research-desk">market brief</Link> or search the <Link href="/research">research archive</Link> for an older article.</p>
    </main>
    <PublicationFooter />
  </>;
}
