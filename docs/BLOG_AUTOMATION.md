# コラム「alouette のコラム」の自動投稿

小田急相模原・相模原で「コンカフェが初めて」「ひとりで入れるか不安」「働くことを考えている」人の疑問に答えるコラムを、**1日1本**自動で書いてサイトに出す仕組み。
Vercel の中で完結する：Vercel Cron が `/api/cron/daily-post/` を呼び、記事を書いて検査し、通った記事を **Vercel Blob**（非公開のストア `alouette-website-blog`）に置き、サイトは ISR で描き直す。
**GitHub への push は要らない**。**検査と読み直しに通った記事だけを公開し、通らなければ何も公開しない**（人が直す下書きは作らない）。

- 置き場所：`/column/`（一覧）・`/column/<slug>/`（記事）・`/column/category/<分類>/`。ヘッダーのメニューとフッターに「COLUMN / コラム」。
- `/news/` は店のお知らせ・イベント用。**自動の記事は `/news/` に出さない**。
- 書いてよいのは `src/lib/column/generate/facts.ts` の事実（39件。`src/data/` の店舗・メニュー・求人・アクセスから組む）だけ。
  確認できていない事柄（支払い方法・喫煙・席数・駐車場・団体や貸切・人数・送迎など）は「店舗へお問い合わせください」とだけ書く。**キャスト個人・イベント・キャンペーン・料金の新しい数字は書かない**。

## 流れ

```
Vercel Cron（vercel.json の crons。日本時間）
  毎朝 10:21   /api/cron/daily-post/              書く → 検査・読み直し → 通れば Blob に保存 → サイトを描き直す
  予備 15:21   /api/cron/daily-post/?slot=backup  その日の記事が無いときだけ書く。あれば本番のページで公開を確かめる
  補充 4:43    /api/cron/daily-post/?slot=topics  題材の補充（使える題材が30件未満のときだけ Claude を呼ぶ。最大2回）
```

1. 鍵 `blog/locks/<日付>.json` を「無いときだけ作る」（同時に2つ動かさない。15分より古い鍵は引き継ぐ）。その日の記事があれば何もしない。
2. 題材を選ぶ：Blob の `blog/state/topics-auto.json`（Claude が作り、機械で検査した題材）から、古い順に。最近30日に落ちた題材は後ろへ、その日に落ちた題材は選ばない。
   **季節の見張り**：記事になる日に季節が合わない題材（例：12月に「夏」）は、選ばず・数えず・作らせず・書かせない（消さず、季節まで待つ）。
3. 書く（Claude）→ 機械の検査 → 別の呼び出しで読み直し → 直す（最大4回）。
4. 通れば `blog/posts/<日付>/<slug>.md` を置く（上書きしない）。落ちたら**同じ回の中で別の題材**を試す（最大3題材。次の題材は「経過＋1.3×いちばん長い題材の時間＋60秒 ＜ 560秒」のときだけ）。3題材とも落ちたら何も置かない。
5. 題材が1つも残っていなければ、その回の中で1回だけ題材を補充して続ける。

## モデルと設定

| 役 | モデル | effort | 備考 |
|---|---|---|---|
| 書く・直す | `claude-haiku-5-5` | high | adaptive thinking・streaming・max_tokens 64000 |
| 読み直し | `claude-haiku-5-5`（別の呼び出し） | high | verdict は pass か revise |
| 題材 | `claude-haiku-5-5` | medium | streaming・64000。出力が切れたら候補を半分にして1回だけ再依頼 |

温度・top_p・top_k・budget_tokens・prefill・フォールバックは使わない。環境変数 `ANTHROPIC_MODEL` などで変えられるが、Sonnet / Opus には切り替えない方針。
料金（Haiku 5.5）：入力 $0.10・出力 $0.50・キャッシュ読み $0.01（100万トークンあたり）。

## 検査（機械）

本文 1500〜3200 字・見出し3〜8個・題名16〜40字・説明文60〜120字・slug の形／最上級・断定・「口コミ」「人気」・キャバクラ／ガールズバーの語・イベント／キャンペーン／期間限定・収入の約束・健康の効果・飲酒の強要・弊社・引用の言い回し（「〜とあります」）・URL・AI の定型句／キャスト個人の名前（ちゃん・さん付け）／未確認の事柄の断定／事実に無い数字・時刻・電話番号／既存の記事との題名（Dice）・本文（8文字シングル 0.2）の重なり。
**緩めて本数を増やすことはしない**。

題材の検査：id の形・既存との重複・分類（決まった6つ）・知らない事実・禁止の表現・数字・固定ページが持つ検索語（1検索意図＝1URL）・古くなる言葉・季節・題名の似かより。
**題名の似かよりのしきい値 = 0.34**（固定ページの題名11本どうしの最大 0.29 ＋ 0.05。上限 0.5。`npm run column:selftest` で測る）。記事が増えたら測り直す。

## 手で動かす・止める・見る

- 手で動かす：`vercel crons run "/api/cron/daily-post/"`（題材の補充は `?slot=topics`）。同じ日の2本目は作らない（`?force=1` だけが例外）。`?dry=1` は書いて検査するだけ。
- 記録：Vercel → Storage → `alouette-website-blog` → Browse。`blog/runs/<日付>/<時刻>-<回>-<結果>.json` に、題材・理由・費用・呼び出しの記録が残る。Vercel のログには1回1行の JSON（`evt: blog.daily` / `blog.topics`）。
  朝の点検：`vercel logs --project alouette-website --environment production --since 15m --no-branch --json --query cron`
- 記事を消す・直す：Blob の `blog/posts/<日付>/<slug>.md` を消す（または直す）と、1時間以内（または次のデプロイ）に反映される。
- 止める：`vercel.json` の `crons` を空にして `vercel deploy --prod`。
- 失敗の通知：`ALERT_WEBHOOK_URL`（任意）。

## 試験

```
npm run column:selftest   検査・季節・題名のしきい値（Claude を呼ばない）
npm run column:e2e        偽の Claude API とメモリー上の Blob で、認証・題材の補充・公開・同時実行・鍵・3題材・時間の決まり・読み出しまで
npm run typecheck && npm run lint
```
手元から本物の Claude を呼ぶ試験はしない（本番の Cron の実行だけ）。

## 費用の目安

1本あたり（書く・読み直し・直しを含む）と、毎日の補充の実測は、初回の本番の実行のあとに下の表へ書く。

| 項目 | 実測 |
|---|---|
| 題材の補充 1回 | （実行後に記入） |
| 記事 1本 | （実行後に記入） |
| 月（30本） | （実行後に記入） |

## 注意

- 公開のドメインは `www.alouette0405.com`。apex（`alouette0405.com`）は www へ 308 で転送される。公開の確認は `COLUMN_PUBLIC_ORIGIN`（既定 `https://www.alouette0405.com`）で行う。
- サイトの canonical・sitemap・robots・JSON-LD は `siteConfig.url`（src/config/site.ts）＝ https://www.alouette0405.com に揃えた（2026-12-08。apex からの 308 先と同じ host）。`npm run column:selftest` が host を確かめる。
- 風営法まわり：18歳未満は入店できない旨を事実として書く。個人の名前・イベント・年齢や外見の話題・飲酒の強要につながる言い方は、検査で落とす。
