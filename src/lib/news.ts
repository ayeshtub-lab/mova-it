// 🆕 «جديد بزاومو» (his 27/11: «خليهم يطلعوا على كل جديد»): each piece of news has a number (the
// notice's `count`), its words in the dictionaries (inbox.news / push.news), and where it opens here.
// Told once per member, in «الوارد» and on the phone; never a banner (his 18/11 rule).
//   1 — «🎤 احكيها بصوتك» (27/11): opens the member's own profile, where their photos are.
export const NEWS_VOICE_STORY = 1;
//   2 — «✨ حالة بكبسة» + «💎 روائع» in the sound library (28/11): opens the member's own profile.
export const NEWS_REEL_RAWAEI = 2;
//   3 — «🌧️ الشتوية جاية» (his 30/11: rain forecast for Wed 2/12): opens «ضيف صورك» (/add).
export const NEWS_RAIN_WEDNESDAY = 3;
//   4 — «🌧️ يوم الحصاد الشتوي» (his 2/12): 4 public photos from the 4 winter angles (rain on the window,
//   wood stove, winter dish, hot drink) = 30 extra points, up to 90, for Wed 2/12 only — paid on 3/12 by a
//   one-off script. Opens «ضيف صورك» (/add).
export const NEWS_WINTER_HARVEST = 4;
//   5 — «🔔 فعّلت الإشعارات؟» (his 2/12): ONLY to members with no phone or browser on for notifications,
//   so they hear when someone likes or comments on their photos. Opens «الوارد», where the switch is.
export const NEWS_PUSH_ON = 5;

export function newsHref(n: number, userId: string) {
  switch (n) {
    case NEWS_VOICE_STORY:
    case NEWS_REEL_RAWAEI:
      return `/u/${userId}`;
    case NEWS_RAIN_WEDNESDAY:
    case NEWS_WINTER_HARVEST:
      return "/add";
    case NEWS_PUSH_ON:
      return "/inbox";
    default:
      return "/";
  }
}
