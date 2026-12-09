import type {Metadata} from 'next';
import {StyleApp} from '@/components/style/style-app';

export const metadata:Metadata={
 title:'나의 사업 스타일 찾기 | 키츠노드',
 description:'기획·전략, 마케팅, 조직 운영, 브랜딩. 20개의 질문으로 나만의 사업 운영 스타일을 발견해 보세요.',
};

export default function Page(){
 return <StyleApp/>;
}
