// Run locally. Only the verification key belongs in the game and repository.
import { createPrivateKey, createPublicKey, generateKeyPairSync, sign } from 'node:crypto';
import { existsSync, readFileSync, writeFileSync, realpathSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { createRequire } from 'node:module';

const privateFile = process.env.CANTHOLD_RECOVERY_KEY || fileURLToPath(new URL('../canthold-recovery.keystore', import.meta.url));
const publicFile = new URL('../toss/recovery-public.json', import.meta.url);

export function issueCode(key, player, stage, now = Date.now()) {
  if (!/^[0-9A-F]{16}$/.test(player) || !Number.isInteger(stage) || stage < 1 || stage > 999) {
    throw Error('복구 ID와 마지막으로 클리어한 스테이지 번호를 확인하세요.');
  }
  const until = Math.floor(now / 1000) + 7 * 86400;
  const message = ['canthold', 'CH1', player, stage, until].join('.');
  const signature = sign('sha256', Buffer.from(message), {key, dsaEncoding: 'ieee-p1363'});
  return ['CH1', stage, until, signature.toString('base64url')].join('.');
}

function main([player, count]) {
  if (player === 'init') {
    if (existsSync(publicFile) || existsSync(privateFile)) throw Error('기존 키를 덮어쓸 수 없습니다.');
    const pair = generateKeyPairSync('ec', {namedCurve:'prime256v1'});
    writeFileSync(privateFile, pair.privateKey.export({type:'pkcs8', format:'pem'}), {mode:0o600, flag:'wx'});
    writeFileSync(publicFile, JSON.stringify(pair.publicKey.export({format:'jwk'}), null, 2) + '\n', {flag:'wx'});
    console.log('발급 키를 생성했습니다. 개인 키는 따로 백업하고 공개 키만 커밋하세요.');
    return;
  }
  const stage = Number(count);
  const { load } = createRequire(import.meta.url)('./sim.js');
  if (!player || !Number.isInteger(stage) || stage < 1 || stage > load().STAGES.length) {
    throw Error('사용법  node tools/toss-recovery.mjs <복구ID> <클리어한 스테이지 번호>');
  }
  if (!existsSync(privateFile)) throw Error('발급용 개인 키가 없습니다. CANTHOLD_RECOVERY_KEY 경로를 확인하세요.');
  const key = createPrivateKey(readFileSync(privateFile));
  const actual = createPublicKey(key).export({format:'jwk'});
  const pub = JSON.parse(readFileSync(publicFile, 'utf8'));
  if (actual.x !== pub.x || actual.y !== pub.y) throw Error('게임에 등록한 공개 키와 맞지 않습니다.');
  console.log(issueCode(key, player.toUpperCase().replace(/[-\s]/g,''), stage));
}
if (process.argv[1] && realpathSync(process.argv[1]) === realpathSync(fileURLToPath(import.meta.url))) {
  try { main(process.argv.slice(2)); }
  catch (error) { console.error(error.message); process.exitCode = 1; }
}
