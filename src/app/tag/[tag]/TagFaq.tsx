import Link from "next/link";
import { JsonLd } from "@/app/JsonLd";

// «❓ أسئلة بتتكرر» on a collection page (src/lib/tag-hub.ts), his OK 2026-11-30 («موافق 3»): the
// answers to what people who search «صور قهوة كأنها لك» want to know — are they real, how to
// download, may I put it on my status, what «كأنها لك» means — in the page's own words and numbers.
// Real text for search engines to read (the page was pictures and two lines), and the same as
// FAQPage data. Every answer is true of the site as it is: the download button and its mark
// (src/app/SaveFile.tsx), the terms (/terms), the check every picture passes.

export type FaqItem = { q: string; a: string; link?: { href: string; text: string } };

export function tagFaq(o: { bare: string; shots: string; people: string; video: { href: string; label: string } | null }): FaqItem[] {
  return [
    {
      q: `هل صور ${o.bare} هاي حقيقية؟`,
      a: `إيه. الـ${o.shots} صوّرها ${o.people} بجوالاتهم ونزّلوها على زاومو بأنفسهم، مش ذكاء اصطناعي ومش منقولة من النت. كل صورة بتنفحص قبل ما تنعرض، وعليها اسم اللي صوّرها.`,
    },
    {
      q: `كيف بنزّل صورة ${o.bare}؟`,
      a: "افتح الصورة اللي بتعجبك واكبس «⬇️ نزّل الصورة». التنزيل مجاني، وما بدك تسجّل.",
    },
    {
      q: "بقدر أحطها حالة واتساب أو ستوري؟",
      a: "إيه، مسموح للاستعمال الشخصي: حالة، ستوري، أو مونتاج إلك. النسخة اللي بتنزل عليها علامة زاومو صغيرة واسم اللي صوّرها.",
      link: { href: "/terms", text: "الشروط" },
    },
    {
      q: "شو يعني «كأنها لك»؟",
      a: "صور عادية من بيوت الناس وحياتهم اليومية، مش صور استوديو ولا صور مصممة. فلما تحطها حالة بتبين طبيعية، كأنك إنت اللي صوّرتها.",
    },
    ...(o.video
      ? [{ q: `في فيديوهات ${o.bare} كمان؟`, a: "إيه، في فيديوهات قصيرة حقيقية بنفس الموضوع، كل واحد بصفحته:", link: { href: o.video.href, text: o.video.label } }]
      : []),
    {
      q: `بقدر أضيف صور ${o.bare} من عندي؟`,
      a: "أكيد. سجّل بحساب Google وضيف صورك. إذا كانت للكل وعن نفس الموضوع، ممكن تطلع بهالصفحة باسمك.",
    },
  ];
}

export function TagFaq({ items }: { items: FaqItem[] }) {
  return (
    <section aria-labelledby="faq" className="flex flex-col gap-3 rounded-3xl bg-surface p-4">
      <JsonLd data={{ "@context": "https://schema.org", "@type": "FAQPage", mainEntity: items.map((f) => ({ "@type": "Question", name: f.q, acceptedAnswer: { "@type": "Answer", text: f.link ? `${f.a} ${f.link.text}` : f.a } })) }} />
      <h2 id="faq" className="text-lg font-extrabold">
        ❓ أسئلة بتتكرر
      </h2>
      {items.map((f) => (
        <div key={f.q} className="flex flex-col gap-0.5">
          <h3 className="font-bold">{f.q}</h3>
          <p className="text-sm leading-relaxed text-muted">
            {f.a}
            {f.link && (
              <>
                {" "}
                <Link href={f.link.href} prefetch={false} className="font-bold text-secondary underline-offset-4 hover:underline">
                  {f.link.text}
                </Link>
              </>
            )}
          </p>
        </div>
      ))}
    </section>
  );
}
