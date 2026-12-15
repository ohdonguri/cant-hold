import { createProgress } from './progress.js';
import { recoveryGesture, recoveryId, verifyCode } from './recovery.js';
import publicKey from './recovery-public.json';
import './recovery.css';

function notice(text) {
  let node = document.querySelector('.progress-notice');
  if (!node) {
    node = document.createElement('div');
    node.className = 'progress-notice';
    node.setAttribute('role', 'status');
    document.body.append(node);
  }
  node.textContent = text;
  clearTimeout(node._timer);
  node._timer = setTimeout(() => node.remove(), 4300);
}

function showRecovery(game, store, user) {
  if (document.querySelector('.progress-panel[open]')) return;
  const panel = document.createElement('dialog');
  panel.className = 'progress-panel';
  panel.setAttribute('aria-labelledby', 'progress-title');
  panel.innerHTML = `
    <form>
      <header>
        <h2 id="progress-title">진행 기록 복구</h2>
        <button type="button" class="close">닫기</button>
      </header>
      <section>
        <p>운영자에게 복구 ID와 마지막으로 깬 스테이지 번호를 보내세요.</p>
        <label for="progress-id">복구 ID</label>
        <div class="id-row">
          <input id="progress-id" readonly placeholder="확인 중…" />
          <button type="button" class="copy" disabled>복사</button>
        </div>
        <label for="progress-code">복구 코드</label>
        <textarea id="progress-code" rows="3" maxlength="220" autocapitalize="none" spellcheck="false"
          autocorrect="off" autocomplete="off" placeholder="운영자에게 받은 코드를 붙여 넣으세요."></textarea>
      </section>
      <p role="status" aria-live="polite"></p>
      <button class="confirm" type="submit" disabled>코드 확인</button>
    </form>`;
  document.body.append(panel);
  const get = s => panel.querySelector(s);
  const idField = get('input'), code = get('textarea'), status = get('[role=status]');
  const confirm = get('.confirm'), close = get('.close'), copy = get('.copy');
  let preview = 0;
  let busy = false;
  function report(text, error = false) {
    status.textContent = text;
    status.classList.toggle('error', error);
  }
  close.onclick = () => panel.close();
  panel.oncancel = event => { if (busy) event.preventDefault(); };
  panel.onclose = () => panel.remove();
  panel.onkeydown = event => event.stopPropagation();
  panel.showModal();
  copy.onclick = async () => {
    try {
      await navigator.clipboard.writeText(idField.value);
      report('복구 ID를 복사했습니다.');
    } catch {
      idField.focus();
      idField.select();
      report('선택된 ID를 길게 눌러 복사하세요.');
    }
  };
  let id;
  async function identify() {
    let timer;
    try {
      const identity = await Promise.race([user.getAnonymousKey(), new Promise((_, reject) => {
        timer = setTimeout(() => reject(Error()), 5000);
      })]);
      if (identity?.type !== 'HASH') throw Error();
      id = await recoveryId(identity.hash);
      idField.value = id;
      confirm.disabled = copy.disabled = false;
    } catch {
      idField.placeholder = '조회 실패';
      report('토스 계정을 확인하지 못했습니다. 토스에서 다시 열어 주세요.', true);
    } finally { clearTimeout(timer); }
  }
  identify();
  code.oninput = () => {
    preview = 0;
    confirm.textContent = '코드 확인';
    report('');
  };
  get('form').onsubmit = async event => {
    event.preventDefault();
    if (!id || busy) return;
    busy = code.readOnly = confirm.disabled = close.disabled = copy.disabled = true;
    try {
      const through = await verifyCode(code.value, id, publicKey, game.count);
      if (preview !== through) {
        preview = through;
        confirm.textContent = through + '스테이지까지 복구';
        report('기존 클리어 기록과 이어하기는 그대로 유지됩니다.');
        return;
      }
      confirm.textContent = '저장 중…';
      const result = await store.restore(through);
      if (!result.local && !result.native) {
        confirm.textContent = '저장 다시 시도';
        report('저장하지 못했습니다. 연결과 저장 공간을 확인하고 다시 시도하세요.', true);
        return;
      }
      get('section').hidden = confirm.hidden = true;
      const next = game.current().unlocked;
      report(through + '스테이지까지 복구했습니다. ' + next + '스테이지까지 열렸습니다.' +
        (result.native && result.local ? '' : ' 두 저장소 중 한 곳에만 저장됐습니다.'));
    } catch (error) {
      report(error.message || '코드를 확인하지 못했습니다.', true);
    } finally {
      busy = code.readOnly = confirm.disabled = close.disabled = copy.disabled = false;
    }
  };
}

export async function connectProgress(game, canvas, storage, user) {
  // QR tests and production must not restore each other's native data.
  const key = location.hostname.includes('.private-') ? game.key + '-preview' : game.key;
  const local = {
    getItem: k => localStorage.getItem(k),
    setItem: (k, value) => localStorage.setItem(k, value),
  };
  const store = createProgress(game, local, storage, key);
  const tapped = recoveryGesture();
  game.onTap = (x, y) => {
    if (!tapped(x, y)) return false;
    showRecovery(game, store, user);
    return true;
  };
  let lastWarning = '';
  function check(result) {
    const message = !result.local && !result.native ? '진행 기록을 저장할 수 없습니다.'
      : !result.local || !result.native ? '한쪽 저장소를 사용할 수 없습니다. 기록을 확인하세요.' : '';
    if (message && message !== lastWarning) notice(message);
    lastWarning = message;
    return result;
  }
  game.save = () => store.save().then(check).catch(() => notice('기록을 저장하지 못했습니다.'));
  try { check(await store.load()); }
  catch { notice('기록을 불러오지 못했습니다. 다시 열어 주세요.'); }
  finally { canvas.inert = false; }
}
