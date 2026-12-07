/**
 * Transient in-memory inverted index, used for the serve-simulation when
 * the log has no FTS5 table. Built from the same turns at audit time,
 * never written to the log. Scoring is plain term-frequency sum with a
 * deterministic tie-break (turn id), so two runs over the same log give
 * the same ranking.
 */

export interface IndexHit {
  turnId: string;
  rank: number;
  score: number;
}

export function tokenize(text: string): string[] {
  return text
    .toLowerCase()
    .split(/[^a-z0-9]+/)
    .filter((t) => t.length >= 2);
}

export interface InMemoryIndex {
  search: (query: string, topN: number) => IndexHit[];
}

export function buildIndex(
  turns: Array<{ id: string; text: string }>,
): InMemoryIndex {
  const postings = new Map<string, Map<string, number>>();
  for (const turn of turns) {
    for (const term of tokenize(turn.text)) {
      let docs = postings.get(term);
      if (!docs) {
        docs = new Map();
        postings.set(term, docs);
      }
      docs.set(turn.id, (docs.get(turn.id) ?? 0) + 1);
    }
  }
  return {
    search(query: string, topN: number): IndexHit[] {
      const terms = tokenize(query);
      const scores = new Map<string, number>();
      for (const term of terms) {
        const docs = postings.get(term);
        if (!docs) continue;
        for (const [turnId, tf] of docs) {
          scores.set(turnId, (scores.get(turnId) ?? 0) + tf);
        }
      }
      const ranked = [...scores.entries()]
        .filter(([, score]) => score > 0)
        .sort((a, b) => b[1] - a[1] || (a[0] < b[0] ? -1 : 1))
        .slice(0, topN);
      return ranked.map(([turnId, score], i) => ({
        turnId,
        rank: i + 1,
        score,
      }));
    },
  };
}

/**
 * Build a safe FTS5 MATCH expression from free-form terms. Every term is
 * double-quoted and internal quotes are doubled, so a claim subject can
 * never break out of the MATCH string. Only word characters, dots,
 * underscores and hyphens survive tokenization.
 */
export function buildFtsMatch(query: string): string {
  const terms = query
    .toLowerCase()
    .split(/[^a-z0-9._-]+/)
    .filter((t) => t.length >= 2);
  if (terms.length === 0) return "";
  return terms.map((t) => `"${t.replace(/"/g, '""')}"`).join(" AND ");
}
