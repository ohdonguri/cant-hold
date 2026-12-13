// ../index.html 에서 토스판 index.html 을 만든다.
//
// 예전에 형제 리포(fruit-smash)는 토스판이 웹판을 복사해 손으로 고친 별개 파일이었다.
// 그래서 웹판만 고쳐 나가는 동안 토스판이 8월 5일자에 멈췄고, 뒤늦게 보니 등급분류번호
// 표시도 없고 내려놓은 완벽한 타격이 거기서는 살아 있었다. **게임을 두 벌 두면 반드시
// 갈린다.** 여기도 같은 규칙을 쓴다 — 게임은 `../index.html` 한 벌뿐이고, 이 스크립트가
// 그걸 그대로 가져와 **토스에 없는 것만** 걷어낸다.
//
//   1. 웹 저장·계정 절 → 토스 기기 저장소와 연결한다
//   2. manifest 링크                      →  미니앱에는 홈 화면 추가가 없다
//   3. favicon · apple-touch-icon 링크    →  토스는 콘솔에 올린 아이콘을 쓴다.
//                                            게다가 toss/ 옆에 icons/ 가 없어서
//                                            vite 가 참조를 못 풀고 빌드가 죽는다
//   4. 토스 런타임(./toss.js) 삽입        →  광고·화면 적응·기록 복구
//   5. 인트로의 빈 버전 자리              →  채널 버전을 찍는다. 기기에는 콘솔이 없어서
//                                            QR 로 켠 판이 어느 판인지 화면에서만 갈린다
//
// **서비스워커는 애초에 없다.** cant-hold 는 등록 코드가 한 줄도 없어서 걷어낼 것이
// 없다 — 아래 남으면 안 되는 목록이 그 사실을 계속 확인한다.
//
// 표식을 못 찾으면 **조용히 넘어가지 않고 멈춘다.** 웹판 구조가 바뀐 것이고, 그대로
// 두면 구글 로그인 코드가 토스 번들에 섞여 들어간다.
//
//   node sync.mjs            생성
//   node sync.mjs --check    지금 파일이 최신인지만 확인 (안 고침)

