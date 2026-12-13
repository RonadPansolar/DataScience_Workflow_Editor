import { unzipSync } from 'fflate';
import { describe, expect, it } from 'vitest';
import { decodeUtf8, utf8 } from '../../src/core/bytes.ts';
import { fileDiff, patchText } from '../../src/core/bundle/diff.ts';
import { MANIFEST_PATH } from '../../src/core/bundle/manifest.ts';
import { readChangeBundle } from '../../src/core/bundle/read.ts';
import { bundleReadme, WEB_UPLOAD_MAX_FILES } from '../../src/core/bundle/readme.ts';
import { branchName, bundleFileName, contentCommitMessage, writeChangeBundle } from '../../src/core/bundle/write.ts';
import { EditorError } from '../../src/core/errors.ts';
import { sha256Hex } from '../../src/core/hash.ts';
import { writeZip } from '../../src/core/zip/write.ts';
import { SAMPLE_MODIFIED, SAMPLE_NEW_PAGE, sampleBundleInput, sampleFiles } from '../helpers/bundle-fixture.ts';
import { buildZip } from '../helpers/zip-builder.ts';

async function errorCode(promise: Promise<unknown>): Promise<string> {
  try {
    await promise;
  } catch (error) {
    if (error instanceof EditorError) return error.code;
    throw error;
  }
  throw new Error('오류가 나지 않았습니다');
}

/** 반영 zip을 풀어 고친 뒤 다시 묶습니다(변조 시험). */
function rezip(bytes: Uint8Array, change: (files: Record<string, Uint8Array>) => void): Uint8Array {
  const files = unzipSync(bytes);
  change(files);
  return writeZip(Object.entries(files).map(([path, data]) => ({ path, data })));
}

function editManifest(bytes: Uint8Array, edit: (manifest: Record<string, unknown>) => void): Uint8Array {
  return rezip(bytes, (files) => {
    const manifest = JSON.parse(decodeUtf8(files[MANIFEST_PATH]!)) as Record<string, unknown>;
    edit(manifest);
    files[MANIFEST_PATH] = utf8(JSON.stringify(manifest));
  });
}

describe('반영 zip 쓰기와 다시 읽기', () => {
  it('고치기·더하기·지우기·옮기기를 담고 그대로 다시 읽는다', async () => {
    const written = await writeChangeBundle(sampleBundleInput());
    expect(written.fileName).toBe('content-2026-12-13-explore-data.zip');
    const names = Object.keys(unzipSync(written.bytes)).sort();
    expect(names).toEqual([
      'README.md',
      '_changes/diff.patch',
      '_changes/manifest.json',
      '_changes/originals/content/kb/steps/du-explore-data.md',
      'content/kb/code/pandas-read-csv.md',
      'content/kb/steps/du-explore-data.md',
      'content/kb/theory/missing-values.md',
    ]);
    const read = await readChangeBundle(written.bytes, '0.1.0');
    expect(read.manifest).toEqual(written.manifest);
    expect(read.manifest.files.map((file) => file.action)).toEqual(['modify', 'add', 'delete', 'rename']);
    expect(decodeUtf8(read.files.get('content/kb/theory/missing-values.md')!)).toBe(SAMPLE_NEW_PAGE);
    expect(read.files.has('content/kb/glossary/old-term.md')).toBe(false);
    expect([...read.originals.keys()]).toEqual(['content/kb/steps/du-explore-data.md']);
    expect(read.readme).toContain('content/2026-12-13-explore-data');
    expect(read.diff).toContain('diff --git a/content/kb/steps/du-explore-data.md b/content/kb/steps/du-explore-data.md');
    const modify = read.manifest.files[0]!;
    expect(modify.action === 'modify' && modify.sha256).toBe(await sha256Hex(utf8(SAMPLE_MODIFIED)));
  });

  it('같은 입력이면 같은 바이트가 나온다', async () => {
    const a = await writeChangeBundle(sampleBundleInput());
    const b = await writeChangeBundle(sampleBundleInput());
    expect(await sha256Hex(a.bytes)).toBe(await sha256Hex(b.bytes));
  });

  it('manifest는 들여쓰기 2칸 JSON이고 줄바꿈으로 끝난다', async () => {
    const written = await writeChangeBundle(sampleBundleInput());
    const text = decodeUtf8(unzipSync(written.bytes)[MANIFEST_PATH]!);
    expect(text).toBe(`${JSON.stringify(written.manifest, null, 2)}\n`);
    expect(written.manifest.kind).toBe('dsl.change-bundle');
    expect(written.manifest.schemaVersion).toBe(1);
  });

  it('로드맵 묶음은 roadmap 브랜치·라벨과 판을 이름에 쓴다', async () => {
    const written = await writeChangeBundle(
      sampleBundleInput({
        branch: 'roadmap/2026-12-13-eval-branch',
        labels: ['roadmap'],
        files: [{ action: 'modify', path: 'content/roadmap/crisp-dm.json', data: utf8('{\n  "version": 2\n}\n'), baseData: utf8('{\n  "version": 1\n}\n') }],
        roadmap: { from: 1, to: 2, changelog: '판단 dec-eval-ok 추가' },
        commit: 'roadmap: v2 판단 노드 추가',
      }),
    );
    expect(written.fileName).toBe('roadmap-2026-12-13-eval-branch-v2.zip');
    expect(written.manifest.roadmap).toEqual({ from: 1, to: 2, changelog: '판단 dec-eval-ok 추가' });
  });
});

