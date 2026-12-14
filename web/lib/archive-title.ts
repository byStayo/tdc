// Three recovered titles contain a leading sentence fragment. Only these exact
// prefixes are omitted in presentation; the original archive record is intact.
const fragments: Record<string, string> = {
  "wordpress-483": "knell for employers if not managed properly. ",
  "wordpress-480": "precedent. ",
  "wordpress-478": "other economic and political pressures. ",
};

export function archiveDisplayTitle(article: { id: string; title: string }): string {
  const fragment = fragments[article.id];
  return fragment && article.title.startsWith(fragment) && article.title.length > fragment.length
    ? article.title.slice(fragment.length)
    : article.title;
}

// The recovered WordPress export contains several repeated posts. Only group
// exact copies. A correction, extra figure or change of author gets its own URL.
export function archiveEditions<T extends { title: string; author: string; publisher: string; blocks: unknown[]; publishedAt: string }>(items: readonly T[]): T[][] {
  const groups = new Map<string, T[]>();
  for (const item of items) {
    const key = JSON.stringify([item.publisher, item.author, item.title, item.blocks]);
    const group = groups.get(key);
    if (group) group.push(item);
    else groups.set(key, [item]);
  }
  return [...groups.values()]
    .map(group => group.sort((a, b) => a.publishedAt.localeCompare(b.publishedAt)))
    .sort(([a], [b]) => b.publishedAt.localeCompare(a.publishedAt));
}
