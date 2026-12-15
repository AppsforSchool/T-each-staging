// ★ ツアー（初めて開いた画面で、画面の部品を、1つずつ光らせて案内する）の、共通処理。
//   ・各画面で、usePageTour(定義, 準備できたか) を呼ぶ。初めてなら、準備できた時点で、自動で始まる。
//   ・光らせる部品には、data-tour="…" という目印をつけておく。目印が画面にない手順は、飛ばす。
//   ・「見た」記録は、端末（localStorage）に先に書き、アカウント（users_random の teachTourSeen）にも書く。
//     アカウントへの書き込みが失敗しても、同じ端末では、二度出ない。
//   ・アカウント情報の「使い方を見る」から、いま開いている画面のツアーを、いつでも見返せる（replayTour）。
import { doc, updateDoc } from 'firebase/firestore'
import { useEffect, useRef, useSyncExternalStore } from 'react'
import { useAuth } from '../auth'
import { useViewOnly } from './viewAs'
import { db } from '../firebase'
import { loadUser } from './users'

export type TourId = 'home' | 'session' | 'group' | 'board'
export type TourStep = { target: string; title: string; text: string }
export type TourDef = { id: TourId; steps: TourStep[] }
type Active = { id: TourId; userId: string; steps: TourStep[]; index: number }

let active: Active | null = null
let registered: { def: TourDef; userId: string } | null = null
const listeners = new Set<() => void>()
const emit = () => listeners.forEach((l) => l())

const localKey = (userId: string, id: TourId) => `teach:tour:${userId}:${id}`

function localSeen(userId: string, id: TourId): boolean {
	try {
		return localStorage.getItem(localKey(userId, id)) === '1'
	} catch {
		return true // 記録できない端末では、毎回出てしまうので、出さない
	}
}

/** このツアーを、もう見たか。端末の記録 → アカウントの記録、の順に調べる。アカウントの記録が読めないときは、見た扱い（出さない）。 */
async function hasSeen(userId: string, id: TourId): Promise<boolean> {
	if (localSeen(userId, id)) return true
	const u = await loadUser(userId)
	if (u.loadFailed) return true
	if (u.tourSeen?.[id]) {
		try {
			localStorage.setItem(localKey(userId, id), '1')
		} catch {
			// 保存できなくても、使える
		}
		return true
	}
	return false
}

function markSeen(userId: string, id: TourId) {
	try {
		localStorage.setItem(localKey(userId, id), '1') // 先に、端末へ
	} catch {
		// 保存できなくても、使える
	}
	// アカウントにも。ルールで、項目が許可されていない間は失敗するが、端末の記録で、二度出ない
	updateDoc(doc(db, 'users_random', userId), { [`teachTourSeen.${id}`]: true }).catch((e) => console.warn('teachTourSeen を記録できませんでした', e))
}

function start(def: TourDef, userId: string) {
	// いま画面にある部品の手順だけを、案内する
	const steps = def.steps.filter((s) => document.querySelector(s.target))
	if (steps.length === 0) return
	active = { id: def.id, userId, steps, index: 0 }
	emit()
}

export function nextTourStep() {
	if (!active) return
	if (active.index + 1 >= active.steps.length) return endTour(true)
	active = { ...active, index: active.index + 1 }
	emit()
}
export function prevTourStep() {
	if (!active || active.index === 0) return
	active = { ...active, index: active.index - 1 }
	emit()
}

/** ツアーを終える。最後まで見た・スキップした、どちらも「見た」とする（markAsSeen） */
export function endTour(markAsSeen: boolean) {
	if (!active) return
	if (markAsSeen) markSeen(active.userId, active.id)
	active = null
	emit()
}

/** いま開いている画面のツアーを、もう一度、見る（「使い方を見る」から） */
export function replayTour() {
	if (registered) start(registered.def, registered.userId)
}

export function useTourState(): Active | null {
	return useSyncExternalStore(
		(l) => {
			listeners.add(l)
			return () => {
				listeners.delete(l)
			}
		},
		() => active
	)
}

/**
 * 画面にツアーを持たせる。def が null のときは、何もしない。
 * enabled が true になったとき（読み込みが終わり、部品が画面に出たとき）、まだ見ていなければ、自動で始める。
 */
export function usePageTour(def: TourDef | null, enabled: boolean) {
	const { userId } = useAuth()
	const viewOnly = useViewOnly() // 閲覧中は、ツアーを出さない（見た記録も、付けない）
	const defRef = useRef(def)
	defRef.current = def
	const id = def?.id ?? null

	// 「使い方を見る」から呼べるように、いまの画面のツアーを、登録しておく
	useEffect(() => {
		if (!defRef.current || !userId) return
		registered = { def: defRef.current, userId }
		return () => {
			registered = null
			if (active && active.id === id) {
				active = null // 画面を離れたら、案内も終える（「見た」にはしない）
				emit()
			}
		}
	}, [id, userId])

	useEffect(() => {
		if (!enabled || !id || !userId || viewOnly) return
		let alive = true
		let timer: ReturnType<typeof setTimeout> | undefined
		hasSeen(userId, id).then((seen) => {
			if (!alive || seen) return
			// 画面の配置が落ち着くのを、少し待つ
			timer = setTimeout(() => alive && defRef.current && start(defRef.current, userId), 700)
		})
		return () => {
			alive = false
			clearTimeout(timer)
		}
	}, [enabled, id, userId, viewOnly])
}
