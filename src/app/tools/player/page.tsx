import type {Metadata} from 'next';
import {existsSync} from 'node:fs';
import {join} from 'node:path';
import {PlayerApp} from '@/components/player/player-app';

export const metadata:Metadata={
 title:'사업 성장 진단 | 키츠노드',
 description:'운영 방식부터 매출, 수익성, 광고 효율까지. 지금의 사업을 숫자로 진단하고 다음 성장에 필요한 조건을 확인하세요.',
};

/**
 * The PLAYER brand film is optional. When public/player-media/player.mp4 (and its poster) are
 * added, the intro uses them; until then it shows the existing product photograph.
 */
export default function Page(){
 const media=join(process.cwd(),'public','player-media');
 const film=existsSync(join(media,'player.mp4'))&&existsSync(join(media,'player.webp'));
 return <PlayerApp film={film}/>;
}
