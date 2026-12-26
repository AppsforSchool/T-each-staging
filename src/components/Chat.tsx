import {
	collection,
	doc,
	FieldPath,
	limitToLast,
	onSnapshot,
	orderBy,
	query,
	serverTimestamp,
	type Timestamp,
	updateDoc,
} from 'firebase/firestore'
import { useEffectiveUserId, useViewOnly } from '../lib/viewAs'
import { useEffect, useRef, useState } from 'react'
import { LIMITS } from '../../shared/limits'
import type { MessageDoc, SystemKind } from '../../shared/types'
import { ApiError, apiFetch } from '../api'
import { useAuth } from '../auth'
import { db } from '../firebase'
import { ProfileViewer } from '../lib/profileViewer'
import { useUser } from '../lib/users'
import { Avatar } from './Avatar'
import { Modal } from './Modal'
import { ProfileTap } from './ProfileTap'

type Msg = { id: string; data: MessageDoc<Timestamp> }

const SYSTEM_TEXT: Record<SystemKind, (actor: string) => string> = {
	approved: (a) => `${a}さんが、依頼を承認しました`,
	declined: (a) => `${a}さんが、依頼を断りました`,
	autoDeclined: () => '返答がなかったため、自動的に拒否扱いになりました',
	withdrawn: (a) => `${a}さんが、依頼を取り下げました`,
	ended: (a) => `${a}さんが、セッションを終了しました`,
	autoEnded: () => '一定期間、活動がなかったため、自動的に終了しました',
	resumed: (a) => `${a}さんが、セッションを再開しました`,
	missedCall: () => '不在着信',
	callEnded: () => '通話が終了しました',
	callDisconnected: () => '通話が切断されました',
	memberJoined: (a) => `${a}さんが、参加しました`,
	memberDeclined: (a) => `${a}さんが、招待を辞退しました`,
	memberLeft: (a) => `${a}さんが、退出しました`,
}

function SystemNote({ m }: { m: MessageDoc<Timestamp> }) {
	const actor = useUser(m.senderId)
	const label = m.kind ? SYSTEM_TEXT[m.kind](actor?.name ?? '…') : ''
	return (
		<div className="chat-system">
			{label}
			{m.text && <span className="chat-system-sub">{m.text}</span>}
		</div>
	)
}

/** 既読の人の1行。アイコン＋名前（管理者は管理者の色）。押すと、その人のプロフィールを開く（高校見学の既読の一覧と同じ） */
function ReaderRow({ userId }: { userId: string }) {
	const u = useUser(userId)
	return (
		<div className="member-item" onClick={() => ProfileViewer.open(userId)}>
			<div className="member-left">
				<Avatar name={u?.name} imageUrl={u?.imageUrl} size="small" />
				<span className={`member-name ${u?.isAdmin ? 'admin' : ''}`}>{u?.name ?? '読み込み中...'}</span>
			</div>
		</div>
	)
}

/** 既読の人の一覧（グループ）。見た目は、高校見学の「既読」と同じ：タイトルは「既読」、本文は、アイコンと名前の一覧だけ。 */
function ReadersModal({ ids, onClose }: { ids: string[]; onClose: () => void }) {
	return (
		<Modal title="既読" onClose={onClose}>
			<div className="user-list-area">
				{ids.map((id) => (
					<ReaderRow key={id} userId={id} />
				))}
			</div>
		</Modal>
	)
}

