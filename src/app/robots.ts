import type { MetadataRoute } from "next";
import { CANONICAL_HOST } from "@/lib/hosts";

// Search engines read everything public; private areas and the API stay out.
// And the links' prefetches (?_rsc=…, 2026-10-29): when Google renders a page, every link on it
// fetched its next page's data in the background — 52% of Googlebot's visits went to these
// («other file type» in the crawl stats, HTML only 13%), each one waking the server and the
// database. A page renders whole without them; the pages themselves stay open.
export default function robots(): MetadataRoute.Robots {
  return {
    rules: [
      { userAgent: "*", allow: "/", disallow: ["/api/", "/admin", "/inbox", "/new", "/account", "/auth/", "/*?_rsc=", "/*&_rsc=", "/card/new", "/en/card/new"] },
      // (3/12) «💌 اعملها بطاقة» is a tool, not a page (noindex): Meta's indexer (meta-webindexer)
      // opened it for every picture, 1,040 times a day, and called the API behind it — robots'
      // «/api/» notwithstanding.
      // Meta's crawler for training its AI (2026-11-18): 30K of 152K requests a week, no visitor in
      // return. Only it — facebookexternalhit (the picture when a link is shared on Facebook or
      // WhatsApp) and Meta-ExternalFetcher (a person's own request) are other names and stay open.
      { userAgent: "meta-externalagent", disallow: "/" },
      // SEO tools' crawlers (2026-12-21, his «آه جهزهم» on costs): thousands of asks a week, for
      // reports sold to others, and never a visitor. By name only — no search engine, no link
      // preview and no AI answer is among them.
      { userAgent: ["SERankingBacklinksBot", "AhrefsBot", "SemrushBot", "MJ12bot"], disallow: "/" },
      // Kakao's crawler for its Korean search (2026-12-24, his «آه، جهّزه»): 3,508 of ~20K server
      // calls in a day, the most of any bot, for readers who don't read Arabic. KakaoTalk's link
      // preview has another name (kakaotalk-scrap) and stays open.
      { userAgent: "KakaoBot", disallow: "/" },
    ],
    // The Arabic map, and the English one apart (2026-11-20).
    sitemap: [`https://${CANONICAL_HOST}/sitemap.xml`, `https://${CANONICAL_HOST}/sitemap-en.xml`],
    host: CANONICAL_HOST,
  };
}
