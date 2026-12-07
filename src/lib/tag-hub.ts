import { normalizeTag } from "@/lib/hashtags";

// The #hashtag pages tried first as «collection pages» (his OK, 2026-11-04): a heading in the words
// people search, a short line made of the page's own numbers, and the nearby topics. Chosen from
// Search Console (28 days to 2/11, web + images): the ten with the most impressions, and the
// fewest clicks (صور_قهوة_حقيقية: 582 web + 966 image impressions, one click). The other tag pages
// stay as they were, to compare against, before this reaches them all.
export const HUB_TAGS = new Set(
  [
    "صور_قهوة_حقيقية",
    "صور_قهوة_الصباح_حقيقية",
    "قهوة",
    "قهوة_المساء",
    "قهوة_الصباح",
    "روقان",
    "حلويات",
    // (2026-11-22) the page #حلويات names as its original (tag-twins: the twin that says «صور …
    // حقيقية» wins), so Google was sent to the old layout — found on a visitor's-eye tour. Like
    // قهوة → صور_قهوة_حقيقية, both twins are hubs now.
    "صور_حلويات_حقيقية",
    "حلويات_منزلية",
    "صور_نباتات_خضراء",
    "صور_زرع",
    // (2026-11-25, phase 2, his OK) The next 15 by impressions in Search Console (28 days to 24/11,
    // web + images), the hubs' twins left out. Phase 1 is proven: ×6 web impressions and 11 of 34
    // web clicks from 10 pages.
    "كوب_قهوة",
    "ركوة_قهوة",
    "صور_قهوه_في_البيت",
    "غيوم_بيضاء",
    "ليل",
    "صوف",
    "فنجان_قهوة_بالبيت",
    "صور_ازهار_جميلة",
    "قطط",
    "صور_مزرعة_حقيقية",
    "شرفة",
    "قهوة_سوداء",
    "شفق",
    "صور_فنجان_قهوة_حقيقي",
    "حديقة_منزلية",
  ].map(normalizeTag),
);

// The number first in the title, «36 صورة قهوة سوداء حقيقية كأنها لك من الناس» (phase 2's test, his
// idea 2026-11-25): read 4/12, the 7 number-first pages went 109 → 398 impressions (×3.7) while the
// 8 that kept «صور … كأنها لك — 36 صورة من الناس» grew 22% and other tags 25%. Now every collection
// page (his OK 4/12), but 4 of those 8 keep the old title, to go on comparing against.
const OLD_TITLE = new Set(["كوب_قهوة", "غيوم_بيضاء", "ليل", "قطط"].map(normalizeTag));
export const numberFirst = (tag: string) => HUB_TAGS.has(normalizeTag(tag)) && !OLD_TITLE.has(normalizeTag(tag));

// «📲 اعملها حالة» first in the search description (his OK 2026-12-07, «آه، جهّزها»): people see
// us (web impressions ×2 in two weeks) but hardly click — 20 a week — because Google hands them
// the picture itself. A ready 9:16 status with their own words is what Google can't give, and from
// 7/12 the button is on every public photo. Half the collection pages lead with it; the other half
// keep «… كأنها لك، وتنزيلها مجاني للحالة والستوري.» to compare. Twins stay in the same half
// (قهوة → صور_قهوة_حقيقية; both حلويات pages are in the other half). Read ~21/12 and ~4/1: web
// impressions, clicks, CTR per half (GSC, page contains /tag/).
const STATUS_FIRST = new Set(
  [
    "صور_قهوة_حقيقية",
    "قهوة",
    "قهوة_المساء",
    "روقان",
    "صور_نباتات_خضراء",
    "كوب_قهوة",
    "صور_قهوه_في_البيت",
    "ليل",
    "فنجان_قهوة_بالبيت",
    "قطط",
    "شرفة",
    "شفق",
    "حديقة_منزلية",
  ].map(normalizeTag),
);
export const statusFirst = (tag: string) => HUB_TAGS.has(normalizeTag(tag)) && STATUS_FIRST.has(normalizeTag(tag));

export const isHubTag = (tag: string) => HUB_TAGS.has(normalizeTag(tag));
