import { useCallback, useEffect, useState } from 'react'
import { Link } from 'react-router-dom'
import { ApiError, apiFetch } from '../api'
import { Board } from '../components/Board'
import { FullScreen } from '../components/FullScreen'
import { Header } from '../components/Header'
import { LoadingOverlay } from '../components/LoadingOverlay'
import { colorForUser } from '../lib/rooms'
import { useEffectiveUserId, useViewAs, useViewOnly } from '../lib/viewAs'

// 自分のボード（1アカウントに1枚）。自分だけが書ける。他の人には、見えない。
// 管理者は、「他のアカウントとして閲覧」の間だけ、そのアカウントの分を、読み取り専用で見られる。
// ボードの中身は、公開ホワイトボードと同じ仕組み（tldraw sync）。コメント（チャット）は、ない。
export function MemoPage() {
	const userId = useEffectiveUserId()
	const viewOnly = useViewOnly()
	const { viewAsUserId, viewAsName } = useViewAs()
	const [boardId, setBoardId] = useState<string | null>(null)
	const [error, setError] = useState<string | null>(null)
	const [boardReady, setBoardReady] = useState(false)
	const onBoardReady = useCallback(() => setBoardReady(true), [])

	useEffect(() => {
		if (!userId) return
		setBoardId(null)
		setError(null)
		setBoardReady(false)
		const t = setTimeout(() => setBoardReady(true), 20_000) // つながらなくても、20秒で、読み込みの表示を閉じる
		const req = viewAsUserId
			? apiFetch<{ boardId: string }>('/api/admin/memo', {
					method: 'POST',
					headers: { 'Content-Type': 'application/json' },
					body: JSON.stringify({ userId: viewAsUserId }),
				})
			: apiFetch<{ boardId: string }>('/api/memo', { method: 'POST' })
		req.then((r) => setBoardId(r.boardId)).catch((e) => setError(e instanceof ApiError ? e.message : '読み込めませんでした'))
		return () => clearTimeout(t)
	}, [userId, viewAsUserId])

	if (!boardId)
		return (
			<>
				<Header />
				{error ? (
					<main className="page">
						<section className="card">
							<p className="error">{error}</p>
							<p style={{ marginTop: 8 }}>
								<Link to="/">ホームへ</Link>
							</p>
						</section>
					</main>
				) : (
					<LoadingOverlay text="自分のボードを準備しています｡" percent={30} ceiling={60} />
				)}
			</>
		)

	return (
		<FullScreen>
			{!boardReady && <LoadingOverlay text="ボードに接続しています｡" percent={65} ceiling={92} />}
			<div className="fs-bar">
				<Link to="/" className="muted">
					← 一覧
				</Link>
				<b className="fs-title clamp1">自分のボード</b>
				<span className="muted fs-sub">{viewOnly ? `${viewAsName || viewAsUserId}さんのボード・見るだけ` : 'あなただけが見られます'}</span>
			</div>
			<div className="fs-main">
				<div className="fs-board">
					<Board sessionId={boardId} scope="boards" color={colorForUser(userId!)} onReady={onBoardReady} />
				</div>
			</div>
		</FullScreen>
	)
}
