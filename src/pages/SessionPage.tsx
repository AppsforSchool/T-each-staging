import type { Timestamp } from 'firebase/firestore'
import { useEffectiveUserId, useViewOnly } from '../lib/viewAs'
import { doc, onSnapshot } from 'firebase/firestore'
import { useCallback, useEffect, useState } from 'react'
import { Link, useParams } from 'react-router-dom'
import { LIMITS } from '../../shared/limits'
import type { SessionDoc } from '../../shared/types'
import { useAuth } from '../auth'
import { CallButton } from '../components/CallButton'
import { Board } from '../components/Board'
import { Chat } from '../components/Chat'
import { FullScreen } from '../components/FullScreen'
import { Header } from '../components/Header'
import { ProfileTap } from '../components/ProfileTap'
import { LoadingOverlay } from '../components/LoadingOverlay'
import { usePageTour } from '../lib/tour'
import { SESSION_TOUR } from '../lib/tourDefs'
import { db } from '../firebase'
import { partnerIdOf, roleLabelOf, runSessionAction, type SessionAction, STATUS_LABEL } from '../lib/sessions'
import { AppDialog } from '../lib/appDialog'
import { useUser } from '../lib/users'

export function SessionPage() {
	const { id } = useParams<{ id: string }>()
	const userId = useEffectiveUserId()
	const viewOnly = useViewOnly()
	const [s, setS] = useState<SessionDoc<Timestamp> | null | 'notfound'>(null)
	const [busy, setBusy] = useState(false)
	const [error, setError] = useState<string | null>(null)
	const [showDecline, setShowDecline] = useState(false)
	const [reason, setReason] = useState('')
	const [chatOpen, setChatOpen] = useState(() => window.matchMedia('(min-width: 900px)').matches)
	const [infoOpen, setInfoOpen] = useState(false)
	// ボードの同期がつながるまで、読み込みのオーバーレイを出す（つながらなくても、20秒で閉じる）
	const [boardReady, setBoardReady] = useState(false)
	const onBoardReady = useCallback(() => setBoardReady(true), [])
	useEffect(() => {
		setBoardReady(false)
		const t = setTimeout(() => setBoardReady(true), 20_000)
		return () => clearTimeout(t)
	}, [id])
	// 初めて開いたとき、ボードがつながったあとに、ツアーを始める（ボードとチャットがある状態のときだけ）
	const workspaceState = !!s && s !== 'notfound' && (s.status === 'active' || (s.status === 'ended' && !!s.approvedAt))
	usePageTour(workspaceState ? SESSION_TOUR : null, workspaceState && boardReady)

	useEffect(() => {
		if (!id) return
		return onSnapshot(
			doc(db, 'teach_sessions', id),
			(snap) => setS(snap.exists() ? (snap.data() as SessionDoc<Timestamp>) : 'notfound'),
			() => setS('notfound') // 参加者でない場合も、ここに来る
		)
	}, [id])

	const partner = useUser(s && s !== 'notfound' ? partnerIdOf(s, userId) : null)

	const run = async (action: SessionAction, body?: object, confirmText?: string) => {
		if (!id) return
		if (confirmText && !(await AppDialog.confirm(confirmText))) return
		setBusy(true)
		setError(null)
		try {
			await runSessionAction(id, action, body)
			setShowDecline(false)
		} catch (e) {
			setError((e as Error).message)
		} finally {
			setBusy(false)
		}
	}

	if (s === null)
		return (
			<>
				<Header />
				<LoadingOverlay text="セッションの情報を読み込んでいます｡" percent={30} ceiling={60} />
			</>
		)
	if (s === 'notfound')
		return (
			<>
				<Header />
				<main className="page">
					<div className="card">
						<p>セッションが見つかりません。削除されたか、参加者ではありません。</p>
						<p style={{ marginTop: 8 }}>
							<Link to="/">ホームへ</Link>
						</p>
					</div>
				</main>
			</>
		)

	// ボードとチャットを表示するのは、進行中と、承認されたことがある終了中のセッション
	const hasWorkspace = s.status === 'active' || (s.status === 'ended' && !!s.approvedAt)
	const isTutor = s.tutorId === userId
	const isRequester = s.requesterId === userId
	const name = partner?.name ?? '…'
	const myRead = userId ? s.lastRead?.[userId] : undefined
	const peerId = s.memberIds.find((m) => m !== userId)
	const peerRead = peerId ? s.lastRead?.[peerId] : undefined // 相手の既読時刻（自分のメッセージの「既読」に使う）
	const unread = !!s.lastMessageBy && s.lastMessageBy !== userId && !!s.lastMessageAt && (!myRead || s.lastMessageAt.toMillis() > myRead.toMillis())

	const statusCard = (
		<section className="card">
			<div className="profile-row">
				<ProfileTap userId={partnerIdOf(s, userId)}>
					{partner?.imageUrl ? <img className="avatar" src={partner.imageUrl} alt="" /> : <div className="avatar" />}
				</ProfileTap>
				<div>
					<ProfileTap userId={partnerIdOf(s, userId)}>
						<b>{name}</b>
					</ProfileTap> <span className={`badge ${s.status}`}>{STATUS_LABEL[s.status]}</span>
					<p className="muted">
						あなたは「{roleLabelOf(s, userId)}」側 ／ 依頼日 {s.createdAt.toDate().toLocaleString('ja-JP')}
					</p>
				</div>
			</div>

			{s.status === 'requested' && isTutor && <p style={{ marginTop: 10 }}>{name}さんから、依頼が届いています。</p>}
			{s.status === 'requested' && isRequester && <p style={{ marginTop: 10 }}>{name}さんの返答を、待っています。</p>}
			{s.status === 'declined' && (
				<p style={{ marginTop: 10 }}>
					{s.autoDeclined
						? '返答がなかったため、自動的に拒否扱いになりました。'
						: isTutor
							? 'あなたが、断りました。'
							: `${name}さんに、断られました。`}
					{s.declineReason && <span className="quote">理由：{s.declineReason}</span>}
				</p>
			)}
			{s.status === 'ended' && (
				<p style={{ marginTop: 10 }}>
					{s.autoEnded
						? '一定期間、活動がなかったため、自動的に終了しました。'
						: s.endedBy === userId
							? 'あなたが、終了しました。'
							: `${name}さんが、終了しました。`}
				</p>
			)}
			{s.deleteAt && (
				<p className="muted">{s.deleteAt.toDate().toLocaleDateString('ja-JP')} に削除されます。</p>
			)}
		</section>
	)
	const requestCard = (
		<section className="card">
			<h2>依頼の内容</h2>
			{s.source.text ? <p className="pre">{s.source.text}</p> : <p className="muted">（問題文はありません）</p>}
			{s.source.comment && (
				<p className="pre" style={{ marginTop: 8 }}>
					<span className="muted">コメント：</span>
					{s.source.comment}
				</p>
			)}
			{s.source.imageUrls.length > 0 && (
				<div className="thumbs">
					{s.source.imageUrls.map((u) => (
						<a key={u} className="thumb" href={u} target="_blank" rel="noreferrer">
							<img src={u} alt="" />
						</a>
					))}
				</div>
			)}
		</section>
	)
	const opsCard = (
		<section className="card">
			<h2>操作</h2>
			{error && <p className="error">{error}</p>}

			{s.status === 'requested' && isTutor && !showDecline && (
				<p className="actions">
					<button className="btn" disabled={busy} onClick={() => run('approve')}>
						承認する
					</button>
					<button className="btn ghost" disabled={busy} onClick={() => setShowDecline(true)}>
						断る
					</button>
				</p>
			)}
			{s.status === 'requested' && isTutor && showDecline && (
				<div className="form">
					<label>
						<span className="label">断る理由（任意）</span>
						<textarea
							className="input"
							rows={3}
							value={reason}
							maxLength={LIMITS.declineReasonMaxChars}
							onChange={(e) => setReason(e.target.value)}
							placeholder="例：自分には教えられない／教えるのが難しい／忙しい"
						/>
					</label>
					<p className="actions">
						<button className="btn" disabled={busy} onClick={() => run('decline', { reason })}>
							断る
						</button>
						<button className="btn ghost" disabled={busy} onClick={() => setShowDecline(false)}>
							戻る
						</button>
					</p>
				</div>
			)}
			{s.status === 'requested' && isRequester && (
				<p className="actions">
					<button
						className="btn ghost"
						disabled={busy}
						onClick={() => run('withdraw', {}, 'この依頼を取り下げますか？')}
					>
						取り下げる
					</button>
				</p>
			)}
			{s.status === 'active' && (
				<>
					{isRequester ? (
						<p className="actions">
							<button
								className="btn ghost"
								disabled={busy}
								onClick={() => run('end', {}, 'このセッションを終了しますか？（あとで再開できます）')}
							>
								終了する
							</button>
						</p>
					) : (
						<p className="muted">終了できるのは、依頼した側だけです。</p>
					)}
				</>
			)}
			{s.status === 'ended' && s.approvedAt && (
				<p className="actions">
					<button className="btn" disabled={busy} onClick={() => run('resume')}>
						再開する
					</button>
				</p>
			)}
			{(s.status === 'declined' || (s.status === 'ended' && !s.approvedAt)) && (
				<p className="muted">この依頼は、再開できません。必要なら、新しく依頼してください。</p>
			)}
		</section>
	)

	// 閲覧中（管理者が、他のアカウントとして見ている）は、承認・断る・終了・再開などの操作を、出さない
	const opsView = viewOnly ? (
		<section className="card">
			<p className="muted">閲覧中のため、操作はできません。</p>
		</section>
	) : (
		opsCard
	)

	// ---- 承認前・拒否・（承認されなかった）終了：通常のページ ----
	if (!hasWorkspace)
		return (
			<>
				<Header />
				<main className="page">
					{statusCard}
					{requestCard}
					{opsView}
					<p>
						<Link to="/">← ホームへ</Link>
					</p>
				</main>
			</>
		)

	// ---- ボードとチャットがある状態：ボードを画面いっぱいに出す ----
	const role = isRequester ? 'requester' : 'tutor'
	return (
		<FullScreen>
			{!boardReady && <LoadingOverlay text="ボードに接続しています｡" percent={65} ceiling={92} />}
			<div className="fs-bar">
				<Link to="/" className="btn ghost small">
					ホームへ
				</Link>
				{/* 相手の名前を押すと、依頼の内容・状態・操作が、ポップアップで出る */}
				<button className="fs-title-btn" data-tour="title" onClick={() => setInfoOpen((o) => !o)} aria-expanded={infoOpen}>
					<b className="clamp1">{name}</b>
					<span className={`badge ${s.status}`}>{STATUS_LABEL[s.status]}</span>
				</button>
				<span className="spacer" />
				<button className="btn small" data-tour="chat-toggle" onClick={() => setChatOpen((o) => !o)}>
					チャット{!chatOpen && unread && <span className="dot" />}
				</button>
			</div>

			<div className={`fs-main ${chatOpen || infoOpen ? 'cover' : ''}`}>
				<div className="fs-board" data-tour="board">
					<Board sessionId={id!} role={role} onReady={onBoardReady} />
				</div>

				{chatOpen && (
					<aside className="fs-chat">
						<div className="fs-chat-head">
							<b>チャット</b>
							<span className="spacer" />
							{s.status === 'active' && !viewOnly && <CallButton sessionId={id!} />}
							<button className="btn ghost small" onClick={() => setChatOpen(false)}>
								閉じる
							</button>
						</div>
						<Chat sessionId={id!} myLastRead={userId ? s.lastRead?.[userId] : undefined} peerLastRead={peerRead} canSend={s.status === 'active' && !viewOnly} active />
					</aside>
				)}

				{infoOpen && (
					<div className="fs-pop fs-pop-stack">
						{statusCard}
						{requestCard}
						{opsView}
						<p className="actions">
							<button className="btn ghost small" onClick={() => setInfoOpen(false)}>
								閉じる
							</button>
						</p>
					</div>
				)}
			</div>
		</FullScreen>
	)
}
