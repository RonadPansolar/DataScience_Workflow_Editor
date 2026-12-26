import { useState } from 'react';
import type { Vocab } from '@dsl/schema/extension';
import { FormDialog } from '../../components/FormDialog.tsx';
import type { KbIndex } from '../../core/kb/kb-index.ts';
import { idProblem } from '../../core/kb/page-schema.ts';
import type { RoadmapFile } from '../../core/roadmap/schema.ts';
import { childrenOf, familyFolderName, fieldsForRole, menuName, methodPlaceProblem, moveProblem, type Taxonomy, type TaxonomyNode } from '../../core/roadmap/taxonomy.ts';
import type { NewNodeInput } from '../../app/taxonomy-actions.ts';
import { tidyId, tidyInput } from '../shared/tidy-input.ts';

// 분류 체계의 입력 창(정책안 8.5): 방법군·방법 더하기, 다른 방법군으로 옮기기, 새로 만든 것의 id 바꾸기.

const TITLE_MAX = 60;
/** 페이지 설명의 길이(템플릿의 "80자 이내") */
const DESCRIPTION_MAX = 80;

function familyOptions(taxonomy: Taxonomy): TaxonomyNode[] {
  const out: TaxonomyNode[] = [];
  const walk = (nodes: readonly TaxonomyNode[]) => {
    for (const node of nodes) if (node.kind === 'family') {
      out.push(node);
      walk(node.children);
    }
  };
  walk(taxonomy.roots);
  return out;
}

function ParentSelect({ taxonomy, value, top, onChange }: { taxonomy: Taxonomy; value: string | null; top: boolean; onChange: (value: string | null) => void }) {
  return (
    <select className="input" value={value ?? ''} onChange={(event) => onChange(event.target.value || null)} data-testid="taxonomy-parent">
      <option value="">{top ? '맨 위' : '고르기'}</option>
      {familyOptions(taxonomy).map((node) => (
        <option key={node.id} value={node.id}>
          {'\u00a0\u00a0'.repeat(node.depth)}
          {node.title} ({node.id})
        </option>
      ))}
    </select>
  );
}

const taken = (kb: KbIndex, own?: string) => (id: string) => id !== own && kb.pages.some((page) => page.id === id || page.formerIds.includes(id));

/** 방법군은 fam- 뒤만 적습니다. */
const fullId = (kind: TaxonomyNode['kind'], text: string) => (kind === 'family' ? (text ? `fam-${text.replace(/^fam-/, '')}` : '') : text);

function IdField({ kind, value, hint, onChange }: { kind: TaxonomyNode['kind']; value: string; hint: string; onChange: (value: string) => void }) {
  return (
    <label className="grid gap-1">
      <span>
        id <code className="text-xs">{kind === 'family' ? 'fam-…' : 'id'}</code> — {hint}
      </span>
      <input className="input" value={value} autoCapitalize="off" spellCheck={false} onChange={(event) => onChange(tidyInput(event.target, tidyId))} data-testid="taxonomy-id" />
    </label>
  );
}

