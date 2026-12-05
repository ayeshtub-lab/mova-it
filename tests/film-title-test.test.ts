// Unit test for the film-title test (src/server/montage/parts.ts, 6/12): a video's words never
// start with the photo titles' «صور», the split is fixed per moment, and the subjects are distinct.
// Run: npx tsx tests/film-title-test.test.ts — no database.
import assert from "node:assert/strict";
import { filmTitleTest, partSubjects, videoWords } from "../src/server/montage/parts";

assert.equal(videoWords("صور نباتات خضراء وأشجار في حديقة عامة"), "نباتات خضراء وأشجار في حديقة عامة");
assert.equal(videoWords("صورة قمر هلال في سماء الليل"), "قمر هلال في سماء الليل");
assert.equal(videoWords("زفة العريس على الأكتاف"), "زفة العريس على الأكتاف", "a video title without «صور» stays");
console.log("PASS «صور» dropped from a video's words, nothing else");

const ids = Array.from({ length: 200 }, (_, i) => `cm${i.toString(36).padStart(6, "0")}moment`);
assert.equal(filmTitleTest(ids[0]), filmTitleTest(ids[0]), "the same moment is always on the same side");
const inTest = ids.filter(filmTitleTest).length;
assert.ok(inTest > 60 && inTest < 140, `about half (${inTest}/200)`);
console.log("PASS the split is fixed per moment and about half");

const titled = new Map([["a", "صور فنجان قهوة"], ["b", "صور فنجان قهوة"], ["c", "صور كعك بالسمسم"], ["d", "صور ورد"], ["e", "صور غيوم"]]);
assert.deepEqual(partSubjects(["a", "b", "x", "c", "d", "e"], titled), ["فنجان قهوة", "كعك بالسمسم", "ورد"]);
console.log("PASS a part's subjects: distinct, in order, three at most");
