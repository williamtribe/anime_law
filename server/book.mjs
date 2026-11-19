// 교재 재구성 엔진(설계 단계): 깨끗한 스캔 한 쪽 → 판례 머리줄·본문·굵은 구절·각주·조문·기출 표시 블록 → 회독(가리기) 단위
// 역할 나누기:
//   코드  tesseract(kor, 300dpi)로 글자와 상자를 읽고, 파란 머리줄·획 두께(굵기)·진한 파란 상자(기출 표시)·쪽 아래(각주)로 블록을 나눈다(tools/book_parse.py)
//   AI    쪽 이미지와 코드 결과를 함께 보고 ① 굵은 구절 경계 ② 블록 종류 ③ 도표 쪽 여부만 고친다. 글자는 다시 쓰지 않고 코드 글 안의 위치만 고른다.
//   검사  코드가 AI의 구절이 블록 글에 그대로 있는지 확인하고, 판례 머리줄의 사건번호·선고일을 법제처 판결문과 맞춘다.
// 시제품(교재 56–71쪽): 판례 머리줄 43개 모두, 사건번호 43개 모두 읽음, 기출 표시 18개, 교재 속 사건번호가 모두 앱 장면에 있음.

const S = (p, r = Object.keys(p)) => ({ type: 'object', additionalProperties: false, required: r, properties: p });
const str = { type: 'string' };
export const BOOK_SCHEMA = S({
  blocks: { type: 'array', items: S({ id: str, kind: { type: 'string', enum: ['case', 'text', 'article', 'foot', 'figure', 'heading', 'pagefoot'] }, bold: { type: 'array', items: str } }) },
  figure: { type: 'boolean' },
  notes: { type: 'array', items: str }
});

export const BOOK_RULES = [
  { r: '<블록>의 글은 OCR이 읽은 글이에요. 글을 고치거나 다시 쓰지 말고, 블록마다 종류(kind)와 굵은 구절(bold)만 정해요.', why: '글자는 tesseract가 깨끗한 스캔에서 거의 완벽히 읽는다. AI가 글을 다시 쓰면 원문이 바뀔 위험만 생긴다.' },
  { r: 'bold에는 이미지에서 굵게 인쇄된 구절을 블록 글에서 글자 그대로 옮겨 적어요. 한 구절은 끊기지 않은 굵은 글씨 한 덩어리예요.', why: '굵은 구절이 가리기(회독) 단위다. 코드가 그 구절이 블록 글에 그대로 있는지 확인한다.' },
  { r: 'kind: 파란 "대법원 … 선고 … 판결 [사건명]" 줄은 case, 네모 상자 속 조문은 article, 쪽 아래 작은 글씨의 번호 붙은 줄은 foot, 쪽 번호·장 이름은 pagefoot, 화살표·표·도식은 figure예요.', why: '판례 머리줄이 판례 카드·앱 장면과 잇는 열쇠다.' },
  { r: '도표·화살표가 있는 쪽은 figure=true로 두고, 글 순서가 엉킨 블록은 notes에 블록 번호와 함께 적어요. 순서를 짐작해서 바로잡지 않아요.', why: '도표 쪽은 OCR 글 순서가 엉킨다. 짐작으로 바로잡으면 틀린 연결이 생긴다. 사람이 볼 목록으로 남긴다.' },
  { r: '손글씨·형광펜은 교재 글이 아니에요. 블록 글에 섞여 있으면 notes에 적어요.', why: '필기는 따로(깨끗한 판과 필기 판의 차이로) 옮긴다.' }
];
export const BOOK_SYSTEM = `수험 교재 스캔 한 쪽을 회독 화면용 블록으로 나누는 일을 도와요. 쪽 이미지와, 코드가 OCR로 읽어 나눈 <블록>(번호·종류·글)을 줘요.

규칙
${BOOK_RULES.map(x => '- ' + x.r).join('\n')}`;

// 코드 검사: AI가 고른 굵은 구절이 블록 글에 그대로 있는가
export function boldCheck(blocks, ai) {
  const byId = new Map(blocks.map(b => [b.id, b.text.replace(/\*\*/g, '')]));
  return (ai.blocks || []).map(b => ({ id: b.id, kind: b.kind, bold: (b.bold || []).map(s => ({ s, ok: (byId.get(b.id) || '').includes(s) })) }));
}
