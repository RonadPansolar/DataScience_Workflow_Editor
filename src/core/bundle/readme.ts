import { ROADMAP_ROOT, type ChangeManifest, type FileChange } from './manifest.ts';

// 반영 zip의 README.md: 적용 안내(데이터베이스 편집기 정책 12.9·12.10, 계획 4절).
// Claude 세션과 GitHub 웹 두 가지 적용 방법을 함께 적습니다. 합치기는 관리자만 합니다.

/** GitHub 웹 올리기 한도: 한 번에 100개(계획 4.2) */
export const WEB_UPLOAD_MAX_FILES = 100;

const ACTION_LABEL: Record<FileChange['action'], string> = { add: '추가', modify: '수정', delete: '삭제', rename: '이름 바꿈' };

function fence(text: string, info = 'text'): string {
  // 본문에 ``` 가 있어도 깨지지 않게 더 긴 울타리를 씁니다.
  const longest = Math.max(2, ...[...text.matchAll(/`+/g)].map((match) => match[0].length));
  const mark = '`'.repeat(longest + 1);
  return `${mark}${info}\n${text}\n${mark}`;
}

function cell(text: string): string {
  return text.replace(/\|/g, '\\|').replace(/\n/g, ' ');
}

export function bundleReadme(manifest: ChangeManifest): string {
  const counts = { add: 0, modify: 0, delete: 0, rename: 0 };
  for (const file of manifest.files) counts[file.action] += 1;
  const uploads = manifest.files.filter((file) => file.action !== 'delete');
  const removals = manifest.files.filter((file) => file.action === 'delete' || file.action === 'rename');
  const touchesRoadmap = manifest.files.some((file) => file.path.startsWith(ROADMAP_ROOT) || (file.action === 'rename' && file.from.startsWith(ROADMAP_ROOT)));
  const lines: string[] = [];
  lines.push(`# 반영 zip: ${manifest.bundle.name}`, '');
  lines.push(
    '이 파일은 편집기 웹앱이 만든 반영 zip의 적용 안내입니다. 아래 두 방법 가운데 하나로 라이브러리 저장소에 Pull Request를 엽니다. 합치기는 관리자가 직접 합니다.',
    '',
  );
  if (!manifest.applicable) {
    lines.push(
      `> **이 zip은 적용할 수 없습니다.** ${
        manifest.checks.errors > 0 ? `오류 ${manifest.checks.errors}개가 남은 검토용 zip입니다` : '검토·보관용으로 내려받은 zip입니다'
      }(\`applicable: false\`). 적용하려면 편집기의 내보내기 화면에서 반영 zip을 다시 내보내세요.`,
      '',
    );
  }
  lines.push('| 항목 | 값 |', '| --- | --- |');
  lines.push(`| 저장소 | \`${manifest.base.repo}\` |`);
  lines.push(`| 기준 커밋 | \`${manifest.base.commit}\`${manifest.base.ref ? `(${cell(manifest.base.ref)})` : ''}, 불러온 시각 ${manifest.base.loadedAt} |`);
  lines.push(`| 브랜치 | \`${manifest.branch}\` |`);
  lines.push(`| 라벨 | ${manifest.labels.length ? manifest.labels.map((label) => `\`${label}\``).join(', ') : '없음'} |`);
  lines.push(
    `| 바뀌는 파일 | ${manifest.files.length}개(추가 ${counts.add}, 수정 ${counts.modify}, 삭제 ${counts.delete}, 이름 바꿈 ${counts.rename}) |`,
  );
  if (manifest.roadmap) {
    lines.push(`| 로드맵 판 | v${manifest.roadmap.from} → v${manifest.roadmap.to}${manifest.roadmap.changelog ? `: ${cell(manifest.roadmap.changelog)}` : ''} |`);
  }
  lines.push(
    `| 편집기 판 | ${manifest.editor.version}${manifest.editor.converter ? `, 변환기 ${manifest.editor.converter}` : ''}${manifest.editor.roadmapEditor ? `, 로드맵 편집기 ${manifest.editor.roadmapEditor}` : ''} |`,
  );
  lines.push(`| 만든 시각 | ${manifest.createdAt} |`, '');

  lines.push('## 커밋 메시지', '', fence(manifest.commit), '');
  lines.push('## Pull Request', '', `제목: ${manifest.pullRequest.title}`, '', '본문:', '', fence(manifest.pullRequest.body, 'markdown'), '');

  lines.push('## 바뀌는 파일', '', '| 동작 | 경로 |', '| --- | --- |');
  for (const file of manifest.files) {
    lines.push(`| ${ACTION_LABEL[file.action]} | \`${file.path}\`${file.action === 'rename' ? ` ← \`${file.from}\`` : ''} |`);
  }
  lines.push('');

  lines.push('## 적용 방법 1: Claude 세션', '');
  lines.push(
    '1. 라이브러리 저장소에 쓸 수 있는 Claude 세션에서 새 대화를 열고 이 zip을 첨부합니다.',
    '2. 편집기 프로젝트 문서 `plan/새-세션-시작-프롬프트.md`의 "반영 zip 적용 프롬프트"를 붙여 넣습니다.',
    `3. 세션은 편집기 저장소의 적용 도구로 확인하고 적용합니다. 적용 도구는 zip과 기준 커밋을 검사하고${touchesRoadmap ? ', content/roadmap/을 바꾸는 다른 열린 Pull Request가 없는지 확인한 뒤(로드맵 편집기 정책안 H-4)' : ''}, 브랜치와 커밋 하나를 만들고 다음 차례(적용 전 검사, 올리기, Pull Request)를 알려 줍니다.`,
    '',
    fence('node tools/apply-bundle/apply.ts <이 zip> --repo <라이브러리 저장소 복제본>', 'sh'),
    '',
  );

  lines.push('## 적용 방법 2: GitHub 웹', '');
  lines.push(
    `1. 올리기 전에 편집기에서 "최신 main 확인"을 눌러, 기준 커밋 뒤 main에서 아래 파일이 바뀌지 않았는지 확인합니다(정책 12.3).${
      touchesRoadmap ? ' 라이브러리 저장소의 Pull requests 탭에서 content/roadmap/을 바꾸는 열린 Pull Request가 없는지도 확인하고, 있으면 그 Pull Request가 닫힐 때까지 기다립니다(로드맵 편집기 정책안 H-4).' : ''
    }`,
    '2. 이 zip을 풉니다. `README.md`와 `_changes/` 폴더는 저장소에 올리지 않습니다.',
    `3. 라이브러리 저장소에서 "Add file → Upload files"를 열고, zip 안의 \`content/\`${uploads.some((file) => file.path.startsWith('notebooks/')) ? '와 `notebooks/`' : ''} 폴더를 끌어 놓습니다.`,
    '4. 위의 커밋 메시지를 붙여 넣고, "Create a new branch for this commit and start a pull request"를 고른 뒤 브랜치 이름에 위의 브랜치를 적습니다.',
    removals.length > 0 ? '5. 아래 "지우거나 옮길 파일"을 그 브랜치에서 지웁니다. 옮기기는 새 경로 올리기와 옛 파일 지우기입니다.' : '5. 지우거나 옮길 파일은 없습니다.',
    `6. Pull Request 제목과 본문을 붙여 넣${manifest.labels.length ? '고 라벨을 붙입' : '습'}니다.`,
    '7. 저장소 검사("콘텐츠 검사와 빌드")가 통과하면 관리자가 합칩니다.',
    '',
    `GitHub 웹 올리기는 파일 하나 25MiB, 한 번에 ${WEB_UPLOAD_MAX_FILES}개까지입니다.`,
    '',
  );
  if (uploads.length > WEB_UPLOAD_MAX_FILES) {
    lines.push(
      '### 나눠 올리기',
      '',
      `올릴 파일이 ${uploads.length}개라 한 번에 올릴 수 없습니다. 첫 번째 올리기에서 브랜치를 만들고, 나머지는 같은 브랜치를 고른 채 ${WEB_UPLOAD_MAX_FILES}개씩 나눠 올립니다. 커밋은 여러 개가 되지만 Squash and merge로 합치면 main에는 하나만 남습니다.`,
      '',
    );
  }
  if (removals.length > 0) {
    lines.push('### 지우거나 옮길 파일', '');
    for (const file of removals) lines.push(`- \`${file.action === 'rename' ? file.from : file.path}\`${file.action === 'rename' ? ` → \`${file.path}\`로 옮김` : ' 지움'}`);
    lines.push('');
  }

  lines.push('## 검사 결과', '', `오류 ${manifest.checks.errors}개, 경고 ${manifest.checks.warnings}개, 알림 ${manifest.checks.notices}개`, '');
  const levelLabel = { error: '오류', warning: '경고', notice: '알림' } as const;
  for (const item of manifest.checks.items.slice(0, 50)) {
    const where = item.path ? ` \`${item.path}${item.line ? `:${item.line}` : ''}\`` : '';
    lines.push(`- ${levelLabel[item.level]}${item.rule ? ` [${item.rule}]` : ''}${where} ${item.message}`);
  }
  if (manifest.checks.items.length > 50) lines.push(`- …그 밖에 ${manifest.checks.items.length - 50}개(_changes/manifest.json)`);
  lines.push('');

  lines.push(
    '## 이 zip에 든 것',
    '',
    '- `content/`, `notebooks/`: 저장소에 넣을 파일(저장소 경로 그대로). 지운 파일은 들어 있지 않고 manifest에만 적혀 있습니다.',
    '- `_changes/manifest.json`: 적용 정보(브랜치, 커밋 메시지, Pull Request, 라벨, 파일과 해시, 검사 결과)',
    '- `_changes/diff.patch`: 기준 커밋과의 차이',
    '- `_changes/originals/`: 편집 원문(저장소에 넣지 않음). 이 zip을 편집기에 다시 가져오면 편집 묶음이 되살아납니다.',
    ...(touchesRoadmap ? ['- `_changes/change-report.md`: 로드맵 변경 보고서(있을 때, 저장소에 넣지 않음)'] : []),
    '- `README.md`: 이 안내(저장소에 넣지 않음)',
    '',
  );
  return `${lines.join('\n')}`;
}
