// Include only directional files that exist. The base sprites handle the other directions.
import { readdirSync } from 'node:fs';

export function withTowerAssets(html) {
  const dir = new URL('../assets/sprites/towers/', import.meta.url);
  const paths = readdirSync(dir).filter(file => /-(n|ne|e|se|s)\.png$/.test(file)).sort();
  const slot = 'const towerArtFiles = [];';
  if (!html.includes(slot)) throw Error('방향별 타워 파일 목록을 넣을 자리가 없습니다.');
  return html.replace(slot, () => 'const towerArtFiles = ' + JSON.stringify(paths) + ';');
}
