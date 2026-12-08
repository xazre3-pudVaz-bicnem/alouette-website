import Link from 'next/link';
import { columnCategories, columnCategorySlugs, type ColumnCategory } from '@/data/column';

/** 分類の切り替え（文字のリンク。選んでいる分類は下線） */
export default function ColumnNav({ active }: { active?: ColumnCategory }) {
  const base = 'inline-block py-2 text-[0.88rem] transition-colors';
  return (
    <nav aria-label="コラムの分類" className="border-b border-rose/12 bg-ivory">
      <ul className="container-page flex flex-wrap gap-x-7 gap-y-1 py-2">
        <li>
          <Link
            href="/column/"
            aria-current={active ? undefined : 'page'}
            className={`${base} ${active ? 'text-ink-soft hover:text-rose' : 'text-bordeaux underline decoration-rose underline-offset-[10px]'}`}
          >
            すべて
          </Link>
        </li>
        {columnCategorySlugs.map((slug) => (
          <li key={slug}>
            <Link
              href={`/column/category/${slug}/`}
              aria-current={active === slug ? 'page' : undefined}
              className={`${base} ${active === slug ? 'text-bordeaux underline decoration-rose underline-offset-[10px]' : 'text-ink-soft hover:text-rose'}`}
            >
              {columnCategories[slug].label}
            </Link>
          </li>
        ))}
      </ul>
    </nav>
  );
}
