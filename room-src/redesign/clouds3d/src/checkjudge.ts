// how one check answer is judged right or missed. One pure function, used by the page (reader.tsx) and by probe-learn.ts, so both agree.
// A picked choice must be the key exactly (case and spacing aside). A typed answer is right when it holds every word of the key (words of 3+ letters; a key of
// shorter words needs them all). No model, no network: the key is written by the AI that built the walk.
export type CheckItem = { id: string; q: string; a: string; choices?: string[] };
const words = (s: string) => s.toLowerCase().normalize("NFKD").replace(/[^a-z0-9]+/g, " ").trim().split(" ").filter(Boolean);
export function judge(item: Pick<CheckItem, "a" | "choices">, answer: string, picked = false): boolean {
  const key = words(item.a), got = words(answer);
  if (!key.length || !got.length) return false;
  if (picked) return key.join(" ") === got.join(" ");
  const need = key.filter((w) => w.length >= 3), must = need.length ? need : key, have = new Set(got);
  return must.every((w) => have.has(w));
}
