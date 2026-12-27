import { useUser } from '../lib/users'
import { Avatar } from './Avatar'
import { ProfileTap } from './ProfileTap'

export type CallAvatarItem = { userId: string; muted: boolean }

function CallAvatar({ userId, muted }: CallAvatarItem) {
	const u = useUser(userId)
	return (
		<ProfileTap userId={userId}>
			<span className={`call-avatar-item${muted ? ' muted' : ''}`} title={`${u?.name ?? ''}${muted ? '（ミュート中）' : ''}`}>
				<Avatar name={u?.name} imageUrl={u?.imageUrl} />
			</span>
		</ProfileTap>
	)
}

/** いま通話している人のアイコンを、重ねて並べる（問題投稿サイトの「解いた人」と同じ見せ方。アイコンは、大きめ）。
 *  ミュート中の人は、アイコンが薄暗くなり、赤い斜線が入る。押すと、その人のプロフィールを開く。 */
export function CallAvatars({ items }: { items: CallAvatarItem[] }) {
	return (
		<div className="call-avatars">
			{items.map((i) => (
				<CallAvatar key={i.userId} userId={i.userId} muted={i.muted} />
			))}
		</div>
	)
}
