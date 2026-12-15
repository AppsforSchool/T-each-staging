// ★ 読み込み画面（LoadingOverlay）の、進みの棒と段階テキストの共通処理。問題投稿サイトなどの loading.js と同じ考え方。
//   ・setLoadingStage(text, percent, ceilingPercent) … 段階テキストと進みの更新
//       ceilingPercent を渡すと、次の更新が来るまでの間、上限に向けて、ゆっくり進める（通信待ちで、止まって見えないための演出）
//   ・createReadTracker(total, from, to)           … 同時に出した読み取りが、いくつ終わったかで、進みを実際の完了数に合わせて進める
//   ・進みは、ひと続きの読み込みの間は、戻らない（ログイン確認 → 一覧 → ボード、のように、画面が切り替わっても、続きから進む）
import { useSyncExternalStore } from 'react'

type State = { text: string; percent: number }

let state: State = { text: '読み込んでいます｡', percent: 0 }
const listeners = new Set<() => void>()
let creepTimer: ReturnType<typeof setInterval> | null = null
let creepCurrent = 0
let mounted = 0
let resetTimer: ReturnType<typeof setTimeout> | null = null

const emit = () => listeners.forEach((l) => l())
const stopCreep = () => {
	if (creepTimer) clearInterval(creepTimer)
	creepTimer = null
}

export function setLoadingStage(text: string, percent?: number, ceilingPercent?: number) {
	stopCreep()
	const p = typeof percent === 'number' ? Math.max(state.percent, Math.min(100, Math.max(0, percent))) : state.percent
	state = { text, percent: p }
	creepCurrent = p
	emit()
	if (typeof ceilingPercent === 'number' && ceilingPercent > p) {
		creepTimer = setInterval(() => {
			const remaining = ceilingPercent - creepCurrent
			if (remaining < 0.5) return // 上限の手前で止め、本当の進みを待つ
			creepCurrent += remaining * 0.06
			state = { ...state, percent: creepCurrent }
			emit()
		}, 200)
	}
}

/** 同時に出した読み取りの、完了数に応じて、進みを動かす。使い方：const track = createReadTracker(3, 15, 65); await track('ユーザー情報', promise) */
export function createReadTracker(total: number, fromPercent: number, toPercent: number) {
	let finished = 0
	return <T>(label: string, promise: Promise<T>): Promise<T> =>
		promise.then((result) => {
			finished++
			setLoadingStage(`${label}を取得しました (${finished}/${total})｡`, fromPercent + (finished / total) * (toPercent - fromPercent), toPercent + 5)
			return result
		})
}

/** LoadingOverlay が、出ている間は数える。すべて消えて、しばらく経ったら、次の読み込みのために、進みを 0 に戻す */
export function trackOverlay(): () => void {
	mounted++
	if (resetTimer) clearTimeout(resetTimer)
	resetTimer = null
	return () => {
		mounted--
		if (mounted > 0) return
		resetTimer = setTimeout(() => {
			if (mounted > 0) return
			stopCreep()
			state = { text: '読み込んでいます｡', percent: 0 }
			creepCurrent = 0
			emit()
		}, 800)
	}
}

export function useLoadingState(): State {
	return useSyncExternalStore(
		(l) => {
			listeners.add(l)
			return () => {
				listeners.delete(l)
			}
		},
		() => state
	)
}
