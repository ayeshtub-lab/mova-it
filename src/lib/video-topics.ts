// «🎬 فيديوهات زاومو» by topic (his call, 2026-11-29: the videos on pages of their own, not mixed
// with the moments): a video belongs to a topic when one of its WORDS is in the topic's list — whole
// words only, never part of a word (the film sounds' lesson, 28/11: «مشوي» holds «شوي»).

// (2026-12-03, his «ترجمها») nameEn: the topic on its English page (/en/videos/SLUG — the address
// stays the Arabic one, tied to it by hreflang); a video is still sorted by its Arabic words.
export type VideoTopic = { slug: string; name: string; nameEn: string; emoji: string; words: string[] };

export const VIDEO_TOPICS: VideoTopic[] = [
  { slug: "قهوة", name: "قهوة", nameEn: "Coffee", emoji: "☕", words: ["قهوه", "قهوتي", "فنجان", "فناجين", "ركوه", "كوفي", "اسبريسو", "كابتشينو", "لاتيه", "دله"] },
  { slug: "شاي", name: "شاي ومتة", nameEn: "Tea and Mate", emoji: "🫖", words: ["شاي", "ابريق", "مرميه", "مته", "متة"] },
  { slug: "مطر-وشتاء", name: "مطر وشتاء", nameEn: "Rain and Winter", emoji: "🌧️", words: ["مطر", "امطار", "مبلله", "شتا", "شتاء", "شتوي", "شتويه", "ثلوج", "ضباب", "عاصفه", "مدفاه", "حطب"] },
  { slug: "سماء-وغيوم", name: "سماء وغيوم", nameEn: "Sky and Clouds", emoji: "☁️", words: ["سما", "سماء", "غيم", "غيوم", "غيمه", "سحب", "سحاب", "سحابه"] },
  { slug: "غروب-وشروق", name: "غروب وشروق", nameEn: "Sunset and Sunrise", emoji: "🌅", words: ["غروب", "شروق", "مغيب"] },
  { slug: "قمر-وليل", name: "قمر وليل", nameEn: "Moon and Night", emoji: "🌙", words: ["قمر", "هلال", "ليل", "ليله", "ليلا", "ليليه", "نجوم", "نجمه"] },
  { slug: "ورد-وزهور", name: "ورد وزهور", nameEn: "Roses and Flowers", emoji: "🌹", words: ["ورد", "ورده", "ورود", "جوري", "زهر", "زهره", "زهور", "ازهار", "ياسمين"] },
  { slug: "أكل-وحلويات", name: "أكل وحلويات", nameEn: "Food and Sweets", emoji: "🍲", words: ["اكل", "اكله", "اكلات", "طبخ", "طبخه", "سفره", "حلويات", "حلوى", "كيك", "كيكه", "معمول", "كنافه", "فطور", "عشا", "مقلوبه", "منسف", "مسخن", "خبز", "طابون", "مطبخ", "ضيافه", "بسكويت"] },
  { slug: "بحر", name: "بحر", nameEn: "Sea", emoji: "🌊", words: ["بحر", "شاطئ", "شط", "موج", "امواج"] },
  { slug: "طبيعة-وزرع", name: "طبيعة وزرع", nameEn: "Nature and Plants", emoji: "🌿", words: ["شجر", "شجره", "اشجار", "زيتون", "جبل", "جبال", "طبيعه", "مزرعه", "مزرعتي", "زرع", "نبات", "نباتات", "خضار", "خضراوات", "حقل", "وادي", "حديقه", "طماطم", "خيار", "يقطين", "ثمار", "ثمره"] },
  { slug: "حيوانات", name: "حيوانات", nameEn: "Animals", emoji: "🐾", words: ["قط", "قطه", "قطط", "بسه", "حيوان", "حيوانات", "عصفور", "عصافير", "طير", "طيور", "حمام", "خيل", "حصان", "خروف", "غنم", "اغنام", "قطيع", "ماعز", "ارنب", "ارانب", "فئران", "سلحفاه", "بط", "افعي"] },
];

// A topic page needs a few videos, or it is a thin page (Google trusts a young site with few).
export const VIDEO_TOPIC_MIN = 4;

const norm = (w: string) =>
  w
    .replace(/[ً-ْـ]/g, "") // tashkeel, tatweel
    .replace(/[أإآ]/g, "ا")
    .replace(/ة/g, "ه")
    .replace(/ى/g, "ي");

// The forms a word may have taken: as written, without «ال» (and «وال/بال/فال/كال/لل»), and
// without one leading «و/ب/ف/ل» before that.
function forms(raw: string) {
  const w = norm(raw);
  const out = new Set([w]);
  const bare = w.replace(/^(وال|بال|فال|كال|ال|لل)/, "");
  out.add(bare);
  if (/^[وبفل]/.test(w)) out.add(w.slice(1).replace(/^(بال|كال|لل|ال)/, ""));
  return out;
}

const SETS = VIDEO_TOPICS.map((t) => ({ slug: t.slug, words: new Set(t.words.map(norm)) }));

export function topicsOf(text: string) {
  const words = text.split(/[^\p{L}]+/u).filter((w) => w.length > 1);
  const found = new Set<string>();
  for (const w of words) for (const f of forms(w)) for (const s of SETS) if (s.words.has(f)) found.add(s.slug);
  return VIDEO_TOPICS.filter((t) => found.has(t.slug)).map((t) => t.slug);
}

export const videoTopic = (slug: string) => VIDEO_TOPICS.find((t) => t.slug === slug) ?? null;
export const videoTopicPath = (slug: string) => `/videos/${encodeURIComponent(slug)}`;