describe('반영 zip을 만들지 않는 경우', () => {
  it('노트북을 바꾸는데 run-notebooks 라벨이 없으면 막는다', async () => {
    const input = sampleBundleInput({ files: [{ action: 'add', path: 'notebooks/du/explore.ipynb', data: utf8('{}') }] });
    expect(await errorCode(writeChangeBundle(input))).toBe('bundle.invalid');
    const labelled = await writeChangeBundle({ ...input, labels: ['run-notebooks'] });
    expect(labelled.manifest.labels).toEqual(['run-notebooks']);
  });

  it('오류가 남았는데 적용할 수 있다고 적으면 막는다', async () => {
    const input = sampleBundleInput({ checks: { errors: 1, warnings: 0, notices: 0, items: [{ level: 'error', rule: 'P-1', path: null, line: null, message: '제목이 없습니다.' }] } });
    expect(await errorCode(writeChangeBundle(input))).toBe('bundle.invalid');
    const review = await writeChangeBundle({ ...input, applicable: false });
    expect(review.manifest.applicable).toBe(false);
    expect(review.fileName).toBe('content-2026-12-13-explore-data.zip');
  });

  it('로드맵을 바꾸면서 content 브랜치나 라벨 없이 쓰면 막는다', async () => {
    const input = sampleBundleInput({ files: [{ action: 'modify', path: 'content/roadmap/crisp-dm.json', data: utf8('{}'), baseData: utf8('{ }') }] });
    expect(await errorCode(writeChangeBundle(input))).toBe('bundle.invalid');
  });

  it('content/·notebooks/ 밖의 경로와 동작에 맞지 않는 내용은 막는다', async () => {
    expect(await errorCode(writeChangeBundle(sampleBundleInput({ files: [{ action: 'add', path: 'scripts/evil.ts', data: utf8('x') }] })))).toBe('bundle.invalid');
    expect(await errorCode(writeChangeBundle(sampleBundleInput({ files: [{ action: 'add', path: 'content/../x.md', data: utf8('x') }] })))).toBe('bundle.invalid');
    expect(await errorCode(writeChangeBundle(sampleBundleInput({ files: [{ action: 'modify', path: 'content/kb/a.md', data: utf8('x') }] })))).toBe('bundle.invalid');
    expect(await errorCode(writeChangeBundle(sampleBundleInput({ files: [{ action: 'delete', path: 'content/kb/a.md', data: utf8('x'), baseData: utf8('y') }] })))).toBe('bundle.invalid');
  });

  it('같은 파일을 두 번 바꾸면(대소문자만 다른 경로 포함) 막는다', async () => {
    const files = [
      { action: 'add' as const, path: 'content/kb/a.md', data: utf8('a') },
      { action: 'add' as const, path: 'content/kb/A.md', data: utf8('b') },
    ];
    expect(await errorCode(writeChangeBundle(sampleBundleInput({ files })))).toBe('bundle.invalid');
  });

  it('브랜치 이름 모양이 틀리면 막는다', async () => {
    expect(await errorCode(writeChangeBundle(sampleBundleInput({ branch: 'main' })))).toBe('bundle.invalid');
    expect(await errorCode(writeChangeBundle(sampleBundleInput({ branch: 'content/2026-12-13-Bad_Name' })))).toBe('bundle.invalid');
  });
});

