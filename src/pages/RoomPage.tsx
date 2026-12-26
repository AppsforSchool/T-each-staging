import type { Timestamp } from 'firebase/firestore'
import { useEffectiveUserId, useViewOnly } from '../lib/viewAs'
import { doc, onSnapshot } from 'firebase/firestore'
import { useCallback, useEffect, useState } from 'react'
import { Link, useNavigate, useParams } from 'react-router-dom'
import type { RoomDoc } from '../../shared/types'
import { ApiError, apiFetch } from '../api'
import { useAuth } from '../auth'
import { Header } from '../components/Header'
import { ProfileTap } from '../components/ProfileTap'
import { Board } from '../components/Board'
import { GroupCallButton } from '../components/GroupCallUi'
import { Chat } from '../components/Chat'
import { FullScreen } from '../components/FullScreen'
import { LoadingOverlay } from '../components/LoadingOverlay'
import { usePageTour } from '../lib/tour'
import { GROUP_TOUR } from '../lib/tourDefs'
import { db } from '../firebase'
import { colorForUser, isUnread, partnerIdOf, respondToInvite, startDirectRoom, typeLabel, useRoomTitle } from '../lib/rooms'
import { AppDialog } from '../lib/appDialog'
import { useUser } from '../lib/users'

function PersonRow({ id, state, isHost, isMe }: { id: string; state: 'member' | 'invited' | 'declined'; isHost: boolean; isMe: boolean }) {
	const u = useUser(id)
	return (
		<div className="user-row">
			<ProfileTap userId={id}>
				{u?.imageUrl ? <img className="avatar" src={u.imageUrl} alt="" /> : <div className="avatar" />}
			</ProfileTap>
			<div className="user-row-text" style={{ flex: 1 }}>
				<ProfileTap userId={id}>
					<b>{u?.name ?? '…'}</b>
				</ProfileTap> {isMe && <span className="muted">（あなた）</span>}
				{isHost && <span className="muted"> ホスト</span>}
			</div>
			{state === 'member' && <span className="badge active">参加中</span>}
			{state === 'invited' && <span className="badge requested">招待中</span>}
			{state === 'declined' && <span className="badge declined">辞退</span>}
		</div>
	)
}

function Shell({ children }: { children: React.ReactNode }) {
	return (
		<>
			<Header />
			<main className="page page-wide">{children}</main>
		</>
	)
}

