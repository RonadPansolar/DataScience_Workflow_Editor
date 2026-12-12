import { z } from 'zod';

// Zod는 빠른 검사를 위해 new Function을 쓸 수 있는지 시험해 보는데, 엄격한 CSP(정책 12.11)에서는
// 이 시험 자체가 위반 보고를 남깁니다. 편집기는 eval을 막으므로 그 경로를 끕니다(검사 결과는 같음).
z.config({ jitless: true });
