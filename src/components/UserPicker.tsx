import { type ReactNode, useMemo, useState } from 'react'
import { useAllUsers } from '../lib/allUsers'
import { ProfileTap } from './ProfileTap'

/**
 * ユーザーの一覧（no の小さい順）に、検索欄をつけたもの。モーダルの中で、「依頼する相手」「グループのメンバー」を選ぶときに使う。
 * 各行の右側に、何を出すか（「選ぶ」ボタン、チェックなど）は、action で決める。自分自身は、出さない。
 */
export function UserPicker({ exceptId, action }: { exceptId: string | null; action: (userId: string, name: string) => ReactNode }) {
	const { users, error } = useAllUsers()
	const [query, setQuery] = useState('')
	const list = useMemo(() => {
		const q = query.trim().toLowerCase()
		return (users ?? []).filter((u) => u.id !== exceptId && (!q || u.name.toLowerCase().includes(q) || u.id.toLowerCase().includes(q)))
	}, [users, query, exceptId])

	return (
		<>
			<input className="input" placeholder="名前で検索" value={query} onChange={(e) => setQuery(e.target.value)} />
			{error && <p className="error">ユーザーの一覧を読み込めませんでした。</p>}
			{!error && users === null && <p className="muted">読み込み中…</p>}
			{users && list.length === 0 && <p className="muted">該当するユーザーがいません。</p>}
			<div className="picker-list">
				{list.map((u) => (
					<div className="user-row" key={u.id}>
						<ProfileTap userId={u.id}>{u.imageUrl ? <img className="avatar" src={u.imageUrl} alt="" /> : <div className="avatar" />}</ProfileTap>
						<div className="user-row-text" style={{ flex: 1 }}>
							<ProfileTap userId={u.id}>
								<b>{u.name}</b>
							</ProfileTap>
							{u.profileText && <p className="muted clamp">{u.profileText}</p>}
						</div>
						{action(u.id, u.name)}
					</div>
				))}
			</div>
		</>
	)
}
