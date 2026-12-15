import { collection, getDocs } from 'firebase/firestore'
import { useEffect, useMemo, useState } from 'react'
import { useNavigate } from 'react-router-dom'
import { LIMITS } from '../../shared/limits'
import { ApiError } from '../api'
import { useAuth } from '../auth'
import { Header } from '../components/Header'
import { ProfileTap } from '../components/ProfileTap'
import { LoadingOverlay } from '../components/LoadingOverlay'
import { db } from '../firebase'
import { hedged } from '../lib/hedged'
import { startGroupRoom } from '../lib/rooms'

type UserRow = { id: string; name: string; imageUrl?: string; profileText?: string; no: number }

// ルームをつくる画面。個人：相手を選んで始める。グループ：名前をつけ、自分以外の2人以上を選んで始める。
export function NewRoom() {
	const { userId } = useAuth()
	const navigate = useNavigate()
	const kind = 'group' as const // 個人とのやり取りは、「依頼」から始める。ここでは、グループだけをつくる
	const [users, setUsers] = useState<UserRow[] | null>(null)
	const [loadError, setLoadError] = useState(false)
	const [query, setQuery] = useState('')
	const [selected, setSelected] = useState<string[]>([])
	const [name, setName] = useState('')
	const [busy, setBusy] = useState(false)
	const [error, setError] = useState<string | null>(null)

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
						.filter((u) => u.id !== userId)
						.sort((a, b) => (a.no === b.no ? a.name.localeCompare(b.name, 'ja') : a.no - b.no)) // no の小さい順（no が無い人は、最後）
				)
			)
			.catch(() => setLoadError(true))
	}, [userId])

	const filtered = useMemo(() => {
		const q = query.trim().toLowerCase()
		if (!users || !q) return users
		return users.filter((u) => u.name.toLowerCase().includes(q) || u.id.toLowerCase().includes(q))
	}, [users, query])

	const run = async (job: () => Promise<{ roomId: string }>) => {
		setBusy(true)
		setError(null)
		try {
			const { roomId } = await job()
			navigate(`/r/${roomId}`)
		} catch (e) {
			setError(e instanceof ApiError ? e.message : 'ルームを始められませんでした')
			setBusy(false)
		}
	}

	const toggle = (id: string) => setSelected((s) => (s.includes(id) ? s.filter((x) => x !== id) : [...s, id]))
	const maxPick = LIMITS.groupMaxMembers - 1
	const canCreateGroup = !!name.trim() && selected.length >= LIMITS.groupMinInvitees && selected.length <= maxPick

	return (
		<>
			<Header />
			<main className="page">
				<section className="card">
					<h2>グループをつくる</h2>
					<p className="muted" style={{ marginTop: 8 }}>
						{`名前をつけて、自分以外の${LIMITS.groupMinInvitees}人以上（最大${maxPick}人）を選びます。招待された人が承認すると、参加できます。`}
					</p>

					{kind === 'group' && (
						<div className="form" style={{ marginTop: 10 }}>
							<label>
								<span className="label">グループの名前（{LIMITS.groupNameMaxChars}文字まで）</span>
								<input
									className="input"
									value={name}
									maxLength={LIMITS.groupNameMaxChars}
									onChange={(e) => setName(e.target.value)}
									placeholder="例：数学の勉強会"
								/>
							</label>
						</div>
					)}
				</section>

				<input className="input" placeholder="名前で検索" value={query} onChange={(e) => setQuery(e.target.value)} />
				{error && <p className="error">{error}</p>}
				{loadError && <p className="error">ユーザーの一覧を読み込めませんでした。</p>}
				{!loadError && filtered === null && <LoadingOverlay text="ユーザー一覧を読み込んでいます｡" percent={30} ceiling={85} />}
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
								<label className="check">
									<input type="checkbox" checked={selected.includes(u.id)} onChange={() => toggle(u.id)} />
									<span>選ぶ</span>
								</label>
							</div>
						))}
					</div>
				)}

				{kind === 'group' && (
					<section className="card">
						<p>
							選んだ人：<b>{selected.length}人</b>
							<span className="muted">（{LIMITS.groupMinInvitees}人以上）</span>
						</p>
						<p style={{ marginTop: 8 }}>
							<button className="btn" disabled={busy || !canCreateGroup} onClick={() => run(() => startGroupRoom(name, selected))}>
								{busy ? 'つくっています…' : 'グループをつくる'}
							</button>
						</p>
					</section>
				)}
			</main>
		</>
	)
}
