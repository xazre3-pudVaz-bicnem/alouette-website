# alouette 公式サイト — 作業ルール

相模原市南区南台のコンセプトカフェ＆バー「alouette（あるえっと）」の公式サイト。
ルートの `c:/projects/CLAUDE.md`（Elite Web Agency Master System）に加えて、
このプロジェクトでは以下を必ず守ること。

## 掲載内容の絶対ルール

- **料金を勝手に作らない・変えない。** セット料金（男性3,000円／女性2,500円・60分・税込）、
  キャストドリンク1,000円、チェキ1,000円、生ビール+200円 が現行サイトの料金。
  2026年9月に店舗から届いたメニューポスター（`public/images/menu/`）の料金も掲載している：
  オムライス1,200円／ピザ1,200円／たこ焼き880円／テキーラ お客様1,000円・キャスト1,200円／
  シャンパン（カフェ・ド・パリ8,800円〜モエシャンドン20,000円、ノンアル8,000円・2026年11月改定）／
  シャンパンセット A18,000円・B12,000円。**ポスターにない金額は付けない**（おつまみ類は金額なし）。
  イベントの料金は、店舗から届いたポスター・告知の金額だけを記事に書く（例：ゆいちゃん誕生祭 12,000円）。
  ポスターに無い情報（開始時刻・税込/税別・予約締切など）は書かず「店舗へお問い合わせください」とする。
- **求人条件を変えない。** 時給1,300円〜／各種バック20%〜／日払いOK（上限あり）／
  週1日〜の自由シフト制／18歳以上（高校生不可）／履歴書不要。
- **確認できない情報を書かない。** 座席数・支払い方法・喫煙可否・延長料金・予約条件・
  団体/貸切条件・在籍人数・交通費・送迎・ノルマなどは現行サイトに記載がない。
  断定せず「店舗へお問い合わせください」とし、`unverified` に空欄で用意する。
- **架空の口コミ・評価を作らない。** 構造化データにも `aggregateRating` を入れない。
- **AI生成の人物画像を実在キャストとして掲載しない。** 旧サイトの `img01/img02/img09` は
  AI生成とみられるため移行していない。現在のキャスト写真はすべて店舗から提供された実写。
- **キャッチコピー・本人からのメッセージを創作しない。** 本人が書いた文章だけを載せる。
  未入稿なら空欄のままにする（空欄の項目は画面に出ない）。
- **退店したキャストは即座に削除する。** `casts.ts` の項目と `public/images/cast/` の写真の両方。
- **コンカフェをキャバクラ・ガールズバーと断定する表現を使わない。**
  「コンセプトカフェ＆バー」と表記する。
- 確認できない SNS リンクを入れない（`socialLinks` が空ならボタンごと非表示になる）。
  店舗Instagramは旧アカウントがBANされたため空欄、Xは `@alouette0405`（2026年8月時点）。

## データの置き場所

コンポーネントに値を直書きしないこと。すべて以下から読む。

| 内容 | ファイル |
| --- | --- |
| ドメイン・SNS・ナビ | `src/config/site.ts` |
| 店舗情報（NAP・営業時間） | `src/data/store.ts` |
| 料金・メニュー | `src/data/menu.ts` |
| キャスト | `src/data/casts.ts` |
| 求人 | `src/data/recruit.ts` |
| FAQ | `src/data/faq.ts` |
| ギャラリー | `src/data/gallery.ts` |
| 道順 | `src/data/access.ts` |
| コンセプト文 | `src/data/concept.ts` |
| ニュース記事 | `src/content/news/*.md` |

住所・電話番号は `store.ts` の1か所だけを変更すれば全ページに反映される（NAP統一）。

## 予約導線

**入力フォームは作らない。** ご予約・お問い合わせ・求人応募はすべて
**電話（`store.tel`）と公式XのDM（`socialLinks.x`）**に集約する。
ボタンは `components/common/ReserveActions.tsx` の1か所で管理する。
出勤情報（スケジュール）機能も持たない。

## URL

`/menu/` `/recruit/` `/shop/` `/contact/` は旧WordPressから引き継ぐURL。**変更しない。**
`trailingSlash: true`。URLを変える場合は `next.config.ts` の `redirects()` に301を追加する。

## SEO

- 対策キーワードは「相模原 コンカフェ」。関連: 小田急相模原 コンカフェ／相模原市 コンカフェ／
  相模原 コンカフェ 求人 など。**不自然に連呼しない。**
- 各ページに固有の title / description（90〜130文字）/ canonical / OGP を `buildMetadata()` で設定する。
- H1 はページに1つだけ。キーワードは自然な文中に置く。
- 構造化データは `src/lib/jsonld.ts` から生成する。ページに表示していない内容は出力しない。
- **FAQPage の構造化データは `/faq/` と `/recruit/` だけ。** 同じQ&Aを複数ページでマークアップしない
  （Google のガイドライン）。他ページでFAQを表示するのは構わないが、JSON-LD は付けない。
- 最寄り駅の徒歩分数は**「徒歩4分」に統一**（旧サイトは4分と5分が混在していた）。

## デザイン

