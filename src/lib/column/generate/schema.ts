import { z } from 'zod/v4';
import { columnCategorySlugs } from '@/data/column';

/**
 * Claude に返させる記事の形（構造化出力）。
 * 文字数などの制約は JSON Schema に入れず、validate.ts で調べる。
 */
export const ArticleSchema = z.object({
  title: z.string().describe('記事の題名（24〜38文字）'),
  metaDescription: z.string().describe('検索結果に出る説明文（70〜115文字）'),
  slug: z.string().describe('URL 用の英小文字・数字・ハイフンの文字列（例：first-time-solo-visit）'),
  lead: z.string().describe('記事の冒頭の段落（100〜180文字）'),
  sections: z
    .array(
      z.object({
        heading: z.string().describe('h2 の見出し（30文字以内）'),
        paragraphs: z.array(z.string()).describe('段落。1つの段落は2〜4文'),
        bullets: z.array(z.string()).describe('箇条書き（無ければ空の配列）'),
        subsections: z
          .array(z.object({ heading: z.string().describe('h3 の見出し'), paragraphs: z.array(z.string()) }))
          .describe('h3 の小見出し（無ければ空の配列）'),
      }),
    )
    .describe('本文の節（4〜6個）'),
  faq: z.array(z.object({ q: z.string(), a: z.string() })).describe('よくある質問（2〜3個。答えは事実の範囲で）'),
  summary: z.string().describe('まとめの段落（90〜180文字）'),
  usedFactIds: z.array(z.string()).describe('本文で使った「使ってよい事実」の id'),
});
export type Article = z.infer<typeof ArticleSchema>;

export const ReviewSchema = z.object({
  verdict: z.enum(['pass', 'revise']),
  issues: z.array(
    z.object({
      kind: z.enum(['unsupported_fact', 'wrong_number', 'invented', 'forbidden_claim', 'cast_or_event', 'legal_risk', 'structure', 'tone', 'other']),
      quote: z.string().describe('問題のある部分の引用（そのまま）'),
      fix: z.string().describe('どう直すか'),
    }),
  ),
});
export type Review = z.infer<typeof ReviewSchema>;

/**
 * Claude に作らせる題材の候補。分類・意図は列挙で縛る。
 * id の形・長さ・事実・禁止の言葉・重複・季節は、受け取ったあとに機械で調べて落とす（auto-topics.ts の validateCandidates）
 */
export const TopicCandidateSchema = z.object({
  id: z.string().describe('英小文字・数字・ハイフンだけの短い id（例：solo-first-visit-tips）。既存の id と重ねない'),
  title: z.string().describe('記事の題名の案（20〜38文字）'),
  category: z.enum(columnCategorySlugs as [string, ...string[]]),
  intent: z.enum(['know', 'compare', 'howto']).describe('know：知りたい／compare：比べて決めたい／howto：やり方・心がけを知りたい'),
  angle: z.string().describe('記事の切り口（読者・悩み・書くべきこと。60〜140文字）'),
  keywords: z.array(z.string()).describe('狙う検索語（1〜3個。固定ページが持つ語は使わない）'),
  searchIntent: z.string().describe('検索する人が知りたいこと（1文）'),
  factsUsed: z.array(z.string()).describe('この題材の根拠にする「使える事実」の id（1〜4個）'),
});
export const TopicCandidatesSchema = z.object({
  candidates: z.array(TopicCandidateSchema).describe('題材の候補（12〜20件。分類をばらけさせる）'),
});
export type TopicCandidate = z.infer<typeof TopicCandidateSchema>;
