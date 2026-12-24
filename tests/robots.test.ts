// robots.txt: only the crawlers named (Meta's AI trainer, the SEO tools) are kept out; every search
// engine and link preview stays welcome (his rule, 3/12). Run: npx tsx tests/robots.test.ts
import assert from "node:assert/strict";
import robots from "../src/app/robots";

const rules = [robots().rules].flat();
const agents = (r: (typeof rules)[number]) => [r.userAgent ?? "*"].flat();
const out = rules.filter((r) => [r.disallow ?? []].flat().includes("/")).flatMap(agents);
assert.deepEqual(out, ["meta-externalagent", "SERankingBacklinksBot", "AhrefsBot", "SemrushBot", "MJ12bot", "KakaoBot"]);
for (const bot of ["Googlebot", "Googlebot-Image", "Bingbot", "YandexBot", "DuckDuckBot", "Applebot", "facebookexternalhit", "WhatsApp", "Twitterbot", "OAI-SearchBot", "GPTBot", "kakaotalk-scrap"])
  assert.ok(!out.some((a) => bot.toLowerCase().includes(a.toLowerCase()) || a === "*"), bot);
assert.equal(rules.find((r) => agents(r).includes("*"))?.allow, "/");
console.log("PASS robots");
