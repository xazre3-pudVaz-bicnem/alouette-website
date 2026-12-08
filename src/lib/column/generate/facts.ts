import { store } from '@/data/store';
import {
  setPlans,
  systemNotes,
  options,
  drinks,
  softDrinks,
  drinkNotes,
  foods,
  featuredFoods,
  tequila,
  champagnes,
  champagneSets,
  usageNotes,
} from '@/data/menu';
import { recruit } from '@/data/recruit';
import { accessSteps } from '@/data/access';
import { socialLinks } from '@/config/site';
import { casts } from '@/data/casts';

/**
 * コラムの事実シート（記事に書いてよい alouette の事実は、ここにあるものだけ）。
 * data/ のデータから組み立てる（値の直書きをしない。店舗が値を変えたら、ここも自動で変わる）。
 *
 * 入れないもの（確認できていないもの。CLAUDE.md の「確認できない情報を書かない」）：
 *   store.unverified（座席数・支払い方法・喫煙可否・予約条件・団体・貸切・在籍人数・駐車場）、recruit.unverified（時給の上限・交通費・送迎・
 *   衣装代・ノルマ・罰金・勤務時間帯・体験入店の時給）、キャスト（名前・人柄・出勤。casts.ts は名前の禁止にだけ使う）、
 *   ニュース・イベント（/news は店舗の本物の告知。コラムでは触れない）、旧サイトにない SNS
 * 数字は円・分・時・歳・％などの単位つきで書く（記事の数字の照合は、この文章の中の数字だけを認める。validate.ts）。
 */
export type Fact = { id: string; text: string; source: string };