function Bubble({
	m,
	mine,
	read,
	readerCount,
	onShowReaders,
	onDelete,
}: {
	m: MessageDoc<Timestamp>
	mine: boolean
	read: boolean
	/** グループのとき、既読にした人数（1対1では undefined） */
	readerCount?: number | undefined
	onShowReaders?: (() => void) | undefined
	onDelete?: () => void
}) {
	const sender = useUser(mine ? null : m.senderId)
	const time = m.createdAt.toDate().toLocaleTimeString('ja-JP', { hour: '2-digit', minute: '2-digit' })
	return (
		<div className={`chat-row ${mine ? 'mine' : ''}`}>
			<div className="chat-bubble-wrap">
				{!mine && (
					<span className="chat-name">
						<ProfileTap userId={m.senderId}>{sender?.name ?? '…'}</ProfileTap>
					</span>
				)}
				<div
					className={`chat-bubble${onShowReaders ? ' clickable' : ''}`}
					onClick={onShowReaders}
					role={onShowReaders ? 'button' : undefined}
					tabIndex={onShowReaders ? 0 : undefined}
					onKeyDown={onShowReaders ? (e) => (e.key === 'Enter' || e.key === ' ') && onShowReaders() : undefined}
				>
					{m.text}
				</div>
				<span className="chat-time">
					{mine && read && <span className="chat-read">既読</span>}
					{mine && readerCount !== undefined && readerCount > 0 && <span className="chat-read">既読 {readerCount}人</span>}
					{time}
					{onDelete && (
						<button className="link-btn" onClick={onDelete}>
							削除
						</button>
					)}
				</span>
			</div>
		</div>
	)
}

/**
 * チャット。メッセージの送信はWorker経由、受信はFirestoreの購読。
 * 画面に表示している間、新着が届いたら、自分の既読時刻（lastRead）を更新する。
 */
