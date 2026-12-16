import { archiveArticle, archiveDate, originalArticle } from "@/lib/archive";
import { archiveDisplayTitle } from "@/lib/archive-title";
import { publicationCard } from "@/lib/share";
import { shareImage } from "./share-image";

// The URL only selects previously published text. It cannot supply card copy.
export const dynamic = "force-static";

export async function GET(_request: Request, { params }: { params: Promise<{ key: string }> }) {
  const { key } = await params;
  const article = archiveArticle(key);
  if (article && originalArticle(article).id === key) {
    return shareImage("Archive · " + archiveDate(article.publishedAt), archiveDisplayTitle(article));
  }
  const page = publicationCard(key);
  if (page) return shareImage(page.label, page.title);
  return new Response("Not found", { status: 404 });
}