describe('다시 가져오기 검사(들어오는 파일은 믿지 않음)', () => {
  it('manifest가 없거나 다른 종류면 반영 zip이 아니라고 한다', async () => {
    const plain = writeZip([{ path: 'content/kb/a.md', data: utf8('a') }]);
    expect(await errorCode(readChangeBundle(plain, '0.1.0'))).toBe('bundle.not-bundle');
    const written = await writeChangeBundle(sampleBundleInput());
    const archive = editManifest(written.bytes, (manifest) => {
      manifest.kind = 'dsl.work-archive';
    });
    expect(await errorCode(readChangeBundle(archive, '0.1.0'))).toBe('bundle.not-bundle');
  });

  it('더 새 판의 편집기가 만든 zip은 판을 바꾸라고 한다', async () => {
    const written = await writeChangeBundle(sampleBundleInput());
    const newer = editManifest(written.bytes, (manifest) => {
      (manifest.editor as Record<string, unknown>).version = '9.0.0';
    });
    expect(await errorCode(readChangeBundle(newer, '0.1.0'))).toBe('bundle.newer-editor');
    const schema = editManifest(written.bytes, (manifest) => {
      manifest.schemaVersion = 2;
    });
    expect(await errorCode(readChangeBundle(schema, '0.1.0'))).toBe('bundle.newer-editor');
  });

  it('manifest 모양이 틀리면(범위 밖 경로, 빠진 항목) 거부한다', async () => {
    const written = await writeChangeBundle(sampleBundleInput());
    const outside = editManifest(written.bytes, (manifest) => {
      (manifest.files as Record<string, unknown>[])[2]!.path = '.github/workflows/ci.yml';
    });
    expect(await errorCode(readChangeBundle(outside, '0.1.0'))).toBe('bundle.invalid');
    const missing = editManifest(written.bytes, (manifest) => {
      delete manifest.base;
    });
    expect(await errorCode(readChangeBundle(missing, '0.1.0'))).toBe('bundle.invalid');
    const broken = rezip(written.bytes, (files) => {
      files[MANIFEST_PATH] = utf8('{ not json');
    });
    expect(await errorCode(readChangeBundle(broken, '0.1.0'))).toBe('bundle.invalid');
  });

  it('내용이 바뀐 파일, manifest에 없는 파일, 빠진 파일, 지운다던 파일이 있으면 거부한다', async () => {
    const written = await writeChangeBundle(sampleBundleInput());
    const changed = rezip(written.bytes, (files) => {
      files['content/kb/theory/missing-values.md'] = utf8('바뀐 내용');
    });
    expect(await errorCode(readChangeBundle(changed, '0.1.0'))).toBe('bundle.integrity');
    const extra = rezip(written.bytes, (files) => {
      files['content/kb/theory/extra.md'] = utf8('몰래 넣은 파일');
    });
    expect(await errorCode(readChangeBundle(extra, '0.1.0'))).toBe('bundle.integrity');
    const outsideRoot = rezip(written.bytes, (files) => {
      files['.github/workflows/evil.yml'] = utf8('on: push');
    });
    expect(await errorCode(readChangeBundle(outsideRoot, '0.1.0'))).toBe('bundle.integrity');
    const missing = rezip(written.bytes, (files) => {
      delete files['content/kb/code/pandas-read-csv.md'];
    });
    expect(await errorCode(readChangeBundle(missing, '0.1.0'))).toBe('bundle.integrity');
    const deleted = rezip(written.bytes, (files) => {
      files['content/kb/glossary/old-term.md'] = utf8('지운다고 적힌 파일');
    });
    expect(await errorCode(readChangeBundle(deleted, '0.1.0'))).toBe('bundle.integrity');
  });

  it('zip 검사 층이 위험한 이름을 먼저 거부한다', async () => {
    const evil = buildZip([
      { name: '_changes/manifest.json', data: utf8('{}') },
      { name: '../outside.md', data: utf8('x') },
    ]);
    expect((await errorCode(readChangeBundle(evil, '0.1.0'))).startsWith('zip.')).toBe(true);
  });
});

