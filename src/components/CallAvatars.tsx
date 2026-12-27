import { useState } from 'react'
import { ProfileViewer } from '../lib/profileViewer'
import { useUser } from '../lib/users'
import { Avatar } from './Avatar'
import { Modal } from './Modal'

export type CallAvatarItem = { userId: string; muted: boolean }

function CallAvatar({ userId, muted, speaking }: CallAvatarItem & { speaking: boolean }) {
	const u = useUser(userId)
	// ミュート中は、話していることにならない（強調しない）
	const on = speaking && !muted
	return (
		<span className={`call-avatar-item${muted ? ' muted' : ''}${on ? ' speaking' : ''}`} title={`${u?.name ?? ''}${muted ? '（ミュート中）' : ''}`}>
			<Avatar name={u?.name} imageUrl={u?.imageUrl} />
		</span>
	)
}

/** 参加者の1行。アイコン＋名前（管理者は管理者の色）。押すと、その人のプロフィールを開く（既読の一覧と同じ見た目） */
function ParticipantRow({ userId }: { userId: string }) {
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

/** 通話に参加している人の一覧（モーダル）。 */
function ParticipantsModal({ items, onClose }: { items: CallAvatarItem[]; onClose: () => void }) {
	return (
		<Modal title="参加者" onClose={onClose}>
			<div className="user-list-area">
				{items.map((i) => (
					<ParticipantRow key={i.userId} userId={i.userId} />
				))}
			</div>
		</Modal>
	)
}

/** いま通話している人のアイコンを、重ねて並べる（問題投稿サイトの「解いた人」と同じ見せ方で、アイコンは大きめ）。
 *  ・話している人のアイコンは、枠が光る。
 *  ・ミュート中の人は、アイコンが薄暗くなり、赤い斜線が入る。
 *  ・重なったアイコンを押すと、「参加者」の一覧（モーダル）が開く。 */
export function CallAvatars({ items, speaking }: { items: CallAvatarItem[]; speaking: ReadonlySet<string> }) {
	const [open, setOpen] = useState(false)
	return (
		<>
			<button type="button" className="call-avatars" onClick={() => setOpen(true)} aria-label="参加者を見る">
				{items.map((i) => (
					<CallAvatar key={i.userId} userId={i.userId} muted={i.muted} speaking={speaking.has(i.userId)} />
				))}
			</button>
			{open && <ParticipantsModal items={items} onClose={() => setOpen(false)} />}
		</>
	)
}
