/**
 * コラム（/column/）の分類。自動投稿の題材の分類にも使う（src/lib/column/generate）。
 * 画像は、サイトにすでにあるイメージイラスト（public/images/visual/）を分類ごとに1枚ずつ。
 * 実店舗の写真とは説明しない（ギャラリーでは「イメージ」バッジを付けている）。
 */
export const columnCategories = {
  'first-visit': {
    label: '初めての方へ',
    description: 'コンカフェが初めての方の、入店前の疑問と、はじめの過ごし方。',
    image: '/images/visual/welcome.jpg',
    related: [
      { href: '/first-guide/', label: '初めての方へ' },
      { href: '/faq/', label: 'よくある質問' },
    ],
  },
  price: {
    label: '料金・システム',
    description: 'セット料金や自動延長、会計の仕組みなど、お金まわりの基本。',
    image: '/images/visual/counter-day.jpg',
    related: [
      { href: '/menu/', label: '料金・メニュー' },
      { href: '/first-guide/', label: '初めての方へ' },
    ],
  },
  enjoy: {
    label: '楽しみ方・マナー',
    description: '気持ちよく過ごすための心がけと、ひとりでも友人とも楽しむコツ。',
    image: '/images/visual/duo.jpg',
    related: [
      { href: '/first-guide/', label: '初めての方へ' },
      { href: '/faq/', label: 'よくある質問' },
    ],
  },
  drink: {
    label: 'お酒・ドリンク',
    description: 'お酒が強い人も苦手な人も。ドリンクの選び方と、ほどよい飲み方。',
    image: '/images/visual/bar-drink.jpg',
    related: [{ href: '/menu/', label: '料金・メニュー' }],
  },
  access: {
    label: '行き方・過ごし方',
    description: '小田急相模原駅からの道順と、仕事帰りの寄り道の考え方。',
    image: '/images/visual/night-window.jpg',
    related: [
      { href: '/shop/', label: 'アクセス・店舗情報' },
      { href: '/contact/', label: '予約・お問い合わせ' },
    ],
  },
  work: {
    label: 'はたらく前に',
    description: 'コンカフェのお仕事に興味がある方の、応募前の疑問。',
    image: '/images/visual/interior-cafe.jpg',
    related: [
      { href: '/recruit/', label: '求人情報' },
      { href: '/contact/', label: '予約・お問い合わせ' },
    ],
  },
} as const;

export type ColumnCategory = keyof typeof columnCategories;

export const columnCategorySlugs = Object.keys(columnCategories) as ColumnCategory[];

export const isColumnCategory = (v: unknown): v is ColumnCategory =>
  typeof v === 'string' && Object.hasOwn(columnCategories, v);

/** 記事ページ・一覧に出す、サイトの本文のリンク先（記事の本文に書かれたページ名を、自動でリンクにする） */
export const columnLinkTargets: { word: string; href: string }[] = [
  { word: '料金・メニュー', href: '/menu/' },
  { word: '初めての方へ', href: '/first-guide/' },
  { word: 'アクセス・店舗情報', href: '/shop/' },
  { word: 'よくある質問', href: '/faq/' },
  { word: '求人情報', href: '/recruit/' },
  { word: '予約・お問い合わせ', href: '/contact/' },
];

/** コラムの本文が行ってよい、サイト内のパス（内部リンクの検査用） */
export const columnLinkPaths = ['/menu/', '/first-guide/', '/shop/', '/faq/', '/recruit/', '/contact/', '/concept/', '/gallery/'];