- メインはピンク。ただし安っぽくしない。`globals.css` の `@theme` にある
  ink / bordeaux / rose / petal / blush / shell / ivory / champagne を使う。
- 同じ角丸カードの連続、意味のないグラデーション、全セクションのピンクグラデーションは禁止。
  セクションごとに背景（ivory / shell / bordeaux / ink）とレイアウトを変える。
- アニメーションは控えめに。`Reveal`（IntersectionObserver）、`ken-burns`、`twinkle`、`rise-in` のみ。
  外部アニメーションライブラリは入れない。
- ヒーローに CTA ボタンを並べない。予約導線はヘッダー／ヒーロー直下の TodayBar／SP固定ナビに置く。
- ヒーローと `public/images/visual/` はイメージイラスト。**実店舗の写真として説明しない**
  （ギャラリーでは「イメージ」バッジを付ける）。
- Tailwind v4 のため、素のクラスは `@layer components` に書く（ユーティリティを打ち消さないように）。

## レイアウトの決まりごと

- **≡メニュー（#global-menu）は <header> の外に置く。** header には backdrop-blur が付いており、
  その中の position: fixed は画面ではなく header（高さ64px）基準になって高さ0に潰れる。
  2026年9月、公開後に「≡が反応しない」と報告されて発覚した（全ページ・全幅で開かなかった）。
  **崩れ調査では必ず実ブラウザで ≡ を押し、メニュー内のリンクまでタップして確認すること。**
- **ヘッダーは `position: fixed`。** その高さぶんの余白は `layout.tsx` の
  `<main className="pt-[var(--header-h)]">` で確保している。
  全面表示したいセクション（トップのヒーロー）だけ `mt-[calc(var(--header-h)*-1)]` で打ち消す。
  **各ページ側で padding-top を足さないこと**（パンくずがヘッダーに隠れる原因になる）。
- **画像の枠は元画像の縦横比に合わせる。** `public/images/visual/` と `hero-main.jpg` は
  すべて 16:9（1672×941）。縦長・正方形の枠に入れると人物が切れるので、
  基本は `aspect-video`。やむを得ず別比率にするときは `data/visuals.ts` の
  `focusOf()` で object-position を指定する。
  店内写真（`store/*.jpg`）は 1:1 が中心なので `aspect-square` が合う。
- **JSX の日本語の文は1行で書く。** 途中で改行すると、つなぎ目に半角スペースが入る
  （「プロフィールは␣キャストページから」のようになる。2026年9月に31か所直した）。
  ニュース記事（Markdown）の段落内の改行は `lib/news.ts` の joinJapaneseLines で自動的に取り除く。
- ナビゲーションのリンクは高さ24px以上を確保する（フッター・パンくずは `py-1.5` を付ける）。
- **写真は同じファイル名で上書きしない。** 差し替えは新しいファイル名（例 `yui-main-202609.jpg`）で置き、
  データファイルのパスを書き換える。`/images/*` に長期 immutable キャッシュを付けないこと
  （以前 `max-age=31536000, immutable` を付けていて、差し替えた写真が反映されなかった）。

## パフォーマンスの決まりごと

- **本文は端末の日本語フォント**（`--font-sans`）。和文Webフォントは1ウェイトで約100KBの
  レンダリングブロックCSSになり、読み込み後の差し替えでCLSも起きる（求人ページで0.215出ていた）。
- 見出しの Shippori Mincho は400のみ。ウェイトを増やさないこと。
- `priority` は Next 16 で非推奨。LCP になる画像だけ `preload` + `fetchPriority="high"`。
  ファーストビュー外の画像やロゴに付けない（ヒーロー画像の帯域を奪う）。
- Google マップは `components/common/MapEmbed.tsx` を使う（スクロールで近づいたときに読み込む）。
  iframe を直接置くと数百KBのスクリプトが読み込まれる。

## 実装の約束

- 既定は Server Component。`'use client'` は Header / MobileNav / Reveal / GalleryGrid / MapEmbed のみ。
- 画像は `next/image`。ヒーローだけ `priority`。
- ニュースを扱うページは `export const revalidate = 3600`。
- 日付は必ず `src/lib/date.ts` の JST ユーティリティを使う（サーバーがUTCでもズレないように）。
- 個人情報を `console.log` に出さない。
- 変更後は `npm run build` と `npm run lint` を通すこと。

## 自動投稿（コラム）

- `/column/` は毎日1本、Vercel Cron が自動で書く記事の置き場所（Vercel Blob・ISR）。`/news/` は店のお知らせ専用で、自動の記事は入れない。
- 仕組み・検査・手で動かす／止める手順は `docs/BLOG_AUTOMATION.md`。コードは `src/lib/column/`（`generate/` が書く・検査する側）と `src/app/api/cron/daily-post/route.ts`。
- 事実は `src/lib/column/generate/facts.ts` が `src/data/` から組む。**店のデータ（料金・営業時間・求人など）を変えたら、コラムの事実も同時に変わる**。確認できていない事柄は載せない（`unverified` は除外）。
- キャスト個人・イベント・新しい料金の数字は書かせない。検査を緩めて本数を増やさない。
- 変更後は `npm run typecheck`・`npm run lint`・`npm run column:selftest`・`npm run column:e2e` を通す。
