// «🎬 فيديوهات زاومو» topics (src/lib/video-topics.ts): whole words only, with «ال/و/ب».
// Run: npx tsx --test tests/video-topics.test.ts
import assert from "node:assert/strict";
import { test } from "node:test";
import { topicsOf } from "../src/lib/video-topics";

test("a video's words put it in its topics", () => {
  assert.deepEqual(topicsOf("سكب القهوة الساخنة في فنجان زجاجي"), ["قهوة"]);
  assert.deepEqual(topicsOf("قطرات المطر على النافذة"), ["مطر-وشتاء"]);
  assert.deepEqual(topicsOf("مشهد غروب الشمس خلف التلال"), ["غروب-وشروق"]);
  assert.deepEqual(topicsOf("وردة صفراء متفتحة"), ["ورد-وزهور"]);
  assert.deepEqual(topicsOf("صور حلويات حقيقية كيكة بيتية"), ["أكل-وحلويات"]);
  assert.deepEqual(topicsOf("قطة ترضع صغارها"), ["حيوانات"]);
  assert.deepEqual(topicsOf("غيوم بيضاء وسماء زرقاء"), ["سماء-وغيوم"]);
  assert.ok(topicsOf("ورد وزرع من حولي").includes("ورد-وزهور"));
  assert.ok(topicsOf("وبالقهوة نبدأ").includes("قهوة"), "«و» + «بال» before the word");
});

test("never part of a word", () => {
  assert.deepEqual(topicsOf("دجاج مشوي على الفحم"), [], "«مشوي» is not «شوي», chicken on a grill is not an animal video");
  assert.deepEqual(topicsOf("أشعة الشمس على الطاولة"), [], "sunshine is not a sunset");
  assert.deepEqual(topicsOf("كوب قهوة مثلجة مع مكعبات الثلج"), ["قهوة"], "ice in coffee is not winter");
  assert.deepEqual(topicsOf("زجاجات عطور ومستحضرات"), []);
});
