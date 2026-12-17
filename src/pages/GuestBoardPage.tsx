import { useCallback, useEffect, useState } from 'react'
import type { GuestRequestView } from '../../shared/types'
import { ApiError } from '../api'
import { GuestBoard } from '../components/Board'
import { FullScreen } from '../components/FullScreen'
import { LoadingOverlay } from '../components/LoadingOverlay'
import { guestFetch, loadSavedGuestRequests } from '../lib/guestApi'

const GUEST_COLOR = '#1e9e8f' // 依頼した側の色（サイトの配色のメインカラー）

/** 未ログインの人が、承諾された依頼のボードを使う画面。チャットも通話もない（ボードだけ）。 */
export function GuestBoardPage({ requestId, onBack, onLogin }: { requestId: string; onBack: () => void; onLogin: () => void }) {
	const saved = loadSavedGuestRequests().find((r) => r.id === requestId) ?? null
	const [view, setView] = useState<GuestRequestView | null>(null)
	const [error, setError] = useState<string | null>(null)
	const [ready, setReady] = useState(false)
	const onReady = useCallback(() => setReady(true), [])

	useEffect(() => {
		if (!saved) {
			setError('送った依頼の記録が、この端末に見つかりません')
			return
		}
		guestFetch<GuestRequestView>('/api/guest/requests/status', {
			headers: { 'Content-Type': 'application/json' },
			body: JSON.stringify(saved),
		})
			.then(setView)
			.catch((e) => setError(e instanceof ApiError ? e.message : '読み込めませんでした'))
		const t = setTimeout(() => setReady(true), 20_000) // つながらなくても、20秒で、読み込みの表示を閉じる
		return () => clearTimeout(t)
		// eslint-disable-next-line react-hooks/exhaustive-deps
	}, [])

	const fmt = (iso: string) => new Date(iso).toLocaleString('ja-JP', { dateStyle: 'short', timeStyle: 'short' })

	return (
		<FullScreen guest onLogin={onLogin}>
			<div className="fs-bar">
				<button className="trial-login" onClick={onBack}>
					← 依頼の状況へ
				</button>
				<b className="fs-title clamp1">{view ? `${view.tutorName}さんと学ぶ` : 'ボード'}</b>
				{view?.boardExpiresAt && <span className="muted fs-sub">{fmt(view.boardExpiresAt)} まで使えます</span>}
			</div>
			<div className="fs-main">
				{error && <p className="error" style={{ padding: 16 }}>{error}</p>}
				{view && !view.boardOpen && <p className="muted" style={{ padding: 16 }}>このボードは、使える期間が終わりました。</p>}
				{view?.boardOpen && saved && (
					<div className="fs-board">
						{!ready && <LoadingOverlay text="ボードに接続しています｡" percent={65} ceiling={92} />}
						<GuestBoard requestId={saved.id} requestKey={saved.key} name={view.guestName} color={GUEST_COLOR} onReady={onReady} />
					</div>
				)}
			</div>
		</FullScreen>
	)
}
