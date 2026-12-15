/** Match Console resourceNameOptimized; callers own trimming, length limits and uniqueness. */
export function normalizePlatformName(raw: string): string {
  return raw.replace(
    /(\\|\/|:|\*|\?|"|<|>|\||\s|@|\$|#|([\p{Emoji_Presentation}\u200D]+(?:\p{Emoji}\uFE0F)?|(?:\p{Emoji}\uFE0F)))+/gu,
    '_',
  );
}