// ルームの画面。招待された人は、承認するまで、中身（チャット・ボード）を見られない。
export function RoomPage() {
	const { id } = useParams()
	const userId = useEffectiveUserId()
	const viewOnly = useViewOnly()
	const navigate = useNavigate()
	const [room, setRoom] = useState<RoomDoc<Timestamp> | null | 'notfound'>(null)
	const [busy, setBusy] = useState(false)
	const [error, setError] = useState<string | null>(null)
	// 広い画面では、チャットを開いておく。狭い画面（スマートフォン）では、ボードを広く使うため、閉じておく
	const [chatOpen, setChatOpen] = useState(() => window.matchMedia('(min-width: 900px)').matches)
	const [peopleOpen, setPeopleOpen] = useState(false)
	// ボードの同期がつながるまで、読み込みのオーバーレイを出す（つながらなくても、20秒で閉じる）
	const [boardReady, setBoardReady] = useState(false)
	const onBoardReady = useCallback(() => setBoardReady(true), [])
	useEffect(() => {
		setBoardReady(false)
		const t = setTimeout(() => setBoardReady(true), 20_000)
		return () => clearTimeout(t)
	}, [id])
	// 初めて開いたとき、ボードがつながったあとに、ツアーを始める（参加しているグループのときだけ）
	const isMemberView = !!room && room !== 'notfound' && !!userId && room.memberIds.includes(userId)
	usePageTour(isMemberView ? GROUP_TOUR : null, isMemberView && boardReady)
	const title = useRoomTitle(room && room !== 'notfound' ? room : { type: 'direct', name: '', directKey: null }, userId)
	const host = useUser(room && room !== 'notfound' ? room.hostId : null)

	useEffect(() => {
		if (!id) return
		setRoom(null)
		return onSnapshot(
			doc(db, 'teach_rooms', id),
			(snap) => setRoom(snap.exists() ? (snap.data() as RoomDoc<Timestamp>) : 'notfound'),
			() => setRoom('notfound') // 見る権限がない（招待されていない・辞退した・退出した）場合も、ここに来る
		)
	}, [id])

	const run = async (job: () => Promise<unknown>, after?: () => void) => {
		setBusy(true)
		setError(null)
		try {
			await job()
			after?.()
		} catch (e) {
			setError(e instanceof ApiError ? e.message : '操作できませんでした')
		} finally {
			setBusy(false)
		}
	}

	if (room === null)
		return (
			<Shell>
				<LoadingOverlay text="ルームの情報を読み込んでいます｡" percent={30} ceiling={60} />
			</Shell>
		)
	if (room === 'notfound' || !userId)
		return (
			<Shell>
				<section className="card">
					<p>ルームが見つかりません。削除された、または、参加していない可能性があります。</p>
					<p style={{ marginTop: 8 }}>
						<Link to="/">ホームへ</Link>
					</p>
				</section>
			</Shell>
		)

	// ---- 招待された人：返事をするまで、中身は見えない ----
	if (room.invitedIds.includes(userId) && !room.memberIds.includes(userId)) {
		return (
			<Shell>
				<section className="card">
					<h2>招待が届いています</h2>
					<p style={{ marginTop: 6 }}>
						{host?.name ?? '…'}さんから、
						{room.type === 'group' ? `グループ「${room.name}」` : '個人のルーム'}に、招待されています。
					</p>
					<p className="muted">承認すると、これまでのやり取りも含めて、チャットとボードを見られます。</p>
					{error && <p className="error">{error}</p>}
					{viewOnly && <p className="muted">閲覧中のため、返事（承認・拒否）はできません。</p>}
					{!viewOnly && (
					<p className="actions" style={{ marginTop: 10 }}>
						<button className="btn" disabled={busy} onClick={() => run(() => respondToInvite(id!, true))}>
							承認する
						</button>
						<button className="btn ghost" disabled={busy} onClick={() => run(() => respondToInvite(id!, false), () => navigate('/'))}>
							拒否する
						</button>
					</p>
					)}
				</section>
			</Shell>
		)
	}

	if (!room.memberIds.includes(userId))
		return (
			<Shell>
				<section className="card">
					<p>このルームには、参加していません。</p>
					<p style={{ marginTop: 8 }}>
						<Link to="/">ホームへ</Link>
					</p>
				</section>
			</Shell>
		)

	// ---- 参加している人 ----
	const isHost = room.hostId === userId
	const partnerId = partnerIdOf(room, userId)
	const partnerDeclined = room.type === 'direct' && !!partnerId && room.declinedIds.includes(partnerId)

	const remove = async () => {
		if (!(await AppDialog.confirm('このグループを削除しますか？\nチャットも、すべて消えます。', { danger: true, okText: '削除する' }))) return
		void run(() => apiFetch(`/api/rooms/${id}/delete`, { method: 'POST' }), () => navigate('/'))
	}
	const leave = async () => {
		if (!(await AppDialog.confirm('このグループから退出しますか？', { danger: true, okText: '退出する' }))) return
		void run(() => apiFetch(`/api/rooms/${id}/leave`, { method: 'POST' }), () => navigate('/'))
	}

	const waiting = room.type === 'direct' && room.invitedIds.length > 0

	return (
		<FullScreen>
			{!boardReady && <LoadingOverlay text="ボードに接続しています｡" percent={65} ceiling={92} />}
			<div className="fs-bar">
				{/* グループ名（個人は相手の名前）を押すと、種類・メンバー・操作が、ポップアップで出る */}
				<button className="fs-title-btn" data-tour="title" onClick={() => setPeopleOpen((o) => !o)} aria-expanded={peopleOpen}>
					<b className="clamp1">{title}</b>
					<span className="fs-title-caret">{peopleOpen ? '▲' : '▼'}</span>
					{(room.invitedIds.length > 0 || partnerDeclined) && <span className="dot" />}
				</button>
				<span className="spacer" />
				{error && <span className="error">{error}</span>}
				<GroupCallButton room={room} roomId={id!} />
				<button className="btn small" data-tour="chat-toggle" onClick={() => setChatOpen((o) => !o)}>
					チャット{!chatOpen && isUnread(room, userId) && <span className="dot" />}
				</button>
			</div>

			<div className={`fs-main ${chatOpen || peopleOpen ? 'cover' : ''}`}>
				<div className="fs-board" data-tour="board">
					<Board sessionId={id!} scope="rooms" color={colorForUser(userId)} onReady={onBoardReady} />
				</div>

				{chatOpen && (
					<aside className="fs-chat">
						<div className="fs-chat-head">
							<b>チャット</b>
							<span className="spacer" />
							<button className="btn ghost small" onClick={() => setChatOpen(false)}>
								閉じる
							</button>
						</div>
						<Chat sessionId={id!} scope="rooms" myLastRead={room.lastRead?.[userId]} groupReads={{ memberIds: room.memberIds.filter((m) => m !== userId), lastRead: room.lastRead ?? {} }} canSend={!viewOnly} active />
					</aside>
				)}

				{peopleOpen && (
					<div className="fs-pop card">
						<p className="fs-pop-head">
							<b>{title}</b> <span className="badge ended">{typeLabel(room.type)}</span>
							<span className="muted"> メンバー {room.memberIds.length}人</span>
						</p>
						{waiting && (
							<p className="notice">相手の返事を待っています。返事の前でも使えますが、相手が承認するまで、相手には中身が見えません。</p>
						)}
						{partnerDeclined && isHost && <p className="notice">相手は、招待を辞退しました。</p>}
						{room.memberIds.map((m) => (
							<PersonRow key={m} id={m} state="member" isHost={m === room.hostId} isMe={m === userId} />
						))}
						{room.invitedIds.map((m) => (
							<PersonRow key={m} id={m} state="invited" isHost={false} isMe={false} />
						))}
						{room.declinedIds.map((m) => (
							<PersonRow key={m} id={m} state="declined" isHost={false} isMe={false} />
						))}
						<p className="actions" style={{ marginTop: 10 }}>
							{!viewOnly && partnerDeclined && (
								<button className="btn small" disabled={busy} onClick={() => run(() => startDirectRoom(partnerId!))}>
									もう一度、招待する
								</button>
							)}
							{!viewOnly && room.type === 'group' && isHost && (
								<button className="btn ghost small" disabled={busy} onClick={remove}>
									このグループを削除する
								</button>
							)}
							{!viewOnly && room.type === 'group' && !isHost && (
								<button className="btn ghost small" disabled={busy} onClick={leave}>
									このグループから退出する
								</button>
							)}
							<button className="btn ghost small" onClick={() => setPeopleOpen(false)}>
								閉じる
							</button>
						</p>
					</div>
				)}
			</div>
		</FullScreen>
	)
}
