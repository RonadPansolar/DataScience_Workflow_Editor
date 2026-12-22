import { useLibraryData } from '../../app/library-data.ts';
import type { SourceBundle } from '../../core/source/types.ts';
import { Card, StatusChip } from '../ui.tsx';
import { KbSummaryCard } from './KbSummaryCard.tsx';
import { RoadmapOverviewCard } from './RoadmapOverviewCard.tsx';

// 첫 화면의 로드맵 개요와 데이터베이스 구조 요약. 페이지 속성(YAML)을 읽는 코드가 커서
// 첫 화면에서 따로 늦게 불러옵니다(HomeScreen의 React.lazy).

export default function LibraryCards({ bundle }: { bundle: SourceBundle }) {
  const state = useLibraryData(bundle);
  if (state.status === 'error') {
    return (
      <Card title="로드맵 개요와 데이터베이스 구조 요약">
        <p>
          <StatusChip tone="error">읽지 못함</StatusChip> {state.message}
        </p>
        <p className="muted mt-1 text-sm">라이브러리를 다시 불러오세요. 같은 일이 되풀이되면 작업 보관 파일을 내보낸 뒤 브라우저 데이터를 지우고 다시 불러옵니다.</p>
      </Card>
    );
  }
  if (state.status !== 'ready') {
    return (
      <Card title="로드맵 개요와 데이터베이스 구조 요약">
        <p className="muted" data-testid="library-cards-loading">
          불러온 라이브러리의 로드맵과 페이지를 읽는 중…
        </p>
      </Card>
    );
  }
  return (
    <>
      <RoadmapOverviewCard data={state.data} />
      <KbSummaryCard data={state.data} bundle={bundle} />
    </>
  );
}
