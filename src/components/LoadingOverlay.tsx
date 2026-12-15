import { useEffect } from 'react'
import { setLoadingStage, trackOverlay, useLoadingState } from '../lib/loading'
import './loading.css'

/**
 * 読み込み中に、画面全体に出すオーバーレイ（問題投稿サイトの #loading-overlay と同じ見た目）。
 * 読み込みが終わったら、表示をやめる（{loading && <LoadingOverlay … />}）。
 * 進みの棒は、props の段階（text・percent）に合わせて動く。ceiling を渡すと、次の段階が来るまで、そこへ向けて、ゆっくり進む。
 * 段階が進んでも、画面が切り替わっても、棒は戻らない（lib/loading.ts）。
 */
export function LoadingOverlay({ text = '読み込んでいます｡', percent, ceiling }: { text?: string; percent?: number; ceiling?: number }) {
	useEffect(() => trackOverlay(), [])
	useEffect(() => {
		setLoadingStage(text, percent, ceiling)
	}, [text, percent, ceiling])
	const s = useLoadingState()
	return (
		<div className="loading-overlay" role="status" aria-live="polite">
			<h1>loading...</h1>
			<p>{s.text}</p>
			<div className="loading-progress-bar">
				<div className="loading-progress-bar-fill" style={{ width: `${s.percent}%` }} />
			</div>
		</div>
	)
}
