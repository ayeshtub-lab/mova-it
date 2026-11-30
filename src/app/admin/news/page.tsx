// «📣 أخبار زاومو» (admins only): each piece of news (src/lib/news.ts) — tell it to the members it
// hasn't reached yet, or ring the phones of those it has. Run HERE, on the site: the push keys live
// only in production, so news told from a script reached «الوارد» but never rang (found 30/11).
import Link from "next/link";
import { notFound } from "next/navigation";
import { revalidatePath } from "next/cache";
import { SiteHeader } from "@/app/SiteHeader";
import { getDictionary, getLocale } from "@/i18n/server";
import { getCurrentUser } from "@/lib/session";
import { newsCounts, ringNews, tellNews } from "@/server/news";

export const metadata = { title: "زاومو · الأخبار", robots: { index: false } };

async function act(formData: FormData) {
  "use server";
  const user = await getCurrentUser();
  if (!user?.isAdmin) notFound();
  const n = Number(formData.get("n"));
  // (A ring needs its box ticked: every member's phone rings — never by a slip of the finger.)
  if (!Number.isInteger(n) || n < 1 || formData.get("sure") !== "on") return;
  if (formData.get("action") === "tell") console.info("news tell", n, await tellNews(n));
  else if (formData.get("action") === "ring") await ringNews(n);
  revalidatePath("/admin/news");
}

export default async function AdminNewsPage() {
  const user = await getCurrentUser();
  if (!user?.isAdmin) notFound();
  const locale = await getLocale();
  const dict = await getDictionary(locale);
  const texts = dict.inbox.news as Record<string, string>;
  const numbers = Object.keys(texts).map(Number).filter((n) => n > 0).sort((a, b) => b - a);
  const counts = await newsCounts(numbers);

  return (
    <div className="flex flex-1 flex-col px-4 sm:px-8">
      <SiteHeader locale={locale} dict={dict} />
      <main dir="rtl" className="mx-auto flex w-full max-w-3xl flex-col gap-4 pb-16">
        <Link href="/admin" className="text-sm font-bold text-secondary">
          ← الإشراف
        </Link>
        <h1 className="text-2xl font-extrabold">📣 أخبار زاومو</h1>
        <p className="text-sm text-muted">كل خبر بيوصل لكل عضو مرة وحدة، بالوارد وعلى الجوال. «🔔 رنّ» بيرنّ على جوالات اللي وصلهم الخبر هلأ.</p>
        {counts.map((c) => (
          <section key={c.n} className="flex flex-col gap-3 rounded-3xl border border-line p-4">
            <h2 className="font-extrabold">الخبر {c.n}</h2>
            <p className="text-sm leading-relaxed">{texts[String(c.n)]}</p>
            <p className="text-sm text-muted">
              وصل لـ{c.told} عضو، منهم {c.phones} مفعّلين إشعارات الجوال.
            </p>
            <form action={act} className="flex flex-wrap items-center gap-2">
              <input type="hidden" name="n" value={c.n} />
              <label className="flex items-center gap-1 text-sm">
                <input type="checkbox" name="sure" /> أكيد
              </label>
              <button name="action" value="tell" className="min-h-11 rounded-full bg-surface px-4 text-sm font-bold">
                📣 ابعت للي ما وصلهم
              </button>
              <button name="action" value="ring" className="min-h-11 rounded-full bg-accent px-4 text-sm font-bold text-white">
                🔔 رنّ على الجوالات ({c.phones})
              </button>
            </form>
          </section>
        ))}
      </main>
    </div>
  );
}
