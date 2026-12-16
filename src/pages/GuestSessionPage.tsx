import { useCallback, useEffect, useState } from 'react'
import { Link, useParams } from 'react-router-dom'
import type { GuestActiveForTutor } from '../../shared/types'
import { ApiError, apiFetch } from '../api'
import { Board } from '../components/Board'
import { FullScreen } from '../components/FullScreen'
import { Header } from '../components/Header'
import { LoadingOverlay } from '../components/LoadingOverlay'
import { colorForUser } from '../lib/rooms'
import { useEffectiveUserId } from '../lib/viewAs'

/** 外部（未ログイン）の人から承諾した依頼の、ボード。受け取った人が使う。チャットも通話もない（ボードだけ）。 */
export function GuestSessionPage() {
	const { id } = useParams<{ id: string }>()
	const userId = useEffectiveUserId()
	const [info, setInfo] = useState<GuestActiveForTutor | null>(null)
	const [error, setError] = useState<string | null>(null)
	const [ready, setReady] = useState(false)
	const onReady = useCallback(() => setReady(true), [])

	useEffect(() => {
		setInfo(null)
		setError(null)
		setReady(false)
		const t = setTimeout(() => setReady(true), 20_000)
		apiFetch<{ active: GuestActiveForTutor[] }>('/api/guest-requests', { method: 'POST' })
			.then((r) => {
				const hit = r.active.find((a) => a.id === id)
				if (hit) setInfo(hit)
				else setError('このボードは、見つからないか、使える期間が終わりました')
			})
			.catch((e) => setError(e instanceof ApiError ? e.message : '読み込めませんでした'))
		return () => clearTimeout(t)
	}, [id])

	const fmt = (iso: string) => new Date(iso).toLocaleString('ja-JP', { dateStyle: 'short', timeStyle: 'short' })

	if (!info)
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
					<LoadingOverlay text="ボードを準備しています｡" percent={30} ceiling={60} />
				)}
			</>
		)

	return (
		<FullScreen>
			{!ready && <LoadingOverlay text="ボードに接続しています｡" percent={65} ceiling={92} />}
			<div className="fs-bar">
				<Link to="/" className="muted">
					← 一覧
				</Link>
				<b className="fs-title clamp1">{info.guestName}さん（外部）とのボード</b>
				<span className="muted fs-sub">{fmt(info.boardExpiresAt)} まで</span>
			</div>
			<div className="fs-main">
				<div className="fs-board">
					<Board sessionId={info.id} scope="guest-requests" color={colorForUser(userId!)} onReady={onReady} />
				</div>
			</div>
		</FullScreen>
	)
}
