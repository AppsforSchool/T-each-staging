import { collection, getDocs } from 'firebase/firestore'
import { useEffect, useMemo, useState } from 'react'
import { useNavigate } from 'react-router-dom'
import { useAuth } from '../auth'
import { Header } from '../components/Header'
import { ProfileTap } from '../components/ProfileTap'
import { LoadingOverlay } from '../components/LoadingOverlay'
import { db } from '../firebase'
import { hedged } from '../lib/hedged'

type UserRow = { id: string; name: string; imageUrl?: string; profileText?: string; no: number }

// ユーザー一覧。依頼の相手を選ぶ画面の土台（依頼の作成は、次の段階で追加する）。
// 表示するのは、名前・アイコン・プロフィール文だけ（users_random は、ログインなしでも読める状態のため）。
export function Users() {
	const { userId } = useAuth()
	const [users, setUsers] = useState<UserRow[] | null>(null)
	const [error, setError] = useState(false)
	const [query, setQuery] = useState('')
	const navigate = useNavigate()

	useEffect(() => {
		hedged(() => getDocs(collection(db, 'users_random')))
			.then((snap) =>
				setUsers(
					snap.docs
						.map((d) => {
							const x = d.data()
							return {
								id: d.id,
								name: typeof x.name === 'string' && x.name ? x.name : d.id,
								imageUrl: typeof x.imageUrl === 'string' ? x.imageUrl : undefined,
								profileText: typeof x.profileText === 'string' ? x.profileText : undefined,
								no: Number.isFinite(Number(x.no)) && x.no !== null && x.no !== undefined && x.no !== '' ? Number(x.no) : Number.POSITIVE_INFINITY,
							}
						})
						.filter((u) => u.id !== userId) // 自分自身は、依頼先にできない
						.sort((a, b) => (a.no === b.no ? a.name.localeCompare(b.name, 'ja') : a.no - b.no)) // no の小さい順（no が無い人は、最後）
				)
			)
			.catch(() => setError(true))
	}, [userId])

	const filtered = useMemo(() => {
		const q = query.trim().toLowerCase()
		if (!users || !q) return users
		return users.filter((u) => u.name.toLowerCase().includes(q) || u.id.toLowerCase().includes(q))
	}, [users, query])

	return (
		<>
			<Header />
			<main className="page">
				<input
					className="input"
					placeholder="名前で検索"
					value={query}
					onChange={(e) => setQuery(e.target.value)}
				/>
				{error && <p className="error">ユーザーの一覧を読み込めませんでした。</p>}
				{!error && filtered === null && <LoadingOverlay text="ユーザー一覧を読み込んでいます｡" percent={30} ceiling={85} />}
				{filtered && filtered.length === 0 && <p className="muted">該当するユーザーがいません。</p>}
				{filtered && filtered.length > 0 && (
					<div className="card user-list">
						{filtered.map((u) => (
							<div className="user-row" key={u.id}>
								<ProfileTap userId={u.id}>
									{u.imageUrl ? <img className="avatar" src={u.imageUrl} alt="" /> : <div className="avatar" />}
								</ProfileTap>
								<div className="user-row-text" style={{ flex: 1 }}>
									<ProfileTap userId={u.id}>
										<b>{u.name}</b>
									</ProfileTap>
									{u.profileText && <p className="muted clamp">{u.profileText}</p>}
								</div>
								<button className="btn small" onClick={() => navigate(`/new?tutor=${encodeURIComponent(u.id)}`)}>
									依頼する
								</button>
							</div>
						))}
					</div>
				)}
			</main>
		</>
	)
}