const yen = (n: number) => `${n.toLocaleString('ja-JP')}円`;
const hhmm = (t: string) => {
  const [h, m] = t.split(':').map(Number);
  return m ? `${h}時${m}分` : `${h}時`;
};
const telHours = store.telHours.split('〜').map((x) => x.trim());
const x = socialLinks.x ? socialLinks.x.replace(/^https?:\/\/x\.com\//, '@') : '';

export const facts: Fact[] = [
  {
    id: 'shop-concept',
    text: `${store.name}（${store.nameJa}）は、神奈川県${store.address.city}南台にある${store.category}。かわいい女の子たちと気軽にお話しできる、日常を忘れるとっておきの夜を過ごせるお店。`,
    source: 'src/data/store.ts・src/data/concept.ts',
  },
  {
    id: 'shop-address',
    text: `住所は${store.address.full}（郵便番号${store.address.postalCode}）。`,
    source: 'src/data/store.ts',
  },
  {
    id: 'shop-access',
    text: `${store.access.station}の${store.access.exit}から徒歩${store.access.walkMinutes}分。`,
    source: 'src/data/store.ts',
  },
  {
    id: 'shop-route',
    text: `駅からの道順：${accessSteps
      .map((s) => `${s.title}（${s.body}）`)
      .join('→')}`,
    source: 'src/data/access.ts',
  },
  {
    id: 'shop-landmark',
    text: '店の目印は、白い看板に「あるえっと」と書かれた入口と、ピンクのネオン。',
    source: 'src/data/access.ts・src/data/concept.ts',
  },
  {
    id: 'shop-hours',
    text: `営業時間は${store.openTime}〜${store.closeTime}（${hhmm(store.openTime)}から${hhmm(store.closeTime)}まで）。定休日は${store.closedDays}。`,
    source: 'src/data/store.ts',
  },
  {
    id: 'shop-tel',
    text: `電話は${store.tel}。電話の受付時間は${telHours[0]}〜${telHours[1]}（${hhmm(telHours[0])}から${hhmm(telHours[1])}まで）で、${store.closedNote}。`,
    source: 'src/data/store.ts',
  },
  {
    id: 'shop-x',
    text: `公式Xは${x}。営業時間外は、公式XのDMからも連絡できる。ご予約・お問い合わせ・求人への応募は、電話と公式XのDMで受け付けていて、入力フォームは無い。`,
    source: 'src/config/site.ts・CLAUDE.md（予約導線）',
  },
  {
    id: 'shop-reservation',
    text: 'ご予約なしでも来店できる。ただし満席の場合は案内できないことがある。席をおさえておきたいときは、電話か公式XのDMで予約する。',
    source: 'src/data/faq.ts',
  },
  {
    id: 'shop-solo',
    text: 'おひとりでの来店も歓迎していて、ひとりで来る人も多い。女の子がお相手するので、初めてでも会話に困らない。',
    source: 'src/data/faq.ts',
  },
  {
    id: 'shop-first',
    text: '初めての人も大歓迎。難しいルールは無く、居酒屋やバーに行く感覚で来店できる。',
    source: 'src/data/faq.ts',
  },
  {
    id: 'shop-dress',
    text: '服装の指定は無い。カジュアルな服装でよく、仕事帰りのスーツでも普段着でもよい。',
    source: 'src/data/faq.ts',
  },
  {
    id: 'shop-women',
    text: `女性だけでも来店できる。セット料金は女性${yen(setPlans[1].price ?? 0)}。友人同士やカップルでの利用も歓迎している。`,
    source: 'src/data/faq.ts・src/data/concept.ts',
  },
  {
    id: 'shop-seats',
    text: '店内にはカウンター席とテーブル席がある。おひとりでも友人とでも、ゆったり過ごせる。カウンター越しに気軽に話せる。',
    source: 'src/data/concept.ts',
  },
  {
    id: 'price-set',
    text: `セット料金は60分で、男性${yen(setPlans[0].price ?? 0)}・女性${yen(setPlans[1].price ?? 0)}（いずれも税込）。この料金でドリンクを楽しめる（飲み放題）。生ビールだけは1杯につきプラス200円。`,
    source: 'src/data/menu.ts',
  },
  {
    id: 'price-system',
    text: `${systemNotes.join('')}延長料金の詳しい金額は、店内またはスタッフに確認する。`,
    source: 'src/data/menu.ts・src/data/faq.ts',
  },
  {
    id: 'price-cast-drink',
    text: `キャストドリンクは${yen(options[0].price ?? 0)}。女の子に1杯ごちそうするドリンクで、必須ではない。希望のときだけ注文する。`,
    source: 'src/data/menu.ts・src/data/faq.ts',
  },
  {
    id: 'price-cheki',
    text: `チェキは1枚${yen(options[1].price ?? 0)}。その場でプリントされるインスタント写真で、女の子と一緒に撮れる。希望のときだけ注文する。`,
    source: 'src/data/menu.ts・src/data/faq.ts',
  },
  {
    id: 'price-extra-note',
    text: 'フード（オムライスなど）、テキーラ、シャンパンはセット料金とは別料金で、希望のときだけ注文する。',
    source: 'src/data/faq.ts',
  },
  {
    id: 'drink-list',
    text: `飲み放題のドリンク（お酒）：${drinks.map((d) => d.name).join('、')}。${drinkNotes.join('')}`,
    source: 'src/data/menu.ts',
  },
  {
    id: 'drink-soft',
    text: `ソフトドリンクも飲み放題の内容に入っている：${softDrinks.map((d) => d.name).join('、')}。お酒が苦手な人は、ソフトドリンクでよい。`,
    source: 'src/data/menu.ts',
  },
  {
    id: 'food-snack',
    text: `おつまみ：${foods
      .filter((f) => f.name !== '持ち込みOK')
      .map((f) => f.name)
      .join('、')}。おつまみの金額はサイトに載せていない。食べ物の持ち込みもできる。`,
    source: 'src/data/menu.ts・src/data/faq.ts',
  },
  {
    id: 'food-featured',
    text: `おすすめフード：${featuredFoods.map((f) => `${f.name}${yen(f.price ?? 0)}`).join('、')}。`,
    source: 'src/data/menu.ts（メニューポスター）',
  },
  {
    id: 'drink-tequila',
    text: `${tequila.name}は1杯、${tequila.prices.map((p) => `${p.name}${yen(p.price ?? 0)}`).join('・')}。`,
    source: 'src/data/menu.ts（メニューポスター）',
  },
  {
    id: 'drink-champagne',
    text: `シャンパン（ボトル）：${champagnes.map((c) => `${c.name}${yen(c.price ?? 0)}`).join('、')}。`,
    source: 'src/data/menu.ts（メニューポスター）',
  },
  {
    id: 'drink-champagne-set',
    text: `ときめきシャンパンセット：${champagneSets
      .map((s) => `${s.name}${yen(s.price)}（${s.items.join('、')}）`)
      .join('、')}。`,
    source: 'src/data/menu.ts（メニューポスター）',
  },
  {
    id: 'rule-age',
    text: '風俗営業法に基づき、18歳未満の人は入店できない。',
    source: 'src/data/menu.ts（usageNotes）',
  },
  {
    id: 'rule-manner',
    text: `${usageNotes[1]}キャストや他のお客様が安心して過ごせるよう、協力をお願いしている。`,
    source: 'src/data/menu.ts・src/data/faq.ts',
  },
  {
    id: 'rule-change',
    text: '料金システムや内容は、予告なく変わることがある。気になることや要望は、スタッフに声をかけてよい。',
    source: 'src/data/menu.ts（usageNotes）',
  },
  {
    id: 'rule-drive',
    text: '車で来た場合は、お酒を飲めない。',
    source: 'src/data/faq.ts',
  },
  {
    id: 'ask-shop',
    text: '支払い方法、喫煙できるかどうか、駐車場があるか、団体や貸切の条件については、サイトに載せていないので、店舗に問い合わせて確かめてもらう（店で決まっているかどうかを、記事では断定しない）。',
    source: 'src/data/faq.ts',
  },
  {
    id: 'recruit-wage',
    text: `キャスト（ホールスタッフ）の求人は、時給${yen(recruit.wage.hourlyFrom)}〜。${recruit.wage.backText.replace('%', '％')}（キャストドリンクやチェキなどのバック）。${recruit.wage.payday}。`,
    source: 'src/data/recruit.ts',
  },
  {
    id: 'recruit-shift',
    text: '自由シフト制で、週1日からOK。学校や仕事、Wワークの予定に合わせて働ける。終電で上がることも、遅めの時間から入ることもできる。',
    source: 'src/data/recruit.ts',
  },
  {
    id: 'recruit-requirements',
    text: `応募資格：${recruit.requirements.join('、')}。履歴書は不要で、手ぶらでよい。`,
    source: 'src/data/recruit.ts',
  },
  {
    id: 'recruit-duties',
    text: `仕事内容：${recruit.duties.map((d) => `${d.title}（${d.body}）`).join('、')}`,
    source: 'src/data/recruit.ts',
  },
  {
    id: 'recruit-costume',
    text: recruit.costumeNote,
    source: 'src/data/recruit.ts',
  },
  {
    id: 'recruit-flow',
    text: `応募の流れ：${recruit.applyFlow.map((f, i) => `${i + 1}．${f.title}（${f.body}）`).join(' ')}`,
    source: 'src/data/recruit.ts',
  },
  {
    id: 'recruit-trial',
    text: `${recruit.trial.title}。${recruit.trial.body}`,
    source: 'src/data/recruit.ts',
  },
  {
    id: 'recruit-ask',
    text: '交通費、送迎、ノルマ、体験入店の時給など、サイトに載せていない条件は、応募の前に電話か公式XのDMで店舗に確かめてもらう（記事では「ある」「ない」を断定しない）。',
    source: 'src/data/recruit.ts（unverified）',
  },
];

export const factsById: Readonly<Record<string, Fact>> = Object.fromEntries(facts.map((f) => [f.id, f]));

/** 全文（プロンプトに入れる形） */
export function factSheet(): string {
  return facts.map((f) => `- [${f.id}] ${f.text}`).join('\n');
}

/** キャストの名前（記事・題材に書かせない。名前＋「ちゃん」「さん」で判定する） */
export const castNames: string[] = casts.flatMap((c) => [c.name, c.nickname.replace(/ちゃん$/, '')]).filter(Boolean);
