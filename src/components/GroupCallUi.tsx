import type { Timestamp } from 'firebase/firestore'
import { Link, useLocation } from 'react-router-dom'
import { LIMITS } from '../../shared/limits'
import type { RoomDoc } from '../../shared/types'
import { useAuth } from '../auth'
import { useCall } from '../lib/CallContext'
import { useGroupCall } from '../lib/GroupCallContext'
import { useViewOnly } from '../lib/viewAs'
import { CallAvatars } from './CallAvatars'

/** グループ通話に参加している間、ヘッダーの下に出す帯（ボードを隠さず、その分だけ、ボードが縮む）。 */
export function GroupCallBar() {
	const g = useGroupCall()
	const { userId } = useAuth()
	const here = useLocation().pathname
	if (!g.active) return null
	const onRoom = here === `/r/${g.active.roomId}`
	const others = g.participants.filter((p) => p.userId !== userId)
	const failed = others.some((p) => g.links[p.userId] === 'failed')
	const reconnecting = others.some((p) => g.links[p.userId] === 'reconnecting')
	const connecting = others.some((p) => g.links[p.userId] === 'connecting' || g.links[p.userId] === undefined)
	// 状態の文字は、問題があるときだけ出す（普段は、アイコンだけ）
	const status = failed ? 'つながらない人がいます（退出して、入り直してください）' : reconnecting ? '再接続中…' : connecting && others.length > 0 ? '接続中…' : !g.hasMic ? '聞くだけ' : ''
	return (
		<div className="call-bar connected">
			<div className="call-bar-left">
				<CallAvatars items={g.participants.map((p) => ({ userId: p.userId, muted: p.userId === userId ? g.muted : !!p.muted }))} speaking={g.speaking} />
				{status && (
					<div className="call-bar-text">
						<span className={failed || reconnecting ? 'gcall-person warn' : 'gcall-person'}>{status}</span>
					</div>
				)}
			</div>
			<div className="call-bar-actions">
				{g.needUnlock && (
					<button className="btn small" onClick={g.unlock}>
						音を出す
					</button>
				)}
				{g.hasMic && (
					<button className="btn small ghost" onClick={g.toggleMute}>
						{g.muted ? 'ミュート解除' : 'ミュート'}
					</button>
				)}
				{!onRoom && (
					<Link className="btn small ghost" to={`/r/${g.active.roomId}`}>
						開く
					</Link>
				)}
				<button className="btn small call-end" onClick={() => void g.leave()}>
					退出
				</button>
			</div>
		</div>
	)
}

/** 通話についての、お知らせ（満員・話中・通話から外れた、など） */
export function GroupCallToast() {
	const g = useGroupCall()
	if (!g.notice) return null
	return (
		<div className="call-toast" role="status">
			<span>{g.notice}</span>
			<button className="btn small ghost" onClick={g.clearNotice}>
				閉じる
			</button>
		</div>
	)
}

/** グループ画面の上のバーに出す、通話のボタン。通話がなければ「通話を開始」、あれば「通話に参加（n人）」。 */
export function GroupCallButton({ room, roomId }: { room: RoomDoc<Timestamp>; roomId: string }) {
	const g = useGroupCall()
	const one = useCall()
	const viewOnly = useViewOnly()
	if (viewOnly || room.type !== 'group') return null

	if (g.active?.roomId === roomId) return <span className="muted">通話中</span>
	if (g.active) return <span className="muted">別のグループで通話中</span>

	const call = room.call
	const live = call && !call.endedAt ? call.participants.filter((p) => Date.now() - p.lastPingAt.toMillis() < LIMITS.callStaleSeconds * 1000).length : 0
	const full = live >= LIMITS.groupCallMaxParticipants
	const busy = one.phase !== 'idle'
	return (
		<button
			className="btn small"
			disabled={g.joining || busy || full}
			title={busy ? '1対1の通話中です' : full ? `満員です（最大${LIMITS.groupCallMaxParticipants}人）` : undefined}
			onClick={() => void (live > 0 ? g.join(roomId) : g.start(roomId))}
		>
			{g.joining ? '準備中…' : full ? '満員' : live > 0 ? '通話に参加' : '通話を開始'}
		</button>
	)
}
