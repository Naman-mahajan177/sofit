/**
 * Replaces the em/en dashes models like to use: numeric ranges become "5-7", dash bullets become
 * "- ", and dashes used as punctuation become commas.
 */
export function cleanAiText(text: string): string {
  return text
    .replace(/(\d)\s*[–—]\s*(\d)/g, '$1-$2')
    .replace(/^(\s*)[–—]\s+/gm, '$1- ')
    .replace(/[ \t]*[—–][ \t]*/g, ', ')
    .replace(/[ \t]*(?:→|->|=>)[ \t]*/g, ' to ')
    .replace(/[ \t]+\|[ \t]+/g, ', ')
    .replace(/,\s*([.,;:!?)])/g, '$1')
    .replace(/,\s*$/gm, '');
}

/** Removes lines that judge recovery. Used only on days when the app has no recovery score to base them on. */
export function dropUnscoredRecovery(text: string): string {
  const lines = text.trim().split('\n');
  const kept = lines.filter((l) => !/^\W*(\d+[.)]\s*)?\W*(today['’]s\s+)?recovery\b/i.test(l));
  return (kept.some((l) => l.trim()) ? kept : lines).join('\n').trim();
}
