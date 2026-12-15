// index.html 을 압축해 dist/games/canthold/index.html 을 만든다.
//
//   node build.mjs
//
// 원본은 주석을 그대로 둔다. 밸런스를 왜 그 값으로 잡았는지가 주석에 길게 들어
// 있어서, 압축 안 하고 올리면 그 내용이 개발자도구에서 다 읽히고 전송량도 매번 나간다.
//
// 압축은 주석·공백만 걷어내는 선까지 한다. 식별자 축약이나 태그 생략 같은 건 안 한다 —
// 얻는 바이트보다 깨질 위험이 크다.
//
// 의존성은 두지 않는다. 이 리포는 npm 패키지가 하나도 없는 게 원칙이다.
import { withTowerAssets } from './tools/tower-assets.mjs';
import { readFileSync, writeFileSync, mkdirSync, rmSync, cpSync, existsSync } from 'node:fs';
import { execFileSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = dirname(fileURLToPath(import.meta.url));
const SRC = join(ROOT, 'index.html');
// 대문과 같은 오리진의 경로로 서빙한다 (eastbirdstudio.com/games/canthold/).
// 서브도메인을 따로 두면 Firebase Auth 세션이 갈린다 —
// eastbird-studio/docs/sso-migration.md 의 A안이다.
const GAME_ID = 'canthold';
const OUT_DIR = join(ROOT, 'dist', 'games', GAME_ID);
const OUT = join(OUT_DIR, 'index.html');

// ── JS 주석 제거 ──────────────────────────────────────────────
// 문자열·템플릿·정규식 안의 // 나 /* 를 주석으로 착각하면 안 되므로 한 글자씩 훑는다.
// 정규식 리터럴은 앞 토큰으로 판별한다 — 나눗셈과 구분해야 한다.
function stripJsComments(src) {
  let out = '';
  let i = 0;
  let prev = '';                                  // 직전 의미 있는 문자
  const canBeRegex = () => prev === '' || '(,=:[!&|?{};+-*%~^<>'.includes(prev);

  while (i < src.length) {
    const c = src[i], d = src[i + 1];

    if (c === '/' && d === '/') {                 // 한 줄 주석
      while (i < src.length && src[i] !== '\n') i++;
      continue;
    }
    if (c === '/' && d === '*') {                 // 블록 주석
      i += 2;
      while (i < src.length && !(src[i] === '*' && src[i + 1] === '/')) i++;
      i += 2;
      continue;
    }
    if (c === '"' || c === "'" || c === '`') {    // 문자열·템플릿
      const q = c;
      out += c; i++;
      while (i < src.length) {
        if (src[i] === '\\') { out += src[i] + src[i + 1]; i += 2; continue; }
        out += src[i];
        if (src[i] === q) { i++; break; }
        i++;
      }
      prev = q;
      continue;
    }
    if (c === '/' && canBeRegex()) {              // 정규식 리터럴
      let j = i + 1, inClass = false, ok = false;
      while (j < src.length) {
        const e = src[j];
        if (e === '\\') { j += 2; continue; }
        if (e === '[') inClass = true;
        else if (e === ']') inClass = false;
        else if (e === '/' && !inClass) { ok = true; break; }
        else if (e === '\n') break;
        j++;
      }
      if (ok) {
        while (j + 1 < src.length && /[a-z]/.test(src[j + 1])) j++;
        out += src.slice(i, j + 1);
        prev = '/';
        i = j + 1;
        continue;
      }
    }

    out += c;
    if (!/\s/.test(c)) prev = c;
    i++;
  }
  return out;
}

// 줄 앞뒤 공백을 걷고 빈 줄을 없앤다. 줄바꿈은 남긴다 —
// 세미콜론 없이 끝나는 줄이 있어서 전부 한 줄로 붙이면 위험하다.
const squeezeLines = s => s.split('\n').map(l => l.trim()).filter(Boolean).join('\n');

function build() {
  const html = withTowerAssets(readFileSync(SRC, 'utf8'));

  const scriptStart = html.indexOf('<script>');
  const scriptEnd = html.indexOf('</' + 'script>');
  if (scriptStart < 0 || scriptEnd < 0) throw new Error('script 블록을 못 찾았다');
  const js = html.slice(scriptStart + '<script>'.length, scriptEnd);

  const styleStart = html.indexOf('<style>');
  const styleEnd = html.indexOf('</style>');
  if (styleStart < 0 || styleEnd < 0) throw new Error('style 블록을 못 찾았다');
  const css = html.slice(styleStart + '<style>'.length, styleEnd);

  const minJs = squeezeLines(stripJsComments(js));
  const minCss = squeezeLines(css.replace(/\/\*[\s\S]*?\*\//g, ''))
    .replace(/\s*([{}:;,])\s*/g, '$1');

  let out = html.slice(0, styleStart + '<style>'.length) + minCss + html.slice(styleEnd);
  const s2 = out.indexOf('<script>'), e2 = out.indexOf('</' + 'script>');
  out = out.slice(0, s2 + '<script>'.length) + minJs + out.slice(e2);
  out = out.replace(/<!--[\s\S]*?-->/g, '').split('\n').map(l => l.trimEnd()).join('\n');

  mkdirSync(OUT_DIR, { recursive: true });
  writeFileSync(OUT, out);
  copyAssets();
  return { html, out, minJs };
}

// ── 아이콘·manifest ───────────────────────────────────────────
// index.html 의 <head> 가 './manifest.webmanifest' 와 './icons/…' 를 상대 경로로
// 가리킨다. 압축본은 dist/games/canthold/ 에 놓이므로 그 옆에 같이 있어야 한다.
// **안 옮기면 아무 에러도 안 난다** — 페이지는 멀쩡히 뜨고 홈 화면 추가만 조용히
// 기본 아이콘으로 떨어진다. 그래서 아래 verify 가 참조를 실제로 대조한다.
//
// **SVG 원본은 안 옮긴다.** 거기엔 왜 그 모티프인지·왜 그 크기인지가 주석으로 길게
// 들어 있는데, index.html 을 압축해 내보내는 이유와 정확히 같은 이유로 배포할 것이
// 아니다. manifest 도 <link> 도 PNG 만 가리키므로 빠져도 웹에서는 티가 안 난다.
function copyAssets() {
  // **먼저 비운다.** dist 는 실행 사이에 안 지워지므로, 안 비우면 지난 빌드가 남긴
  // 사본이 그대로 남는다. 그러면 icons/ 에서 파일을 지워도 로컬 빌드는 멀쩡히
  // 통과하고(옛 사본이 자리를 지킨다) CI 의 깨끗한 클론에서만 터진다.
  // 아래 verify 의 참조 검사도 그 옛 사본을 보고 속는다 — 실제로 속았다.
  rmSync(join(OUT_DIR, 'icons'), { recursive: true, force: true });
  cpSync(join(ROOT, 'icons'), join(OUT_DIR, 'icons'), {
    recursive: true,
    filter: (src) => {
      const name = src.slice(src.lastIndexOf('/') + 1);
      if (name.startsWith('.')) return false;              // 도구가 남긴 .DS_Store 가 배포된 적이 있다
      return !src.endsWith('.svg');
    },
  });
  writeFileSync(join(OUT_DIR, 'manifest.webmanifest'),
    readFileSync(join(ROOT, 'manifest.webmanifest')));

  rmSync(join(OUT_DIR, 'assets', 'sprites'), { recursive: true, force: true });
  cpSync(join(ROOT, 'assets', 'sprites'), join(OUT_DIR, 'assets', 'sprites'), {
    recursive: true,
    filter: src => !src.slice(src.lastIndexOf('/') + 1).startsWith('.'),
  });
  cpSync(join(ROOT, 'assets', 'terrain'), join(OUT_DIR, 'assets', 'terrain'), {
    recursive: true,
    filter: src => !src.slice(src.lastIndexOf('/') + 1).startsWith('.'),
  });
}

// ── 검사 ──────────────────────────────────────────────────────
// 압축본이 문법으로 성립하는지, 그리고 게임이 성립하는 데 필요한 값이
// 살아남았는지 확인한다. 압축이 조용히 무언가를 먹으면 여기서 걸려야 한다.
function verify({ html, out, minJs }) {
  // 검사용 임시 파일은 자산 폴더에 남기면 그대로 배포된다
  const tmp = join(OUT_DIR, '.check.mjs');
  writeFileSync(tmp, minJs);
  try { execFileSync(process.execPath, ['--check', tmp], { stdio: 'pipe' }); }
  finally { rmSync(tmp, { force: true }); }

  const must = [
    'STAGES', 'SPR', 'loadStage', 'mergeTowers', 'summon', 'canPlace',
    'requestAnimationFrame(frame)', '이번 웨이브는 못 막습니다', 'cant-hold-progress',
    // 동적 import 주소는 문자열 안에 // 가 들어 있다. 주석 제거가 이걸 먹으면
    // 로그인이 통째로 죽는데 화면에는 아무 표시도 안 난다.
    'https://www.gstatic.com/firebasejs/', 'eastbirdstudio-abfb5', 'games/canthold/saves',
    'snapshotRun', 'restoreRun', 'mergeBundle',
    // 처치 연출은 없어져도 게임이 돌아가서 배포 뒤에나 눈치챈다
    'spawnKillFx', 'drawParticles',
    // 사운드는 그보다 더 안 잡힌다. tools/verify-build.mjs 는 pointerdown 을 한 번도
    // 안 보내서 오디오를 아예 안 여는데, 소리는 그 제스처 없이는 원리적으로 안 난다 —
    // 즉 압축본이 사운드를 통째로 잃어도 렌더 비교가 두 페이지에서 똑같이 조용하다.
    // 여기가 유일한 그물이다.
    'sfxUnlock', 'bgmTick', 'BGM_THEMES',
  ];
  const missing = must.filter(k => !out.includes(k));
  if (missing.length) throw new Error('압축본에서 사라진 것: ' + missing.join(', '));

  // 도트가 통째로 날아가면 게임이 아니라 회색 사각형이 된다
  const dots = (out.match(/'[.01234]{32}'/g) || []).length;
  if (dots < 480) throw new Error('도트 줄이 모자란다: ' + dots);

  // 홈 화면 자산. **이름 목록을 여기 박아 두지 않는다** — 그러면 파일 이름을 바꿀 때
  // 이 목록만 안 고쳐도 통과하거나, 반대로 목록이 늘 뒤처진다. 압축본과 manifest 가
  // **실제로 가리키는 주소**를 긁어서 그게 배포 폴더에 있는지만 본다.
  // (아이콘은 게임 화면에 안 나오므로 렌더 비교로는 절대 안 잡히는 구멍이다.)
  const refs = new Set();
  for (const m of out.matchAll(/(?:href|src)="\.\/([^"]+)"/g)) refs.add(m[1]);
  const mf = JSON.parse(readFileSync(join(OUT_DIR, 'manifest.webmanifest'), 'utf8'));
  for (const ic of mf.icons) refs.add(ic.src);
  const gone = [...refs].filter(p => !existsSync(join(OUT_DIR, p)));
  if (gone.length) throw new Error('배포 폴더에 없는 참조: ' + gone.join(', '));

  // 스프라이트 주소는 HTML 태그가 아니라 JS 안에서 Image.src 로 들어가므로 위의
  // href/src 긁기로는 못 잡힌다. 빌드가 PNG 폴더를 빼먹어도 첫 화면은 도트 fallback
  // 으로 멀쩡해 보여 배포 뒤까지 숨는다 — 실제 런타임 주소를 긁어 파일까지 대조한다.
  const spriteRefs = [...out.matchAll(/['`]((?:assets\/sprites\/)[^'`]+\.png)['`]/g)]
    .map(m => m[1]);
  if (spriteRefs.length !== 2) {
    throw new Error('스프라이트 디렉터리 참조가 2개가 아니다: ' + spriteRefs.join(', '));
  }
  const spriteNames = {
    towers: ['shredder', 'eroder', 'frost', 'mortar', 'marksman', 'arc', 'mint'],
    enemies: ['grunt', 'armored', 'warded', 'swift', 'regen', 'immune', 'swarm', 'elite'],
  };
  const spriteFiles = ['towers', 'enemies'].flatMap(group => {
    const template = spriteRefs.find(p => p.includes(`/${group}/`));
    if (!template) throw new Error('스프라이트 경로 누락: ' + group);
    return spriteNames[group].flatMap(name => {
      const base = template.replace('${key}', name);
      return group === 'enemies'
        ? [base, base.replace('.png','-side.png'), base.replace('.png','-up.png')]
        : [base];
    });
  });
  const missingSprites = spriteFiles.filter(p => !existsSync(join(OUT_DIR, p)));
  if (missingSprites.length) throw new Error('배포 폴더에 없는 스프라이트: ' + missingSprites.join(', '));
  const terrainFiles = [...out.matchAll(/['"](assets\/terrain\/[^'"]+\.png)['"]/g)].map(m => m[1]);
  if (new Set(terrainFiles).size !== 9 || terrainFiles.some(p => !existsSync(join(OUT_DIR, p))))
    throw new Error('배포용 지형 PNG 누락: ' + terrainFiles.join(', '));

  // 참조를 긁는 검사만으로는 **링크를 통째로 지운 경우**를 못 잡는다 — 참조가
  // 없으니 대조할 것도 없어서 조용히 통과한다. 홈 화면 추가에 반드시 있어야 하는
  // 네 줄은 따로 못 박는다.
  const head = [
    ['name="theme-color"',      'theme-color'],
    ['rel="manifest"',          'manifest 링크'],
    ['rel="icon"',              'favicon 링크'],
    ['rel="apple-touch-icon"',  'apple-touch-icon 링크'],
  ].filter(([needle]) => !out.includes(needle)).map(([, name]) => name);
  if (head.length) throw new Error('압축본의 <head> 에서 사라진 것: ' + head.join(', '));

  // PNG 는 icons/icon.svg 에서 굽는다. **원본만 고치고 tools/icons.mjs 를 안 돌리면
  // 아무 에러도 안 나고 옛 그림이 그대로 배포된다.** 생성물에 찍힌 원본 지문을 다시
  // 계산해 대조해서 그 한 가지를 막는다. (지문이 맞다 = 마지막 실행이 지금의 icon.svg
  // 를 봤다 = 그때 PNG 여섯 장도 같이 다시 구워졌다.)
  const svg = readFileSync(join(ROOT, 'icons', 'icon.svg'), 'utf8');
  const want = createHash('sha256').update(svg).digest('hex').slice(0, 16);
  const got = /src-sha: ([0-9a-f]+)/.exec(
    readFileSync(join(ROOT, 'icons', 'icon-maskable.svg'), 'utf8'));
  if (!got) throw new Error('icons/icon-maskable.svg 에 src-sha 가 없다. node tools/icons.mjs 를 돌려라');
  if (got[1] !== want) {
    throw new Error(
      `아이콘이 원본보다 낡았다 (icon.svg ${want} vs 생성물 ${got[1]}).\n` +
      '  icons/icon.svg 를 고쳤으면 `node tools/icons.mjs` 를 다시 돌려라.');
  }

  const before = Buffer.byteLength(html), after = Buffer.byteLength(out);
  return { before, after, cut: (1 - after / before) * 100 };
}

const built = build();
const r = verify(built);
console.log(
  `dist/games/${GAME_ID}/index.html  ${(r.before / 1024).toFixed(1)}KB → ${(r.after / 1024).toFixed(1)}KB` +
  `  (${r.cut.toFixed(1)}% 감소)`);