describe('README(적용 안내)', () => {
  it('두 가지 적용 방법, 커밋 메시지, Pull Request, 지울·옮길 파일을 적는다', async () => {
    const { manifest } = await writeChangeBundle(sampleBundleInput());
    const readme = bundleReadme(manifest);
    expect(readme).toContain('## 적용 방법 1: Claude 세션');
    expect(readme).toContain('## 적용 방법 2: GitHub 웹');
    expect(readme).toContain('node tools/apply-bundle/apply.ts');
    expect(readme).toContain(manifest.commit.split('\n')[0]!);
    expect(readme).toContain(`제목: ${manifest.pullRequest.title}`);
    expect(readme).toContain('- `content/kb/glossary/old-term.md` 지움');
    expect(readme).toContain('- `content/kb/code/pandas-read.md` → `content/kb/code/pandas-read-csv.md`로 옮김');
    expect(readme).toContain('경고 1개');
    expect(readme).not.toContain('적용할 수 없습니다');
  });

  it('검토용 zip에는 적용할 수 없다는 알림을, 100개가 넘으면 나눠 올리는 순서를 적는다', async () => {
    const review = await writeChangeBundle(
      sampleBundleInput({ applicable: false, checks: { errors: 1, warnings: 0, notices: 0, items: [{ level: 'error', rule: 'P-1', path: null, line: null, message: '제목이 없습니다.' }] } }),
    );
    expect(bundleReadme(review.manifest)).toContain('**이 zip은 적용할 수 없습니다.**');
    const many = Array.from({ length: WEB_UPLOAD_MAX_FILES + 1 }, (_, index) => ({ action: 'add' as const, path: `content/kb/terms/t-${index}.md`, data: utf8(`${index}`) }));
    const big = await writeChangeBundle(sampleBundleInput({ files: many }));
    expect(bundleReadme(big.manifest)).toContain('### 나눠 올리기');
  });

  it('본문에 백틱 울타리가 있어도 안내의 울타리가 깨지지 않는다', async () => {
    const input = sampleBundleInput();
    const { manifest } = await writeChangeBundle({ ...input, pullRequest: { title: 't', body: '```python\nprint(1)\n```' } });
    expect(bundleReadme(manifest)).toContain('````markdown\n```python\nprint(1)\n```\n````');
  });
});

