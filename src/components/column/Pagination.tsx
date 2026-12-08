import Link from 'next/link';

const pagePath = (n: number) => (n <= 1 ? '/column/' : `/column/page/${n}/`);

/** ページ送り（前へ・番号・次へ） */
export default function Pagination({ current, total }: { current: number; total: number }) {
  if (total <= 1) return null;
  const nums = Array.from({ length: total }, (_, i) => i + 1);
  const link = 'inline-flex min-w-11 items-center justify-center px-3 py-2.5 text-[0.88rem]';
  return (
    <nav aria-label="ページ送り" className="mt-12">
      <ul className="flex flex-wrap items-center justify-center gap-1.5">
        {current > 1 ? (
          <li>
            <Link href={pagePath(current - 1)} rel="prev" className={`${link} text-rose hover:underline`}>
              前へ
            </Link>
          </li>
        ) : null}
        {nums.map((n) => (
          <li key={n}>
            {n === current ? (
              <span aria-current="page" className={`${link} border-b border-rose text-bordeaux`}>
                {n}
              </span>
            ) : (
              <Link href={pagePath(n)} className={`${link} text-ink-soft hover:text-rose`}>
                {n}
              </Link>
            )}
          </li>
        ))}
        {current < total ? (
          <li>
            <Link href={pagePath(current + 1)} rel="next" className={`${link} text-rose hover:underline`}>
              次へ
            </Link>
          </li>
        ) : null}
      </ul>
    </nav>
  );
}
