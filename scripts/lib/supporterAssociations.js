// Shared by the updater and final audit so fallback data meets the same checks.
export function supporterAssociationIssues(snapshot, members) {
  const issues = [];
  const memberByCode = new Map(members.map((member) => [member.monaCode, member]));
  const rows = Object.entries(snapshot?.members || {});
  if (!/^\d{4}-\d{2}-\d{2}$/.test(snapshot?.dataAsOf || "")) issues.push("Invalid supporter association date");
  if (rows.length < Math.max(1, members.length - 5)) issues.push(`Supporter association coverage too low: ${rows.length}`);
  const sources = new Map();
  for (const [code, supporter] of rows) {
    const sourceUrl = String(supporter?.sourceUrl || "").trim();
    if (!memberByCode.has(code) || !supporter?.associationName || !/^https:\/\/www\.give\.go\.kr\//.test(sourceUrl)) {
      issues.push(`Invalid supporter association: ${code}`);
    }
    // A name search can legitimately list namesakes in different regions.
    // Individual detail/donation links must still belong to exactly one member.
    const sourceKey = sourceUrl.startsWith("https://www.give.go.kr/portal/supporter/supporterSearch/list.do?")
      ? `${sourceUrl}|${String(supporter?.region || "").replace(/\s/g, "")}`
      : sourceUrl;
    if (sourceUrl && sources.has(sourceKey)) issues.push(`Supporter association source reused by ${sources.get(sourceKey)} and ${code}: ${sourceUrl}`);
    if (sourceUrl) sources.set(sourceKey, code);
    const supporterName = String(supporter?.associationName || "").replace(/^국회의원/, "").replace(/후원회$/, "").replace(/[\s·]/g, "");
    const memberName = String(memberByCode.get(code)?.name || "").replace(/[\s·]/g, "");
    if (supporterName !== memberName) issues.push(`Supporter association name mismatch for ${code}: ${supporterName}/${memberName}`);
  }
  return issues;
}
