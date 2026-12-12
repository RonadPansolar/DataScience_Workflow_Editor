# 바뀐 점

편집기 판은 `MAJOR.MINOR.PATCH`로 매깁니다(로드맵 편집기 정책안 22.1). 기본 단축키가 바뀌면 여기에 적습니다.

## 0.1.0 (만드는 중)

1단계 웹앱 골격(계획 7절)

- 정적 웹앱 뼈대: Vite 8, React 19, Tailwind CSS 4, TypeScript 6. 상대 주소 빌드, 주소의 # 뒤로 화면 이동
- PWA: 한 번 연 뒤에는 인터넷 없이 열림, 새 판 안내
- 불러오기: GitHub(API 2번 + raw 주소, Git blob SHA 대조)와 저장소 zip(설명의 커밋 SHA)
- 원본 묶음과 원문 보관소(IndexedDB `dsl-editor`), 묶음 지문, 영구 저장 요청
- 작업 보관 파일 내보내기·가져오기(`kind: "dsl.work-archive"`)
- 안전: `<meta>` CSP, zip 검사 층(개수·크기 상한, 경로, 같은 이름, 링크, 암호화, 겹침, CRC)
- 오늘의 토막상식 60개(`data/tips.json`)와 Zod 스키마 검사, 주 1회 링크 점검
- GitHub Actions: 시험, Pages 배포, 릴리스(빌드 zip과 SHA-256), 매일 라이브러리 추적