import { readFileSync, writeFileSync, existsSync, readdirSync, mkdirSync, rmSync, cpSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { dirname, join } from 'node:path';

const here = dirname(fileURLToPath(import.meta.url));
const SRC = join(here, '..', 'index.html');
const OUT = join(here, 'index.html');
const SPRITES_SRC = join(here, '..', 'assets', 'sprites');
const SPRITES_OUT = join(here, 'public', 'assets', 'sprites');
const TERRAIN_SRC = join(here, '..', 'assets', 'terrain');
const TERRAIN_OUT = join(here, 'public', 'assets', 'terrain');

function filesUnder(dir, prefix = '') {
  if (!existsSync(dir)) return [];
  return readdirSync(dir, { withFileTypes: true }).flatMap(entry => {
    const rel = prefix ? join(prefix, entry.name) : entry.name;
    return entry.isDirectory() ? filesUnder(join(dir, entry.name), rel) : [rel];
  }).sort();
}

function spriteDrift(src = SPRITES_SRC, out = SPRITES_OUT) {
  const srcFiles = filesUnder(src);
  const outFiles = filesUnder(out);
  if (srcFiles.join('\n') !== outFiles.join('\n')) return true;
  return srcFiles.some(rel =>
    !readFileSync(join(src, rel)).equals(readFileSync(join(out, rel))));
}

let s = readFileSync(SRC, 'utf8');

// 표식 하나를 찾는다. 못 찾거나 여러 번 나오면 멈춘다 — 여러 번 나오면 어느 쪽을
// 자를지가 실행마다 달라지는 것이 아니라 **처음 것만 잘려** 나머지가 조용히 남는다.
function findOnce(needle, label) {
  const at = s.indexOf(needle);
  if (at < 0) throw new Error(`${label} 표식을 못 찾았다: ${needle}`);
  if (s.indexOf(needle, at + 1) >= 0) throw new Error(`${label} 표식이 여러 번 나온다: ${needle}`);
  return at;
}

// 게임의 v3 직렬화·이전·병합 규칙은 유지한다. 토스에서만 저장 입출력을 교체한다.
const startAt = findOnce('function loadLocal() {', '웹 저장 시작');
const accountAt = findOnce('// 계정 (선택)', '계정 절 머리');
const endAt = findOnce('// ── 스테이지 선택 ─', '스테이지 선택 절 머리');
if (!(startAt < accountAt && accountAt < endAt)) throw new Error('저장 절 위치를 확인해야 한다');

const STUB = `// toss.js에서 토스 네이티브 저장소와 웹뷰를 함께 연결한다.
const tossGame = {
  key: SAVE_KEY, version: SAVE_VERSION, count: STAGES.length,
  current: saveBundle, merge: mergeBundle,
  apply(bundle) {
    savedRun = null;
    applyBundle(bundle);
  },
  save: null, onTap: null,
};
function persist() { return tossGame.save?.(); }

const CLOUD_UI = false;
const cloud = { ready: false, user: null, busy: false, msg: '', ok: null };
const cloudLoading = null;
function cloudPreload() {}
function cloudToggle() {}

`;
s = s.slice(0, startAt) + STUB + s.slice(endAt);

// SDK 모듈이 두 저장소를 확인하는 동안 첫 플레이를 시작하지 않는다.
function replaceOnce(needle, replacement) {
  findOnce(needle, needle);
  s = s.replace(needle, () => replacement);
}
replaceOnce('applyBundle(loadLocal());', 'canvas.inert = true;');
const tap = 'function stageTap(px, py) {';
replaceOnce(tap, tap + '\n  if (tossGame.onTap?.(px, py)) return;');
const title = 'ctx.fillText(`${r.i + 1}. ${r.def.name}`, r.x + 16, r.y + 12);';
replaceOnce(title, title + `
    if (cleared[r.i]) {
      ctx.save();
      ctx.fillStyle = '#7ee787';
      ctx.font = '600 12px system-ui, sans-serif';
      ctx.textAlign = 'right';
      ctx.fillText('클리어', r.x + r.w - 16, r.y + 14);
      ctx.restore();
    }`);

// ── 2) manifest 링크 ─────────────────────────────────────────
const MANIFEST = '<link rel="manifest" href="./manifest.webmanifest">\n';
if (!s.includes(MANIFEST)) throw new Error('manifest 링크를 못 찾았다');
s = s.replace(MANIFEST, '');

// ── 3) 홈 화면 아이콘 링크 ───────────────────────────────────
// vite 가 <link href="./icons/…"> 를 자산으로 풀려고 하는데 toss/ 옆에는 icons/ 가
// 없다. 남겨 두면 빌드가 "Failed to resolve" 로 죽는다.
for (const rel of ['icon', 'apple-touch-icon']) {
  const re = new RegExp(`<link rel="${rel}"[^>]*>\\n`);
  if (!re.test(s)) throw new Error(`${rel} 링크를 못 찾았다`);
  s = s.replace(re, '');
}

// ── 4) 토스 런타임 ───────────────────────────────────────────
// **게임 스크립트 뒤에 붙인다.** type="module" 이라 어차피 defer 로 게임보다 늦게
// 돌지만, 파일 순서까지 뒤로 두어야 「첫 <script> 는 게임」이라는 규칙이 안 흔들린다.
const GAME_END = '</script>\n<!-- ══';
findOnce(GAME_END, '게임 스크립트의 끝(EASTBIRD 인트로 블록 바로 앞)');
s = s.replace(GAME_END,
  '</script>\n'
  + '<!-- 토스 런타임. 광고와 화면 적응만 한다 — 게임 코드는 한 줄도 안 건드린다.\n'
  + '     vite 가 npm 의존성을 번들에 묶으려면 별도 파일이어야 해서 인라인이 아니다. -->\n'
  + '<script type="module" src="./toss.js"></script>\n'
  + '<!-- ══');

// ── 5) 빌드 도장 ─────────────────────────────────────────────
// **기기에는 콘솔이 없다.** QR 로 켠 판이 방금 올린 것인지 예전 것인지 화면에서 가릴
// 방법이 없으면 「고쳤는데 안 보인다」와 「예전 판을 켰다」를 못 나눈다 — 실제로 그
// 구분이 안 돼서 배포 한 사이클을 태웠다(`toss.js` 의 `AD_DEBUG` 와 같은 사정).
//
// 웹판은 이 자리가 **빈 채로** 있고 인트로 스크립트가 그것을 걷는다. 채우는 것은
// 여기뿐이라, 화면에 버전이 보이면 그것은 반드시 토스판이다.
const VER_SLOT = '<p class="ebVer"></p>';
findOnce(VER_SLOT, '버전 도장 자리');
const version = JSON.parse(readFileSync(join(here, 'package.json'), 'utf8')).version;
s = s.replace(VER_SLOT, `<p class="ebVer">v${version}</p>`);

// ── 남으면 안 되는 것들 ──────────────────────────────────────
// 하나라도 걸리면 위 잘라내기가 어긋난 것이다.
for (const [needle, why] of [
  ['firebasejs', '구글 인증·Firestore SDK'],
  ['gstatic.com', '구글 CDN'],
  ['FIREBASE_CONFIG', 'Firebase 설정'],
  ['signInWithPopup', '구글 로그인'],
  ['games/canthold/saves', 'Firestore 세이브 경로'],
  ['serviceWorker', '서비스워커'],
  ['manifest.webmanifest', 'manifest'],
  ['apple-touch-icon', '홈 화면 아이콘 링크'],
]) {
  if (s.includes(needle)) throw new Error(`토스판에 ${why} 가 남았다 (${needle})`);
}

// 반대쪽도 본다. 잘라내기가 너무 많이 먹으면 게임이 통째로 사라지는데, 위 목록만으로는
// 그게 전부 통과로 보인다.
for (const [needle, why] of [
  ['requestAnimationFrame(frame)', '게임 루프'],
  ['이번 웨이브는 못 막습니다', '제목'],
  ['cant-hold-progress', '세이브 키'],
  ['const CLOUD_UI = false', '계정 스텁'],
  ['./toss.js', '토스 런타임'],
  ['ebIntro', 'EASTBIRD 인트로'],
  ['class="ebVer">v', '빌드 도장'],
]) {
  if (!s.includes(needle)) throw new Error(`토스판에서 ${why} 가 사라졌다 (${needle})`);
}

// 토스에서 남긴 이름이 웹판 쪽 쓰임과 어긋나면 토스판이 부팅에서
// ReferenceError 로 죽는다. 그런데 위 「있어야 한다」 목록만으로는 **스텁 자기 자신이
// 그 이름을 갖고 있으니 통과**다. 그래서 쓰임의 **개수**를 본다 — 스텁 밖에서
// 최소 셋(STAGE_TAIL_H · 로그인 줄 그리기 · stageTap)이 CLOUD_UI 를 봐야 한다.
// (지금은 5 이상이다.)
const uses = s.split('CLOUD_UI').length - 1;
if (uses < 5) throw new Error(
  `CLOUD_UI 쓰임이 ${uses} 개뿐이다 — 웹판에서 이 이름이 바뀌었거나 로그인 줄의 가림이 풀렸다`);

if (process.argv.includes('--check')) {
  const cur = existsSync(OUT) ? readFileSync(OUT, 'utf8') : '';
  if (cur !== s) {
    console.error('toss/index.html 이 웹판과 어긋나 있다. `node toss/sync.mjs` 로 다시 만들 것.');
    process.exit(1);
  }
  if (spriteDrift() || spriteDrift(TERRAIN_SRC, TERRAIN_OUT)) {
    console.error('toss/public 스프라이트가 웹판과 어긋나 있다. `node toss/sync.mjs` 로 다시 만들 것.');
    process.exit(1);
  }
  console.log('toss/index.html 최신');
} else {
  writeFileSync(OUT, s);
  rmSync(SPRITES_OUT, { recursive: true, force: true });
  mkdirSync(dirname(SPRITES_OUT), { recursive: true });
  cpSync(SPRITES_SRC, SPRITES_OUT, {
    recursive: true,
    filter: src => !src.slice(src.lastIndexOf('/') + 1).startsWith('.'),
  });
  rmSync(TERRAIN_OUT, { recursive: true, force: true });
  cpSync(TERRAIN_SRC, TERRAIN_OUT, { recursive: true });
  // **바이트로 잰다.** `s.length` 는 UTF-16 글자 수라 한글이 1 로 세어져서, 같은
  // 자를 두 쪽에 대면 실제로는 5KB 만 줄었는데 100KB 가 줄어든 것처럼 보인다.
  const kb = (n) => (n / 1024).toFixed(0);
  console.log(`  토스판 index.html 생성  ${kb(Buffer.byteLength(s))}KB`
    + `  (웹판 ${kb(readFileSync(SRC).length)}KB 에서)`);
}