export function NewNodeDialog({
  kind,
  parent: initial,
  taxonomy,
  kb,
  roadmap,
  vocab,
  onConfirm,
  onCancel,
}: {
  kind: TaxonomyNode['kind'];
  parent: string | null;
  taxonomy: Taxonomy;
  kb: KbIndex;
  roadmap: RoadmapFile | null;
  vocab: Vocab;
  onConfirm: (input: NewNodeInput) => void;
  onCancel: () => void;
}) {
  const near = initial ? childrenOf(taxonomy, initial).find((node) => node.role)?.role : null;
  const [parent, setParent] = useState(initial);
  const [title, setTitle] = useState('');
  const [text, setText] = useState('');
  const [description, setDescription] = useState('');
  const [role, setRole] = useState(near ?? 'model');
  const [problem, setProblem] = useState('');
  const id = fullId(kind, text);
  const needsProblem = kind === 'method' && fieldsForRole(role).problem === 'required';
  const name = kind === 'family' ? '방법군' : '방법';
  const reason =
    (kind === 'method' && parent === null ? '방법을 넣을 방법군을 고르세요.' : null) ??
    (title.trim() ? null : '제목을 적으세요.') ??
    (id ? idProblem(id, kind, taken(kb)) : 'id를 적으세요.') ??
    (kind === 'family' && childrenOf(taxonomy, parent).some((node) => menuName(node) === familyFolderName(id)) ? `그 자리에 이름이 같은 폴더(${familyFolderName(id)})가 있습니다.` : null) ??
    (description.trim() ? null : '설명을 한 줄로 적으세요. 목록과 검색 결과에 보입니다.') ??
    (kind === 'method' ? methodPlaceProblem(taxonomy, roadmap, parent, role) : null) ??
    (needsProblem && !problem ? '문제 유형을 고르세요.' : null);
  return (
    <FormDialog
      open
      title={`${name} 더하기`}
      confirmLabel={`${name} 더하기`}
      disabledReason={reason}
      testId="taxonomy-new-dialog"
      onConfirm={() => onConfirm({ id, title: title.trim(), description: description.trim(), parent, ...(kind === 'method' ? { role, problem: needsProblem ? problem : null } : {}) })}
      onCancel={onCancel}
    >
      <label className="grid gap-1">
        <span>{kind === 'family' ? '상위 방법군' : '방법군'}</span>
        <ParentSelect taxonomy={taxonomy} value={parent} top={kind === 'family'} onChange={setParent} />
      </label>
      <label className="grid gap-1">
        <span>
          제목 <code className="text-xs">title</code>
          {kind === 'method' ? ' — 예: 로지스틱 회귀' : ' — 예: 분류'}
        </span>
        <input className="input" value={title} maxLength={TITLE_MAX} onChange={(event) => setTitle(event.target.value)} data-testid="taxonomy-title" />
      </label>
      <IdField
        kind={kind}
        value={text}
        hint={kind === 'family' ? `fam- 뒤의 이름만 적습니다(예: classification)${id ? `. ${id}` : ''}` : '영문 소문자와 하이픈. 여러 문제에 쓰는 알고리즘은 뒤에 문제를 붙입니다(예: random-forest-classifier)'}
        onChange={setText}
      />
      <label className="grid gap-1">
        <span>
          설명 <code className="text-xs">description</code> — {DESCRIPTION_MAX}자 이내 한 줄
        </span>
        <input className="input" value={description} maxLength={DESCRIPTION_MAX} onChange={(event) => setDescription(event.target.value)} data-testid="taxonomy-description" />
      </label>
      {kind === 'method' ? (
        <div className="grid gap-3 sm:grid-cols-2">
          <label className="grid gap-1">
            <span>
              역할 <code className="text-xs">role</code>
            </span>
            <select className="input" value={role} onChange={(event) => setRole(event.target.value)} data-testid="taxonomy-role">
              {vocab.roles.map((item) => (
                <option key={item.key} value={item.key} title={item.description}>
                  {item.label}
                </option>
              ))}
            </select>
          </label>
          {needsProblem ? (
            <label className="grid gap-1">
              <span>
                문제 유형 <code className="text-xs">problem</code>
              </span>
              <select className="input" value={problem} onChange={(event) => setProblem(event.target.value)} data-testid="taxonomy-problem">
                <option value="">고르기</option>
                {vocab.problems.map((item) => (
                  <option key={item.key} value={item.key} title={item.description}>
                    {item.label}
                  </option>
                ))}
              </select>
            </label>
          ) : null}
        </div>
      ) : null}
      <p className="muted text-xs">"작성 중" 상태로 만듭니다. {kind === 'method' ? '나머지 속성은 오른쪽 폼에서 채우고, ' : ''}본문은 데이터베이스 편집기에서 씁니다. 반영한 뒤에는 id를 바꾸지 않습니다.</p>
    </FormDialog>
  );
}

export function MoveNodeDialog({ node, taxonomy, roadmap, onConfirm, onCancel }: { node: TaxonomyNode; taxonomy: Taxonomy; roadmap: RoadmapFile | null; onConfirm: (parent: string | null) => void; onCancel: () => void }) {
  const [parent, setParent] = useState(node.parent);
  return (
    <FormDialog open title={`${node.title} 옮기기`} confirmLabel="옮기기" disabledReason={moveProblem(taxonomy, roadmap, node, parent)} testId="taxonomy-move-dialog" onConfirm={() => onConfirm(parent)} onCancel={onCancel}>
      <label className="grid gap-1">
        <span>넣을 방법군</span>
        <ParentSelect taxonomy={taxonomy} value={parent} top={node.kind === 'family'} onChange={setParent} />
      </label>
      <p className="muted text-xs">파일과 이미지를 함께 옮기고, 이 페이지의 주소를 적은 링크를 고칩니다. id는 그대로라 [[id]] 링크는 바뀌지 않습니다.</p>
    </FormDialog>
  );
}

export function RenameNodeDialog({ node, taxonomy, kb, onConfirm, onCancel }: { node: TaxonomyNode; taxonomy: Taxonomy; kb: KbIndex; onConfirm: (id: string) => void; onCancel: () => void }) {
  const [text, setText] = useState(node.kind === 'family' ? node.id.replace(/^fam-/, '') : node.id);
  const id = fullId(node.kind, text);
  const reason =
    id === node.id
      ? '새 id를 적으세요.'
      : ((id ? idProblem(id, node.kind, taken(kb, node.id)) : 'id를 적으세요.') ??
        (node.kind === 'family' && childrenOf(taxonomy, node.parent).some((item) => item.id !== node.id && menuName(item) === familyFolderName(id)) ? `그 자리에 이름이 같은 폴더(${familyFolderName(id)})가 있습니다.` : null));
  return (
    <FormDialog open title={`${node.title}의 id 바꾸기`} confirmLabel="바꾸기" disabledReason={reason} testId="taxonomy-rename-dialog" onConfirm={() => onConfirm(id)} onCancel={onCancel}>
      <IdField kind={node.kind} value={text} hint={node.kind === 'family' ? 'fam- 뒤의 이름만 적습니다' : '영문 소문자와 하이픈'} onChange={setText} />
      <p className="muted text-xs">아직 반영하지 않은 새 {node.kind === 'family' ? '방법군' : '방법'}이라 옛 id를 남기지 않습니다. 이 묶음에서 이 id를 쓴 링크는 함께 고칩니다.</p>
    </FormDialog>
  );
}
