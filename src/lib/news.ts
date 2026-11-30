// 🆕 «جديد بزاومو» (his 27/11: «خليهم يطلعوا على كل جديد»): each piece of news has a number (the
// notice's `count`), its words in the dictionaries (inbox.news / push.news), and where it opens here.
// Told once per member, in «الوارد» and on the phone; never a banner (his 18/11 rule).
//   1 — «🎤 احكيها بصوتك» (27/11): opens the member's own profile, where their photos are.
export const NEWS_VOICE_STORY = 1;
//   2 — «✨ حالة بكبسة» + «💎 روائع» in the sound library (28/11): opens the member's own profile.
export const NEWS_REEL_RAWAEI = 2;
//   3 — «🌧️ الشتوية جاية» (his 30/11: rain forecast for Wed 2/12): opens «ضيف صورك» (/add).
export const NEWS_RAIN_WEDNESDAY = 3;

export function newsHref(n: number, userId: string) {
  switch (n) {
    case NEWS_VOICE_STORY:
    case NEWS_REEL_RAWAEI:
      return `/u/${userId}`;
    case NEWS_RAIN_WEDNESDAY:
      return "/add";
    default:
      return "/";
  }
}
