import { doc, getDoc } from 'firebase/firestore'
import { useEffect, useState } from 'react'
import { db } from '../firebase'
import { hedged } from './hedged'

export type UserInfo = {
	id: string
	name: string
	imageUrl?: string
	profileText?: string
	/** 管理者か（users_random の isAdmin）。管理者は、ユーザー一覧を見られ、他の人のプロフィールも編集できる */
	isAdmin?: boolean
	/** ツアーを見た記録（teachTourSeen）。キーは、ツアーの種類（home・session・group・board） */
	tourSeen?: Record<string, boolean>
	/** 読み込みに失敗して、IDを名前の代わりにしている状態（あとで、自動で読み直す） */
	loadFailed?: boolean
}

const cache = new Map<string, Promise<UserInfo>>()
const listeners = new Set<() => void>()

/** users_random から、名前・アイコンなどを読む（同じIDは、1回だけ読む）。読めなかったときは、IDを名前として使う。 */
export function loadUser(id: string): Promise<UserInfo> {
	let p = cache.get(id)
	if (!p) {
		p = (async (): Promise<UserInfo> => {
			// 起動の直後は、通信の準備が間に合わず、最初の読み取りだけが失敗することがある（自分の情報が、最初に読まれる）。
			// 数回、間をあけて、やり直す。
			for (let attempt = 0; attempt < 4; attempt++) {
				try {
					const s = await hedged(() => getDoc(doc(db, 'users_random', id)))
					const d = s.data()
					// 端末内のデータだけで、名前の項目が無い（書き込み途中の、不完全なデータ）ときは、失敗として、やり直す
					if ((s.metadata.fromCache || s.metadata.hasPendingWrites) && !(typeof d?.name === 'string' && d.name)) throw new Error('incomplete cache')
					return {
						id,
						name: typeof d?.name === 'string' && d.name ? d.name : id,
						imageUrl: typeof d?.imageUrl === 'string' && d.imageUrl ? d.imageUrl : undefined,
						profileText: typeof d?.profileText === 'string' ? d.profileText : '',
						isAdmin: d?.isAdmin === true,
						tourSeen: d?.teachTourSeen && typeof d.teachTourSeen === 'object' ? (d.teachTourSeen as Record<string, boolean>) : {},
					}
				} catch {
					await new Promise((r) => setTimeout(r, 800 * (attempt + 1)))
				}
			}
			// ★ 失敗した結果は、記憶しない（記憶すると、ずっと、IDのまま・管理者でない扱いになる）。次に呼ばれたときに、読み直す。
			cache.delete(id)
			return { id, name: id, loadFailed: true }
		})()
		cache.set(id, p)
	}
	return p
}

/** プロフィールを変更したあとに呼ぶ。キャッシュを捨てて、表示中の名前・アイコンを、新しいものに更新する。 */
export function refreshUser(id: string) {
	cache.delete(id)
	listeners.forEach((l) => l())
}

export function useUser(id: string | null | undefined): UserInfo | null {
	const [user, setUser] = useState<UserInfo | null>(null)
	const [version, setVersion] = useState(0)
	useEffect(() => {
		const bump = () => setVersion((v) => v + 1)
		listeners.add(bump)
		return () => {
			listeners.delete(bump)
		}
	}, [])
	useEffect(() => {
		let alive = true
		let retry: ReturnType<typeof setTimeout> | undefined
		if (id)
			loadUser(id).then((u) => {
				if (!alive) return
				setUser(u)
				// 読み込みに失敗していたら、少し待って、もう一度読む
				if (u.loadFailed) retry = setTimeout(() => alive && setVersion((v) => v + 1), 3000)
			})
		else setUser(null)
		return () => {
			alive = false
			clearTimeout(retry)
		}
	}, [id, version])
	return user
}
