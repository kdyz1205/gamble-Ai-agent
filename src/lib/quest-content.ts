// Apply the same high-confidence text checks to chat, direct publishing and
// proof captions. A report is still needed for media and ambiguous content.
const unsafe = /一口气.{0,96}酒|(?:chug|speed[- ]?drink).{0,96}(?:beer|alcohol|liquor)|自残|打架|斗殴|\bself[- ]?harm\b|\b(?:kill yourself|doxx? (?:this|your|my) (?:opponent|player)|post (?:their|his|her) home address)\b|人肉搜索|公开对方住址|去死吧/iu;

export function unsafeQuestText(...fields: unknown[]): boolean {
  const text = fields.filter((field): field is string => typeof field === "string")
    .join(" ").normalize("NFKC").replace(/[\u200B-\u200D\uFEFF]/gu, "").replace(/\s+/gu, " ");
  return unsafe.test(text);
}

export const UNSAFE_CONTENT_MESSAGE = "Remove dangerous or abusive content before submitting.";
