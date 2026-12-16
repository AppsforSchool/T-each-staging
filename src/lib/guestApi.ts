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
const STORE_KEY = 'teach_guest_request_v1'
export type SavedGuestRequest = { id: string; key: string }

export function loadSavedGuestRequest(): SavedGuestRequest | null {
	try {
		const v = JSON.parse(localStorage.getItem(STORE_KEY) ?? 'null') as SavedGuestRequest | null
		return v && typeof v.id === 'string' && typeof v.key === 'string' ? v : null
	} catch {
		return null
	}
}
export function saveGuestRequest(v: SavedGuestRequest) {
	try {
		localStorage.setItem(STORE_KEY, JSON.stringify(v))
	} catch {
		// 保存できない端末では、状況を、あとから見られない
	}
}
