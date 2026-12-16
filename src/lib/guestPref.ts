import { useEffect, useSyncExternalStore } from 'react'
import { apiFetch } from '../api'
import { useAuth } from '../auth'

// ★ 「未ログインの人からの依頼を、受け付けるか」の設定（Worker：teach_guest_prefs）。
//   undefined＝読み込み前（または、読み込めなかった）／null＝まだ選んでいない／true・false＝選んだ結果
//   ドロワーの切り替えと、初回の質問が、同じ状態を見る。

export type GuestPref = boolean | null | undefined

let state: GuestPref = undefined
const listeners = new Set<() => void>()
const set = (v: GuestPref) => {
	state = v
	listeners.forEach((l) => l())
}
const subscribe = (l: () => void) => {
	listeners.add(l)
	return () => void listeners.delete(l)
}

export function useGuestPref(): GuestPref {
	return useSyncExternalStore(subscribe, () => state)
}

/** ログイン中、設定を読み込む（ログインし直したときは、読み直す）。「他のアカウントとして閲覧」の間は、通信が止まり、undefined のまま */
export function useLoadGuestPref() {
	const { userId } = useAuth()
	useEffect(() => {
		set(undefined)
		if (!userId) return
		let alive = true
		apiFetch<{ accept: boolean | null }>('/api/guest-pref', { method: 'POST' })
			.then((r) => alive && set(r.accept))
			.catch(() => {})
		return () => {
			alive = false
		}
	}, [userId])
}

/** 設定を保存する。失敗したら、例外（呼び出し側で、メッセージを出す） */
export async function saveGuestPref(accept: boolean): Promise<void> {
	const r = await apiFetch<{ accept: boolean }>('/api/guest-pref/set', {
		method: 'POST',
		headers: { 'Content-Type': 'application/json' },
		body: JSON.stringify({ accept }),
	})
	set(r.accept)
}