describe('브랜치 이름과 커밋 메시지', () => {
  it('브랜치는 지역 날짜와 영문 요약으로 만든다', () => {
    expect(branchName('content', new Date(2026, 11, 20, 23, 59), 'feature-scaling')).toBe('content/2026-12-20-feature-scaling');
    expect(branchName('roadmap', new Date(2026, 0, 2), 'eval-branch')).toBe('roadmap/2026-01-02-eval-branch');
    expect(() => branchName('content', new Date(), '피처 스케일링')).toThrow(EditorError);
  });

  it('페이지 하나면 그 페이지를, 여럿이면 요약과 목록을 쓰고 변환기 판을 마지막 줄에 둔다', () => {
    expect(contentCommitMessage([{ action: 'modify', path: 'content/kb/steps/du-explore-data.md' }], 'explore-data', null)).toBe('content: update du-explore-data');
    expect(
      contentCommitMessage(
        [
          { action: 'add', path: 'content/kb/theory/missing-values.md' },
          { action: 'add', path: 'content/kb/theory/_assets/missing-values/plot.png' },
        ],
        'missing-values',
        '1.0.0',
      ),
    ).toBe('content: add missing-values\n\n- add missing-values\n- add content/kb/theory/_assets/missing-values/plot.png\n\nConverter: 1.0.0');
    expect(contentCommitMessage(sampleFiles(), 'explore-data', null)).toBe(
      'content: explore data\n\n- update du-explore-data\n- add missing-values\n- remove old-term\n- move pandas-read-csv',
    );
  });

  it('zip 이름은 브랜치에서 만든다', () => {
    expect(bundleFileName({ branch: 'content/2026-12-20-feature-scaling', roadmap: null })).toBe('content-2026-12-20-feature-scaling.zip');
    expect(bundleFileName({ branch: 'roadmap/2026-12-20-x', roadmap: { from: 1, to: 2, changelog: null } })).toBe('roadmap-2026-12-20-x-v2.zip');
  });
});

/** 시험용 패치 적용기: 덩어리 머리의 줄 번호와 내용이 맞아야만 적용합니다. 줄바꿈 없는 끝줄은 \0을 붙여 셉니다. */
function splitMarked(text: string): string[] {
  if (text === '') return [];
  const lines = text.split('\n');
  if (text.endsWith('\n')) lines.pop();
  else lines[lines.length - 1] += '\u0000';
  return lines;
}

function applyHunks(oldText: string, patch: string): string {
  const oldLines = splitMarked(oldText);
  const out: string[] = [];
  let cursor = 0;
  const lines = patch.split('\n');
  let index = lines.findIndex((line) => line.startsWith('@@'));
  if (index < 0) return oldText;
  while (index < lines.length && lines[index]!.startsWith('@@')) {
    const match = /^@@ -(\d+),(\d+) \+(\d+),(\d+) @@$/.exec(lines[index]!);
    if (!match) throw new Error(`덩어리 머리가 틀립니다: ${lines[index]}`);
    const oldStart = Number(match[1]);
    const oldLen = Number(match[2]);
    const newLen = Number(match[4]);
    const from = oldLen === 0 ? oldStart : oldStart - 1;
    if (from < cursor) throw new Error('덩어리가 겹칩니다');
    while (cursor < from) out.push(oldLines[cursor++]!);
    index++;
    let seenOld = 0;
    let seenNew = 0;
    while (index < lines.length && lines[index] !== '' && !lines[index]!.startsWith('@@')) {
      const line = lines[index]!;
      const noEol = lines[index + 1]?.startsWith('\\') ?? false;
      const text = line.slice(1) + (noEol ? '\u0000' : '');
      const type = line[0];
      if (type === ' ' || type === '-') {
        if (oldLines[cursor] !== text) throw new Error(`맞지 않는 줄: ${cursor}`);
        cursor++;
        seenOld++;
      }
      if (type === ' ' || type === '+') {
        out.push(text);
        seenNew++;
      }
      index += noEol ? 2 : 1;
    }
    if (seenOld !== oldLen || seenNew !== newLen) throw new Error('덩어리 길이가 머리와 다릅니다');
  }
  while (cursor < oldLines.length) out.push(oldLines[cursor++]!);
  return out.map((line) => (line.endsWith('\u0000') ? line.slice(0, -1) : `${line}\n`)).join('');
}

