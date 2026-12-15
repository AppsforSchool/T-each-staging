import { collection, getDocs } from 'firebase/firestore'
import { useEffect, useState } from 'react'
import { db } from '../firebase'
import { hedged } from './hedged'

export type ListedUser = { id: string; name: string; imageUrl?: string; profileText?: string; no: number }

// 全ユーザーの一覧（users_random）。「依頼する」「グループをつくる」で、相手を選ぶときに使う。
// ホームを開くときに、先に読んでおく（モーダルを開いたときに、すぐ出すため）。1分以内は、読み込み済みのものを使う。
let cached: { at: number; promise: Promise<ListedUser[]> } | null = null
const TTL_MS = 60_000

export function loadAllUsers(): Promise<ListedUser[]> {
	if (cached && Date.now() - cached.at < TTL_MS) return cached.promise
	const promise = hedged(() => getDocs(collection(db, 'users_random'))).then((snap) =>
		snap.docs
			.map((d): ListedUser => {
				const x = d.data()
				const no = x.no === null || x.no === undefined || x.no === '' ? NaN : Number(x.no)
				return {
					id: d.id,
					name: typeof x.name === 'string' && x.name ? x.name : d.id,
					imageUrl: typeof x.imageUrl === 'string' && x.imageUrl ? x.imageUrl : undefined,
					profileText: typeof x.profileText === 'string' ? x.profileText : undefined,
					no: Number.isFinite(no) ? no : Number.POSITIVE_INFINITY,
				}
			})
			// no の小さい順（no が無い人は、最後）。同じ no は、名前順
			.sort((a, b) => (a.no === b.no ? a.name.localeCompare(b.name, 'ja') : a.no - b.no))
	)
	cached = { at: Date.now(), promise }
	// 失敗した結果は、記憶しない（次に呼ばれたときに、読み直す）
	promise.catch(() => {
		if (cached?.promise === promise) cached = null
	})
	return promise
}

/** 全ユーザーの一覧。読み込み前は null、失敗したら error が true */
export function useAllUsers(): { users: ListedUser[] | null; error: boolean } {
	const [users, setUsers] = useState<ListedUser[] | null>(null)
	const [error, setError] = useState(false)
	useEffect(() => {
		let alive = true
		loadAllUsers()
			.then((u) => alive && setUsers(u))
			.catch(() => alive && setError(true))
		return () => {
			alive = false
		}
	}, [])
	return { users, error }
}
