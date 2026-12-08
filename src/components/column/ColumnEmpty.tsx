import SocialLinks from '@/components/ui/SocialLinks';

/** コラムがまだ1本も無いとき */
export default function ColumnEmpty() {
  return (
    <div className="rounded-lg border border-dashed border-rose/30 bg-shell px-6 py-14 text-center">
      <p className="font-display text-[1.1rem] text-bordeaux">コラムは準備中です</p>
      <p className="mx-auto mt-3 max-w-md text-[0.88rem] leading-[1.95] text-ink-soft">
        コンカフェの楽しみ方や、初めての方の疑問をお届けしていきます。お知らせはSNSでも発信しています。
      </p>
      <SocialLinks className="mt-6 justify-center" size="sm" />
    </div>
  );
}
