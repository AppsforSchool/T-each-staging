import { ApiError } from '../api'
import { API_BASE } from '../config'

/** ログインなしで、Workerの「ログイン不要の窓口」（/api/guest/…）を呼ぶ。 */
export async function guestFetch<T>(path: string, init: RequestInit = {}): Promise<T> {
	let res: Response
	try {
		res = await fetch(`${API_BASE}${path}`, { method: 'POST', ...init })
	} catch {
		throw new ApiError(0, 'network', '通信できませんでした。接続を確認して、もう一度お試しください')
	}
	const text = await res.text()
	let json: { error?: string; message?: string } | null = null
	try {
		json = JSON.parse(text)
	} catch {
		// JSONではない応答は、そのまま扱わない
	}
	if (!res.ok) throw new ApiError(res.status, json?.error ?? 'error', json?.message ?? `エラーが発生しました（${res.status}）`)
	return json as T
}

// 送った依頼の「id」と「合言葉（key）」は、この端末のブラウザにだけ残す（あとから、状況を見るため）。
// 複数の依頼を、新しい順に、最大10件まで残す（最初の版は、1件だけ保存していた。その形式も、読める）。
const STORE_KEY = 'teach_guest_request_v1'
const MAX_SAVED = 10
export type SavedGuestRequest = { id: string; key: string }

const valid = (v: unknown): v is SavedGuestRequest => !!v && typeof (v as SavedGuestRequest).id === 'string' && typeof (v as SavedGuestRequest).key === 'string'

export function loadSavedGuestRequests(): SavedGuestRequest[] {
	try {
		const raw = JSON.parse(localStorage.getItem(STORE_KEY) ?? 'null') as unknown
		if (Array.isArray(raw)) return raw.filter(valid)
		return valid(raw) ? [raw] : [] // 古い形式（1件だけ）
	} catch {
		return []
	}
}
function write(list: SavedGuestRequest[]) {
	try {
		localStorage.setItem(STORE_KEY, JSON.stringify(list.slice(0, MAX_SAVED)))
	} catch {
		// 保存できない端末では、状況を、あとから見られない
	}
}
export function saveGuestRequest(v: SavedGuestRequest) {
	write([v, ...loadSavedGuestRequests().filter((x) => x.id !== v.id)])
}
export function removeSavedGuestRequest(id: string) {
	write(loadSavedGuestRequests().filter((x) => x.id !== id))
}
