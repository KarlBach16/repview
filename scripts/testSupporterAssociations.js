import assert from "node:assert/strict";
import { mkdtemp, mkdir, readFile, rm, writeFile } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { fetchText, parseList, supporterRecordForMember, updateSupporterAssociations } from "./fetchKRSupporterAssociations.js";
import { supporterAssociationIssues } from "./lib/supporterAssociations.js";

// Both NEC layouts: the current plain-text name/optional phone and old popup link.
const currentRow = (name, index, donation = true) => `<tr class="row">
  <td>국회의원<br>(지역구)</td><td>가상당</td>
  <td>국회의원${name}후원회 ( <i class="fa fa-phone-square"></i> 02-123-4567 )</td>
  <td>서울특별시 종로구</td><td><a href="https://example.org/?a=1&amp;b=2">홈페이지</a>
  ${donation ? `<a href="/portal/give.do?supportNo=${index}">후원하기</a>` : '<span aria-disabled="true">후원하기</span>'}</td></tr>`;
const list = (rows) => `<table><tbody class="list" id = "listPcbody">${rows}</tbody></table>`;
const current = parseList(list(currentRow("가나다", 100)))[0];
assert.equal(current.associationName, "국회의원가나다후원회");
assert.equal(current.memberName, "가나다");
assert.equal(current.congressNo, "");
assert.equal(current.phone, "02-123-4567");
assert.equal(current.homepage, "https://example.org/?a=1&b=2");
assert.equal(current.donationUrl, "https://www.give.go.kr/portal/give.do?supportNo=100");
assert.equal(parseList(list(currentRow("가나다", 100, false)))[0].donationUrl, "");
const legacy = parseList(list(`<tr><td>국회의원</td><td>가상당</td>
  <td><a href="javascript:pop_intro('123')">국회의원가나다후원회</a></td>
  <td>서울특별시 종로구</td></tr>`))[0];
assert.equal(legacy.congressNo, "123");
assert.equal(legacy.memberName, "가나다");
assert.deepEqual(parseList('<html>서비스 점검 중</html>'), []);
assert.deepEqual(parseList('<tbody id="listMobilebody">' + currentRow("가나다", 100) + '</tbody>'), []);
assert.equal(parseList(list(currentRow("가나다", 100).replace(/ \( <i.*?<\/i> 02-123-4567 \)/, "")))[0].associationName, "국회의원가나다후원회");

// Namesakes must be distinguished by region, never merely by list order.
const namesake = { ...current, region: "부산광역시 중구", donationUrl: "" };
assert.equal(supporterRecordForMember({ name: "가나다", district: "부산광역시 중구" }, [current, namesake]), namesake);
assert.equal(supporterRecordForMember({ name: "가나다", district: "비례대표" }, [current, namesake]), null);

const projectRoot = await mkdtemp(path.join(os.tmpdir(), "repview-supporter-test-"));
const originalFetch = globalThis.fetch;
try {
  await mkdir(path.join(projectRoot, "data", "kr"), { recursive: true });
  const members = ["가나다", "라마바", "사아자", "차카타", "파하가", "나라다"].map((name, index) => ({ name, monaCode: `member${index}`, district: "서울특별시 종로구" }));
  await writeFile(path.join(projectRoot, "data", "members.json"), JSON.stringify(members));
  const outputPath = path.join(projectRoot, "data", "kr", "supporter_associations.json");
  const html = list(members.map((member, index) => currentRow(member.name, index, index !== 0)).join(""));
  let requests = 0;
  await updateSupporterAssociations({ projectRoot, fetchTextFn: async () => { requests++; return html; } });
  assert.equal(requests, 1, "plain-text lists should not request removed detail pages");
  const snapshot = JSON.parse(await readFile(outputPath, "utf8"));
  assert.deepEqual(supporterAssociationIssues(snapshot, members), []);
  assert.equal(snapshot.members.member0.donationUrl, "");
  assert.equal(new URL(snapshot.members.member0.sourceUrl).searchParams.get("supNm"), "국회의원가나다후원회");
  assert.equal(snapshot.members.member0.address, "", "do not present removed contact details as freshly checked");
  snapshot.dataAsOf = "2026-11-06";
  const saved = JSON.stringify(snapshot);
  await writeFile(outputPath, saved);

  // A 200 maintenance page must not erase data or advance its date.
  await updateSupporterAssociations({ projectRoot, fetchTextFn: async () => '<html>점검 중</html>' });
  assert.equal(await readFile(outputPath, "utf8"), saved);

  const largerRoster = [...members, ...members.map((member) => ({ ...member, monaCode: `${member.monaCode}-new`, name: `${member.name}나` }))];
  assert.ok(supporterAssociationIssues(snapshot, largerRoster).some((issue) => issue.includes("coverage too low")));

  // Legacy links can survive in the list while their detail page becomes blank.
  const legacyHtml = list(members.map((member, index) => `<tr><td>국회의원</td><td>가상당</td><td><a onclick="pop_intro('${index}')">국회의원${member.name}후원회</a></td><td>서울특별시 종로구</td></tr>`).join(""));
  await updateSupporterAssociations({ projectRoot, fetchTextFn: async (url) => String(url).includes("list.do") ? legacyHtml : "<html></html>" });
  assert.equal(await readFile(outputPath, "utf8"), saved);

  // Network/HTTP failure is recoverable only with a valid previous snapshot.
  globalThis.fetch = async (_url, options) => {
    assert.ok(options.signal, "network requests must have a timeout");
    return { ok: false, status: 503, statusText: "Unavailable" };
  };
  await updateSupporterAssociations({ projectRoot, fetchTextFn: (url) => fetchText(url, 1) });
  assert.equal(await readFile(outputPath, "utf8"), saved);
  await assert.rejects(updateSupporterAssociations({ projectRoot, fetchTextFn: async () => { throw new TypeError("bug"); } }), /bug/);
  assert.equal(await readFile(outputPath, "utf8"), saved);

  const duplicate = structuredClone(snapshot);
  duplicate.members.member2.sourceUrl = duplicate.members.member1.sourceUrl;
  assert.ok(supporterAssociationIssues(duplicate, members).some((issue) => issue.includes("source reused")));
  const wrongIdentity = structuredClone(snapshot);
  wrongIdentity.members.member0.associationName = "국회의원다른사람후원회";
  assert.ok(supporterAssociationIssues(wrongIdentity, members).some((issue) => issue.includes("name mismatch")));
  const sharedSearch = structuredClone(snapshot);
  sharedSearch.members.member1.sourceUrl = sharedSearch.members.member0.sourceUrl;
  assert.ok(supporterAssociationIssues(sharedSearch, members).some((issue) => issue.includes("source reused")));

  await writeFile(outputPath, JSON.stringify({ ...snapshot, members: {} }));
  await assert.rejects(updateSupporterAssociations({ projectRoot, fetchTextFn: async () => "" }), /existing snapshot is invalid/);
  await rm(outputPath);
  await assert.rejects(updateSupporterAssociations({ projectRoot, fetchTextFn: async () => "" }), /ENOENT/);
} finally {
  globalThis.fetch = originalFetch;
  await rm(projectRoot, { recursive: true, force: true });
}
console.log("Supporter association tests passed.");
