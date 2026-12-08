import PageHeader from '@/components/layout/PageHeader';
import Breadcrumbs, { type Crumb } from '@/components/layout/Breadcrumbs';
import ContactCta from '@/components/common/ContactCta';
import ColumnList from '@/components/column/ColumnList';
import ColumnNav from '@/components/column/ColumnNav';
import ColumnEmpty from '@/components/column/ColumnEmpty';
import Pagination from '@/components/column/Pagination';
import type { ColumnCategory } from '@/data/column';
import type { ColumnSummary } from '@/lib/column/types';

type Props = {
  title: string;
  lead: string;
  crumbs: Crumb[];
  posts: ColumnSummary[];
  category?: ColumnCategory;
  /** ページ送り（一覧だけ） */
  page?: { current: number; total: number };
};

/** コラムの一覧（一覧・ページ送り・分類で共通の見た目） */
export default function ColumnIndexView({ title, lead, crumbs, posts, category, page }: Props) {
  return (
    <>
      <PageHeader eyebrow="Column" title={title} lead={lead} />
      <ColumnNav active={category} />
      <Breadcrumbs items={crumbs} />

      <section className="bg-ivory pt-4 pb-14 md:pb-20">
        <div className="container-page max-w-4xl">
          {posts.length > 0 ? <ColumnList posts={posts} /> : <ColumnEmpty />}
          {page ? <Pagination current={page.current} total={page.total} /> : null}
        </div>
      </section>

      <ContactCta />
    </>
  );
}
