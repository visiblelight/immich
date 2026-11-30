/** A decoded numeric ID may name several lenses. Only choose a candidate supported by explicit text. */
export function resolveLensEvidence(raw: unknown): {sourceModel: string; resolvedModel: string} | null {
  if (!raw || typeof raw !== 'object') return null;
  const r = raw as {sourceModel?: unknown; explicitModels?: unknown};
  if (typeof r.sourceModel !== 'string' || r.sourceModel.length > 500 || !Array.isArray(r.explicitModels)) return null;
  const candidates = r.sourceModel.split(/\s+or\s+/i);
  if (candidates.length < 2) return null;
  const normalize = (s: string) => s.toLowerCase().replace(/^(canon|nikon|sony|sigma|tamron)\s+/, '').replace(/[^a-z0-9.]/g, '');
  const explicit = r.explicitModels.filter((v): v is string => typeof v === 'string' && v.length > 4 && v.length <= 200 && !/\sor\s|unknown|\?/i.test(v));
  const matches = candidates.filter(c => explicit.some(v => normalize(v) === normalize(c)));
  return matches.length === 1 ? {sourceModel: r.sourceModel, resolvedModel: matches[0]!.trim()} : null;
}