export function Chat({
	sessionId,
	myLastRead,
	peerLastRead,
	groupReads,
	canSend,
	active = true,
	scope = 'sessions',
	onDelete,
}: {
	/** セッションのID（scope が 'rooms' のときは、ルームのID） */
	sessionId: string
	myLastRead?: Timestamp | undefined
	/** 相手（1対1のセッションの、もう一人）の既読時刻。指定すると、自分のメッセージに「既読」を出す */
	peerLastRead?: Timestamp | undefined
	/** グループ用：自分以外のメンバーと、全員の既読時刻。指定すると、自分のメッセージに「既読 n人」を出し、押すと、既読した人の一覧を出す */
	groupReads?: { memberIds: string[]; lastRead: Record<string, Timestamp> } | undefined
	canSend: boolean
	scope?: 'sessions' | 'rooms' | 'boards'
	/** 指定すると、各メッセージに「削除」を出す（公開ホワイトボードの、つくった人が、コメントを削除するため） */
	onDelete?: (messageId: string) => void
	/** チャットが、画面に見えているか。見えている間だけ、既読にする（ボードのタブを見ている間は、既読にしない） */
	active?: boolean
}) {
	const userId = useEffectiveUserId()
	const viewOnly = useViewOnly()
	const [msgs, setMsgs] = useState<Msg[] | null>(null)
	const [text, setText] = useState('')
	const [sending, setSending] = useState(false)
	const [error, setError] = useState<string | null>(null)
	const [visibleTick, setVisibleTick] = useState(0)
	const [readersView, setReadersView] = useState<{ ids: string[] } | null>(null)
	const boxRef = useRef<HTMLDivElement>(null)
	const didInitialScroll = useRef(false)
	const lastWrite = useRef(0)
	const parentCollection = scope === 'rooms' ? 'teach_rooms' : scope === 'boards' ? 'teach_boards' : 'teach_sessions'

	useEffect(() => {
		return onSnapshot(
			query(collection(db, parentCollection, sessionId, 'messages'), orderBy('createdAt'), limitToLast(LIMITS.chatLoadCount)),
			(snap) => setMsgs(snap.docs.map((d) => ({ id: d.id, data: d.data() as MessageDoc<Timestamp> }))),
			() => setMsgs([])
		)
	}, [sessionId, parentCollection])

	// 新着が来たら、下までスクロールする（読み返している途中なら、動かさない）
	useEffect(() => {
		const box = boxRef.current
		if (!box || !msgs) return
		const nearBottom = box.scrollHeight - box.scrollTop - box.clientHeight < 140
		if (nearBottom || !didInitialScroll.current) box.scrollTop = box.scrollHeight
		didInitialScroll.current = true
	}, [msgs])

	useEffect(() => {
		const box = boxRef.current
		if (active && box) box.scrollTop = box.scrollHeight
	}, [active])

	// タブが見える状態に戻ったら、既読を、あらためて判定する
	useEffect(() => {
		const onVisible = () => document.visibilityState === 'visible' && setVisibleTick((n) => n + 1)
		document.addEventListener('visibilitychange', onVisible)
		return () => document.removeEventListener('visibilitychange', onVisible)
	}, [])

	// 既読：画面を表示している間だけ、数秒に1回まで、自分の分だけを書く
	useEffect(() => {
		if (scope === 'boards') return // 公開ホワイトボードには、既読の仕組みはない
		if (!active || !msgs || msgs.length === 0 || !userId) return
		const latest = msgs[msgs.length - 1].data.createdAt
		if (myLastRead && myLastRead.toMillis() >= latest.toMillis()) return
		if (document.visibilityState !== 'visible') return
		const wait = Math.max(0, LIMITS.readMarkIntervalMs - (Date.now() - lastWrite.current))
		const t = setTimeout(() => {
			lastWrite.current = Date.now()
			if (viewOnly) return // 閲覧中は、そのアカウントの既読を、付けない
			updateDoc(doc(db, parentCollection, sessionId), new FieldPath('lastRead', userId), serverTimestamp()).catch(() => {})
		}, wait)
		return () => clearTimeout(t)
	}, [msgs, myLastRead, sessionId, userId, visibleTick, active])

	// グループ：このメッセージを既読にしたメンバー（自分以外・いま参加している人で、既読時刻がメッセージ以降の人）
	const readersOf = (m: MessageDoc<Timestamp>): string[] =>
		groupReads ? groupReads.memberIds.filter((id) => (groupReads.lastRead[id]?.toMillis() ?? -1) >= m.createdAt.toMillis()) : []

	const send = async () => {
		const t = text.trim()
		if (!t || sending) return
		setSending(true)
		setError(null)
		try {
			await apiFetch(`/api/${scope}/${sessionId}/messages`, {
				method: 'POST',
				headers: { 'Content-Type': 'application/json' },
				body: JSON.stringify({ text: t }),
			})
			setText('')
		} catch (e) {
			setError(e instanceof ApiError ? e.message : '送信できませんでした')
		} finally {
			setSending(false)
		}
	}

	return (
		<section className="card chat">
			<div className="chat-box" ref={boxRef}>
				{msgs === null && <p className="muted">読み込み中…</p>}
				{msgs && msgs.length === 0 && <p className="muted">まだメッセージはありません。</p>}
				{msgs?.map(({ id, data }) =>
					data.type === 'system' ? (
						<SystemNote key={id} m={data} />
					) : (
						<Bubble
							key={id}
							m={data}
							mine={data.senderId === userId}
							read={!!peerLastRead && peerLastRead.toMillis() >= data.createdAt.toMillis()}
							readerCount={groupReads && data.senderId === userId ? readersOf(data).length : undefined}
							onShowReaders={groupReads && data.senderId === userId ? () => setReadersView({ ids: readersOf(data) }) : undefined}
							onDelete={onDelete ? () => onDelete(id) : undefined}
						/>
					)
				)}
			</div>
			{canSend ? (
				<div className="chat-input">
					{error && <p className="error">{error}</p>}
					<div className="chat-input-row">
						<textarea
							className="input"
							rows={2}
							value={text}
							maxLength={LIMITS.chatMessageMaxChars}
							placeholder="メッセージ（Ctrl + Enter で送信）"
							onChange={(e) => setText(e.target.value)}
							onKeyDown={(e) => {
								if (e.key === 'Enter' && (e.ctrlKey || e.metaKey)) {
									e.preventDefault()
									send()
								}
							}}
						/>
						<button className="btn" onClick={send} disabled={sending || !text.trim()}>
							送信
						</button>
					</div>
				</div>
			) : (
				<p className="muted chat-readonly">終了しているため、読み取り専用です。書き込むには、セッションを再開してください。</p>
			)}
			{readersView && <ReadersModal ids={readersView.ids} onClose={() => setReadersView(null)} />}
		</section>
	)
}
