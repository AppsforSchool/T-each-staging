import type { Timestamp } from 'firebase/firestore'
import { useEffectiveUserId, useViewOnly } from '../lib/viewAs'
import { doc, onSnapshot } from 'firebase/firestore'
import { useCallback, useEffect, useState } from 'react'
import { Link, useNavigate, useParams } from 'react-router-dom'
import type { BoardDoc } from '../../shared/types'
import { ApiError, apiFetch } from '../api'
import { useAuth } from '../auth'
import { Board } from '../components/Board'
import { Chat } from '../components/Chat'
import { FullScreen } from '../components/FullScreen'
import { Header } from '../components/Header'
import { ProfileTap } from '../components/ProfileTap'
import { LoadingOverlay } from '../components/LoadingOverlay'
import { usePageTour } from '../lib/tour'
import { boardTour } from '../lib/tourDefs'
import { db } from '../firebase'
import { renameWhiteboard } from '../lib/boards'
import { colorForUser } from '../lib/rooms'
import { AppDialog } from '../lib/appDialog'
import { useUser } from '../lib/users'

// 公開ホワイトボードの画面。ボードを画面いっぱいに出す。コメント（チャット）は、右に開閉する。
export function BoardPage() {
	const { id } = useParams()
	const userId = useEffectiveUserId()
	const viewOnly = useViewOnly()
	const navigate = useNavigate()
	const [board, setBoard] = useState<BoardDoc<Timestamp> | null | 'notfound'>(null)
	const [chatOpen, setChatOpen] = useState(false)
	const [error, setError] = useState<string | null>(null)
	// ボードの同期がつながるまで、読み込みのオーバーレイを出す（つながらなくても、20秒で閉じる）
	const [boardReady, setBoardReady] = useState(false)
	const onBoardReady = useCallback(() => setBoardReady(true), [])
	useEffect(() => {
		setBoardReady(false)
		const t = setTimeout(() => setBoardReady(true), 20_000)
		return () => clearTimeout(t)
	}, [id])
	// 初めて開いたとき、ボードがつながったあとに、ツアーを始める
	const boardLoaded = !!board && board !== 'notfound'
	const ownerView = boardLoaded && !!userId && board.ownerId === userId
	usePageTour(boardLoaded ? boardTour(ownerView) : null, boardLoaded && boardReady)
	const owner = useUser(board && board !== 'notfound' ? board.ownerId : null)

	useEffect(() => {
		if (!id) return
		setBoard(null)
		return onSnapshot(
			doc(db, 'teach_boards', id),
			(snap) => setBoard(snap.exists() ? (snap.data() as BoardDoc<Timestamp>) : 'notfound'),
			() => setBoard('notfound')
		)
	}, [id])

	if (board === null)
		return (
			<>
				<Header />
				<LoadingOverlay text="ボードの情報を読み込んでいます｡" percent={30} ceiling={60} />
			</>
		)
	if (board === 'notfound' || !userId)
		return (
			<>
				<Header />
				<main className="page">
					<section className="card">
						<p>ボードが見つかりません。削除された可能性があります。</p>
						<p style={{ marginTop: 8 }}>
							<Link to="/">ホームへ</Link>
						</p>
					</section>
				</main>
			</>
		)

	const isOwner = board.ownerId === userId && !viewOnly // 閲覧中は、持ち主のアカウントでも、持ち主の操作（名前の変更・削除・コメントの削除）は、出さない
	const rename = async () => {
		const t = await AppDialog.prompt('ボードの名前', board.title, { okText: '変更する' })
		if (t === null || !t.trim() || t.trim() === board.title) return
		try {
			await renameWhiteboard(id!, t)
		} catch (e) {
			setError(e instanceof ApiError ? e.message : '名前を変更できませんでした')
		}
	}
	const remove = async () => {
		if (!(await AppDialog.confirm('このボードを削除しますか？\nコメントも、すべて消えます。', { danger: true, okText: '削除する' }))) return
		try {
			await apiFetch(`/api/boards/${id}/delete`, { method: 'POST' })
			navigate('/')
		} catch (e) {
			setError(e instanceof ApiError ? e.message : '削除できませんでした')
		}
	}
	const deleteComment = async (messageId: string) => {
		if (!(await AppDialog.confirm('このコメントを削除しますか？', { danger: true, okText: '削除する' }))) return
		try {
			await apiFetch(`/api/boards/${id}/messages/${messageId}/delete`, { method: 'POST' })
		} catch (e) {
			setError(e instanceof ApiError ? e.message : '削除できませんでした')
		}
	}

	return (
		<FullScreen>
			{!boardReady && <LoadingOverlay text="ボードに接続しています｡" percent={65} ceiling={92} />}
			<div className="fs-bar">
				<Link to="/" className="muted">
					← 一覧
				</Link>
				<b className="fs-title clamp1">{board.title}</b>
				<span className="muted fs-sub">{isOwner ? 'あなたのボード' : <><ProfileTap userId={board.ownerId}>{owner?.name ?? '…'}さん</ProfileTap>・見るだけ</>}</span>
				<span className="spacer" />
				{error && <span className="error">{error}</span>}
				{isOwner && (
					<span className="fs-owner-actions" data-tour="owner-actions">
						<button className="btn ghost small" onClick={rename}>
							名前を変更
						</button>
						<button className="btn ghost small" onClick={remove}>
							削除
						</button>
					</span>
				)}
				<button className="btn small" data-tour="chat-toggle" onClick={() => setChatOpen((o) => !o)}>
					{chatOpen ? 'コメントを閉じる' : 'コメント'}
				</button>
			</div>
			<div className={`fs-main ${chatOpen ? 'cover' : ''}`}>
				<div className="fs-board" data-tour="board">
					<Board sessionId={id!} scope="boards" color={colorForUser(userId)} onReady={onBoardReady} />
				</div>
				{chatOpen && (
					<aside className="fs-chat">
						<div className="fs-chat-head">
							<b>コメント</b>
							<button className="btn ghost small" onClick={() => setChatOpen(false)}>
								閉じる
							</button>
						</div>
						<Chat sessionId={id!} scope="boards" canSend={!viewOnly} active onDelete={isOwner ? deleteComment : undefined} />
					</aside>
				)}
			</div>
		</FullScreen>
	)
}