describe('diff.patch', () => {
  it('바뀐 줄 앞뒤 3줄을 붙인 git 모양 차이를 쓴다', () => {
    const oldText = ['a', 'b', 'c', 'd', 'e', 'f', 'g', 'h'].join('\n') + '\n';
    const newText = ['a', 'b', 'c', 'D', 'e', 'f', 'g', 'h'].join('\n') + '\n';
    expect(fileDiff({ path: 'content/x.md', oldText, newText })).toBe(
      ['diff --git a/content/x.md b/content/x.md', '--- a/content/x.md', '+++ b/content/x.md', '@@ -1,7 +1,7 @@', ' a', ' b', ' c', '-d', '+D', ' e', ' f', ' g', ''].join('\n'),
    );
  });

  it('마지막 줄바꿈 유무를 표시한다', () => {
    expect(fileDiff({ path: 'content/x.md', oldText: 'a\n', newText: 'a' })).toBe(
      ['diff --git a/content/x.md b/content/x.md', '--- a/content/x.md', '+++ b/content/x.md', '@@ -1,1 +1,1 @@', '-a', '+a', '\\ No newline at end of file', ''].join('\n'),
    );
  });

  it('새 파일, 지운 파일, 이름 바꾸기, 이진 파일의 머리를 쓴다', () => {
    expect(fileDiff({ path: 'content/n.md', oldText: null, newText: 'x\n' })).toBe(
      ['diff --git a/content/n.md b/content/n.md', 'new file mode 100644', '--- /dev/null', '+++ b/content/n.md', '@@ -0,0 +1,1 @@', '+x', ''].join('\n'),
    );
    expect(fileDiff({ path: 'content/d.md', oldText: 'x\n', newText: null })).toContain('deleted file mode 100644\n--- a/content/d.md\n+++ /dev/null\n@@ -1,1 +0,0 @@\n-x\n');
    expect(fileDiff({ path: 'content/b.md', from: 'content/a.md', oldText: 'x\n', newText: 'x\n' })).toBe(
      'diff --git a/content/a.md b/content/b.md\nrename from content/a.md\nrename to content/b.md\n',
    );
    expect(fileDiff({ path: 'content/p.png', oldText: null, newText: undefined })).toBe(
      'diff --git a/content/p.png b/content/p.png\nnew file mode 100644\nBinary files /dev/null and b/content/p.png differ\n',
    );
  });

  it('무작위 고치기도 패치를 적용하면 새 내용이 된다', () => {
    let seed = 7;
    const random = () => {
      seed = (seed * 1103515245 + 12345) % 2147483648;
      return seed / 2147483648;
    };
    const line = () => 'abcde'[Math.floor(random() * 5)]!;
    for (let round = 0; round < 300; round++) {
      const oldLines = Array.from({ length: Math.floor(random() * 30) }, line);
      const newLines = oldLines.flatMap((value) => {
        const roll = random();
        if (roll < 0.15) return [];
        if (roll < 0.3) return [value, line()];
        if (roll < 0.4) return [line()];
        return [value];
      });
      const oldText = oldLines.join('\n') + (oldLines.length && random() < 0.8 ? '\n' : '');
      const newText = newLines.join('\n') + (newLines.length && random() < 0.8 ? '\n' : '');
      const patch = fileDiff({ path: 'content/r.md', oldText, newText });
      expect(applyHunks(oldText, patch), `round ${round}`).toBe(newText);
    }
  });

  it('여러 파일을 이어 붙인다', () => {
    const patch = patchText([
      { path: 'content/a.md', oldText: 'a\n', newText: 'b\n' },
      { path: 'content/b.md', oldText: null, newText: 'c\n' },
    ]);
    expect(patch.match(/^diff --git /gm)).toHaveLength(2);
  });
});
